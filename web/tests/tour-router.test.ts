import { describe, expect, it } from 'vitest';
import { decodeTrip } from '../src/lib/decode';
import { analyseTrip, snapStats } from '../src/lib/analysis';
import { formatRoute, parseHash } from '../src/lib/router';
import { buildTourSteps, findTwinCluster } from '../src/lib/tour';
import { polyline, readData, tinyTrip } from './helpers';

/** Arcs along a line with the given classes; arc k runs from lat 10 + k*0.001 to 10 + (k+1)*0.001. */
function classed(classes: number[]) {
  const pts: [number, number][] = [];
  for (let k = 0; k <= classes.length; k++) pts.push([10 + k * 0.001, 20 + (k % 2) * 0.0001]);
  return { ...polyline(pts), classes: Int8Array.from(classes) };
}

describe('twin cluster finder', () => {
  it('finds nothing when there are no class-1 arcs', () => {
    expect(findTwinCluster(classed([0, 0, 2, 0, -1]))).toBeNull();
    expect(findTwinCluster(classed([]))).toBeNull();
  });
  it('picks the run with the most twin arcs, not the first or the last', () => {
    const c = findTwinCluster(classed([1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1]))!;
    expect([c.start, c.end, c.twinArcs, c.totalTwinArcs]).toEqual([5, 7, 3, 6]);
  });
  it('lets a short detour sit inside one cluster but splits at a long one', () => {
    const joined = findTwinCluster(classed([1, 1, 0, 1, 1, 1]), 2)!;
    expect([joined.start, joined.end, joined.twinArcs]).toEqual([0, 5, 5]);
    const split = findTwinCluster(classed([1, 1, 0, 0, 0, 1]), 2)!;
    expect([split.start, split.end, split.twinArcs]).toEqual([0, 1, 2]);
    const maxGap0 = findTwinCluster(classed([1, 1, 0, 1, 1, 1]), 0)!;
    expect([maxGap0.start, maxGap0.end]).toEqual([3, 5]);
  });
  it('breaks a tie towards the earlier run', () => {
    const c = findTwinCluster(classed([1, 1, 0, 0, 0, 1, 1]))!;
    expect(c.start).toBe(0);
  });
  it('bounds the run in latitude and longitude', () => {
    const c = findTwinCluster(classed([0, 1, 1, 0]))!;
    expect(c.bounds[0]).toBeCloseTo(10.001, 6);
    expect(c.bounds[2]).toBeCloseTo(10.003, 6);
    expect(c.bounds[1]).toBeLessThanOrEqual(c.bounds[3]);
  });
  it('finds a cluster on the real default trip', () => {
    const t = decodeTrip(readData('trips/00000007.json'));
    const c = findTwinCluster(t.pred!)!;
    expect(c.twinArcs).toBeGreaterThan(5);
    expect(c.totalTwinArcs).toBe(t.pred!.classCounts[1]);
    const [s, w, n, e] = c.bounds;
    expect(s).toBeLessThan(n);
    expect(w).toBeLessThan(e);
    expect(s).toBeGreaterThanOrEqual(t.bbox[0]);
    expect(n).toBeLessThanOrEqual(t.bbox[2]);
  });
});

