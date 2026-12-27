import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { boundsOf, DataError, decodeTrip, readArcClasses, resolveArcs, worldX, worldY } from '../src/lib/decode';
import { DATA_DIR, readData, tinyTrip } from './helpers';

describe('resolveArcs', () => {
  const lat = [10, 11, 12];
  const lon = [20, 21, 22];
  it('turns node pairs into directed coordinate pairs, lat first', () => {
    const s = resolveArcs([0, 1, 2, 1], lat, lon, 'test');
    expect(s.count).toBe(2);
    expect(Array.from(s.latlon)).toEqual([10, 20, 11, 21, 12, 22, 11, 21]);
  });
  it('keeps direction: (u,v) and (v,u) are different arcs', () => {
    const a = resolveArcs([0, 1], lat, lon, 't');
    const b = resolveArcs([1, 0], lat, lon, 't');
    expect(Array.from(a.latlon.slice(0, 2))).toEqual([10, 20]);
    expect(Array.from(b.latlon.slice(0, 2))).toEqual([11, 21]);
  });
  it('drops zero-length arcs', () => {
    expect(resolveArcs([1, 1, 0, 2], lat, lon, 't').count).toBe(1);
  });
  it('rejects an odd list and out-of-range nodes', () => {
    expect(() => resolveArcs([0, 1, 2], lat, lon, 't')).toThrow(DataError);
    expect(() => resolveArcs([0, 3], lat, lon, 't')).toThrow(/does not exist/);
    expect(() => resolveArcs([-1, 0], lat, lon, 't')).toThrow(DataError);
  });
  it('projects to normalised Web Mercator', () => {
    const s = resolveArcs([0, 1], [0, 0], [-180, 180], 't');
    expect(s.world[0]).toBeCloseTo(0);
    expect(s.world[2]).toBeCloseTo(1);
    expect(s.world[1]).toBeCloseTo(0.5);
    expect(worldX(0)).toBeCloseTo(0.5);
    expect(worldY(85.0511287798)).toBeCloseTo(0, 5);
  });
});

describe('readArcClasses', () => {
  it('keeps 0, 1, 2 and turns anything else into -1', () => {
    expect(Array.from(readArcClasses([0, 1, 2, 3, null, 'x'], 6))).toEqual([0, 1, 2, -1, -1, -1]);
  });
  it('returns all -1 when the list is missing or the wrong length', () => {
    expect(Array.from(readArcClasses(undefined, 3))).toEqual([-1, -1, -1]);
    expect(Array.from(readArcClasses([0, 1], 3))).toEqual([-1, -1, -1]);
  });
});

describe('decodeTrip', () => {
  it('decodes the tiny trip and counts arc classes', () => {
    const t = decodeTrip(tinyTrip());
    expect(t.id).toBe('00000099');
    expect(t.countsTowardsAccuracy).toBe(true);
    expect(t.truth.count).toBe(2);
    expect(t.pred?.count).toBe(3);
    expect(t.pred?.classCounts).toEqual({ '-1': 0, 0: 1, 1: 1, 2: 1 });
    expect(Array.from(t.pred!.classes)).toEqual([0, 1, 2]);
  });
  it('drops the duplicate direction of every network road', () => {
    const t = decodeTrip(tinyTrip());
    expect(t.network.count).toBe(3); // 5 directed arcs, 2 of them reverse duplicates
    expect(t.network.duplicatesDropped).toBe(2);
  });
  it('treats a missing arc_class as unclassified, not as correct', () => {
    const raw = tinyTrip();
    (raw.pred as Record<string, unknown>).arc_class = undefined;
    const t = decodeTrip(raw);
    expect(t.pred?.classCounts[-1]).toBe(3);
    expect(t.pred?.classCounts[0]).toBe(0);
  });
  it('has no pred for a training trip and still decodes', () => {
    const raw = tinyTrip({ partition: 'training', counts_towards_accuracy_claims: false, has_prediction: false, metrics: {} });
    delete raw.pred;
    (raw.gps as Record<string, unknown>).n_total = undefined;
    (raw.gps as Record<string, unknown>).n_total_range = [3, 4];
    const t = decodeTrip(raw);
    expect(t.pred).toBeNull();
    expect(t.hasPrediction).toBe(false);
    expect(t.countsTowardsAccuracy).toBe(false);
    expect(t.gps.nTotal).toBeNull();
    expect(t.gps.nTotalRange).toEqual([3, 4]);
    expect(t.metrics).toEqual({});
  });
  it('uses t for the replay clock, relative to the first point', () => {
    const t = decodeTrip(tinyTrip());
    expect(t.gps.timeSource).toBe('t');
    expect(Array.from(t.gps.time)).toEqual([0, 1, 3]);
    expect(t.gps.span).toBe(3);
  });
  it('falls back to idx, then to point order, when t is absent', () => {
    const noT = tinyTrip();
    delete (noT.gps as Record<string, unknown>).t;
    const a = decodeTrip(noT);
    expect(a.gps.timeSource).toBe('idx');
    expect(Array.from(a.gps.time)).toEqual([0, 1, 2]);
    delete (noT.gps as Record<string, unknown>).idx;
    const b = decodeTrip(noT);
    expect(b.gps.timeSource).toBe('order');
    expect(Array.from(b.gps.time)).toEqual([0, 1, 2]);
  });
  it('makes a non-monotonic clock non-decreasing', () => {
    const raw = tinyTrip();
    (raw.gps as Record<string, unknown>).t = [1, 5, 3];
    expect(Array.from(decodeTrip(raw).gps.time)).toEqual([0, 4, 4]);
  });
  it('ignores unknown or non-numeric metric fields', () => {
    const t = decodeTrip(tinyTrip({ metrics: { hmm_accuracy: 0.5, bogus: 3, wrong_points: 'many', gaps_repaired: Number.NaN } }));
    expect(t.metrics).toEqual({ hmm_accuracy: 0.5 });
  });
  it('rejects files it cannot draw', () => {
    expect(() => decodeTrip(null)).toThrow(DataError);
    expect(() => decodeTrip(tinyTrip({ nodes: { lat: [1], lon: [] } }))).toThrow(/differ in length/);
    expect(() => decodeTrip(tinyTrip({ partition: 'nope' }))).toThrow(/partition/);
    const noGps = tinyTrip();
    delete noGps.gps;
    expect(() => decodeTrip(noGps)).toThrow(/gps/);
  });
  it('records whether the network is sampled', () => {
    const t = decodeTrip(tinyTrip({ network: { arcs: [0, 1], sampled: true, source_n_arcs: 9000 } }));
    expect(t.network.sampled).toBe(true);
    expect(t.network.sourceArcs).toBe(9000);
  });
  it('bounds the focus box on points and routes, not the network', () => {
    const t = decodeTrip(tinyTrip({ network: { arcs: [0, 3], sampled: false } }));
    expect(t.focus).toEqual([10, 20, 10.003, 20.003]); // pred uses node 3, so it is included
    const b = boundsOf({ lat: [1, 2], lon: [3, 4] }, null);
    expect(b).toEqual([1, 3, 2, 4]);
    expect(boundsOf({ lat: [], lon: [] })).toBeNull();
  });
});

describe('the saved trip files', () => {
  const files = readdirSync(path.join(DATA_DIR, 'trips')).filter((f) => f.endsWith('.json'));
  it('finds all eleven', () => {
    expect(files).toHaveLength(11);
  });
  it.each(files)('%s decodes and its arc classes line up with its arcs', (f) => {
    const raw = readData(`trips/${f}`) as { pred?: { n_arcs: number }; truth: { n_arcs: number }; gps: { n_shown: number } };
    const t = decodeTrip(raw);
    expect(t.truth.count).toBeGreaterThan(0);
    expect(t.gps.count).toBe(raw.gps.n_shown);
    if (t.partition === 'training') {
      expect(t.pred).toBeNull();
      expect(t.metrics).toEqual({});
    } else {
      expect(t.pred?.classCounts[-1]).toBe(0);
      const c = t.pred!.classCounts;
      expect(c[0] + c[1] + c[2]).toBe(t.pred!.count);
      expect(t.pred!.count).toBeLessThanOrEqual(raw.pred!.n_arcs);
    }
    for (let i = 1; i < t.gps.count; i++) expect(t.gps.time[i]).toBeGreaterThanOrEqual(t.gps.time[i - 1]!);
  });
  it('decodes the largest trip (about 220 KB) quickly', () => {
    const raw = readData('trips/00000076.json');
    decodeTrip(raw); // warm up the JIT
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) decodeTrip(raw);
    const each = (performance.now() - t0) / 5;
    expect(each).toBeLessThan(100); // generous: it takes a few milliseconds on a laptop
  });
});