describe('tour steps', () => {
  const facts = { snapMedian: 6.2, snapMax: 41.7 };
  it('gives the default trip a full tour of seven steps that ends at the explainer', () => {
    const t = decodeTrip(readData('trips/00000007.json'));
    const a = analyseTrip(t);
    const st = snapStats(a, t.gps.count);
    const steps = buildTourSteps(t, a.twinCluster, { snapMedian: st.median, snapMax: st.max });
    expect(steps.map((s) => s.id)).toEqual(['noisy', 'matched', 'truth', 'twin', 'snap', 'metrics', 'how']);
    expect(steps.length).toBeGreaterThanOrEqual(6);
    expect(steps.length).toBeLessThanOrEqual(8);
    const twin = steps.find((s) => s.id === 'twin')!;
    expect(twin.bounds).toEqual(a.twinCluster!.bounds);
    expect(twin.spotlight).toBe(true);
    expect(twin.body).toContain('opposite');
    expect(steps[steps.length - 1]!.link?.href).toBe('#/how');
    expect(steps.find((s) => s.id === 'noisy')!.flags.onRoute).toBe(false); // raw GPS first: no routes drawn
    expect(steps.find((s) => s.id === 'metrics')!.body).toMatch(/Connected is not correct/);
    expect(steps.find((s) => s.id === 'metrics')!.body).toMatch(/development results on 10 held-out trips/);
  });
  it('says so when a trip has no opposite-carriageway arcs', () => {
    const t = decodeTrip(tinyTrip({ pred: { arcs: [0, 1, 1, 2], n_arcs: 2, arc_class: [0, 0] } }));
    const steps = buildTourSteps(t, null, facts);
    const twin = steps.find((s) => s.id === 'twin')!;
    expect(twin.title).toMatch(/No opposite-carriageway/);
    expect(twin.bounds).toBeNull();
    expect(twin.spotlight).toBe(false);
  });
  it('degrades for a trip without a PathSnap route: no matched route, no twin, no snap step, no accuracy', () => {
    const t = decodeTrip(readData('trips/00000061.json'));
    const steps = buildTourSteps(t, null, { snapMedian: null, snapMax: null });
    expect(steps.map((s) => s.id)).toEqual(['noisy', 'matched', 'truth', 'twin', 'metrics', 'how']);
    expect(steps.find((s) => s.id === 'matched')!.body).toMatch(/training example/i);
    expect(steps.find((s) => s.id === 'twin')!.body).toMatch(/no PathSnap route/);
    expect(steps.find((s) => s.id === 'metrics')!.body).toMatch(/no accuracy figures/);
    expect(steps.every((s) => !/\d+(\.\d+)?%/.test(s.body))).toBe(true);
    for (const s of steps) expect(s.flags.onRoute === true || s.flags.twin === true).toBe(false);
  });
  it('never states a figure the trip does not have', () => {
    const t = decodeTrip(tinyTrip({ metrics: {} }));
    const steps = buildTourSteps(t, null, facts);
    expect(steps.find((s) => s.id === 'metrics')!.body).not.toMatch(/NaN|undefined/);
    expect(steps.find((s) => s.id === 'metrics')!.body).toMatch(/no accuracy figures/);
  });
});

describe('hash routing', () => {
  it('parses the four views and the replay trip', () => {
    expect(parseHash('#/replay/00000052')).toEqual({ view: 'replay', trip: '00000052' });
    expect(parseHash('#/replay')).toEqual({ view: 'replay', trip: null });
    expect(parseHash('#/compare')).toEqual({ view: 'compare' });
    expect(parseHash('#/how')).toEqual({ view: 'how' });
    expect(parseHash('#/method')).toEqual({ view: 'method' });
  });
  it('keeps the earlier #trip=<id> deep links working', () => {
    expect(parseHash('#trip=00000076')).toEqual({ view: 'replay', trip: '00000076' });
    expect(parseHash('#trip=')).toEqual({ view: 'replay', trip: null });
  });
  it('falls back to the replay for anything unknown, empty or malformed', () => {
    for (const h of ['', '#', '#/nope', '#/replay/../../x', '#/replay/%E0%A4%A', '#trip=%zz', '#/replay/' + 'a'.repeat(40)]) {
      const r = parseHash(h);
      expect(r.view).toBe('replay');
      if (r.view === 'replay') expect(r.trip).toBeNull();
    }
  });
  it('round-trips through formatRoute', () => {
    for (const h of ['#/replay/00000007', '#/replay', '#/compare', '#/how', '#/method']) expect(formatRoute(parseHash(h))).toBe(h);
    expect(formatRoute({ view: 'replay', trip: 'a b' })).toBe('#/replay/a%20b');
    expect(parseHash('#/compare?x=1')).toEqual({ view: 'compare' });
  });
});
