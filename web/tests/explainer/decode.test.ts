import { describe, expect, it } from 'vitest';
import { GraphIndex, TOY_NETWORK as net, accuracy, decode, makeDrive, makeFixes, noiseFor, nearestArcs, isOnRoute, twinErrors, scoreAt, SCORE_RUNS } from '../../src/lib/hmm';

const drive = makeDrive(net);
const fixesAt = (seed: number, sigma: number, gap: number) => makeFixes(drive, noiseFor(seed, drive.seconds), sigma, gap);

describe('toy network', () => {
  it('has the pieces the explainer promises', () => {
    expect(net.arcs.length).toBeGreaterThan(100);
    // every ordinary street has an opposite-direction twin that shares both end nodes
    const twoWay = net.arcs.filter((a) => a.twoWay);
    for (const a of twoWay) {
      const t = net.arcs[a.twin];
      expect(t).toBeDefined();
      expect([t?.u, t?.v]).toEqual([a.v, a.u]);
      expect(t?.twin).toBe(a.id);
    }
    // the dual carriageway: two one-way roads, opposite directions, about 26 m apart, twins of each other
    expect(net.dual.east.length).toBe(net.dual.west.length);
    const e = net.arcs[net.dual.east[2] as number];
    const w = net.arcs[e?.twin as number];
    expect(w?.twoWay).toBe(false);
    expect(Math.cos((e?.heading ?? 0) - (w?.heading ?? 0))).toBeCloseTo(-1, 5);
    expect(Math.abs((e?.ay ?? 0) - (w?.ay ?? 0))).toBeCloseTo(26, 5);
  });

  it('drives a connected route on the eastbound carriageway, and is the same every time', () => {
    for (let i = 1; i < net.route.length; i++) expect(net.arcs[net.route[i - 1] as number]?.v).toBe(net.arcs[net.route[i] as number]?.u);
    expect(net.route.some((a) => net.dual.east.includes(a))).toBe(true);
    expect(net.route.some((a) => net.dual.west.includes(a))).toBe(false);
    expect(drive.seconds).toBeGreaterThan(100);
    expect(makeDrive(net).truthArc).toEqual(drive.truthArc);
  });

  it('puts the true position exactly on the true arc', () => {
    for (let s = 0; s < drive.seconds; s += 7) {
      const a = net.arcs[drive.truthArc[s] as number];
      const near = nearestArcs(net, drive.truthX[s] as number, drive.truthY[s] as number, 1)[0];
      expect(near?.dist).toBeLessThan(1e-6);
      expect(a && net.routeSet.has(a.id)).toBe(true);
    }
  });

  it('routes with the 400 m cutoff', () => {
    const g = new GraphIndex(net);
    const a = net.route[0] as number;
    expect(g.arcDistance(a, a)).toBe(0);
    const b = net.route[1] as number;
    expect(g.arcDistance(a, b)).toBe(0);
    expect(g.bridge(a, b)).toEqual([]);
    const last = net.route[net.route.length - 1] as number;
    expect(g.arcDistance(a, last)).toBe(Infinity);
    expect(g.bridge(a, last)).toBeNull();
    const c = net.route[3] as number;
    expect(g.bridge(a, c)).toEqual(net.route.slice(1, 3));
  });

  it('knows which arcs are twins of route arcs', () => {
    const r = net.route[0] as number;
    const twin = net.arcs[r]?.twin as number;
    expect(isOnRoute(net, twin, false)).toBe(false);
    expect(isOnRoute(net, twin, true)).toBe(true);
    expect(twinErrors([r, twin, twin, r])).toEqual([1, 2]);
  });
});

describe('decoder on the toy', () => {
  it('is exact at sigma 0 for both methods, whatever the gap, K and seed', () => {
    for (const gap of [1, 2, 3, 5, 8, 10]) {
      for (const k of [3, 6, 10]) {
        for (const seed of [1, 2]) {
          const d = decode(fixesAt(seed, 0, gap), { k });
          expect(accuracy(d.nearestArcs).onRoute).toBe(1);
          expect(accuracy(d.hmmArcs).onRoute).toBe(1);
        }
      }
    }
  });

  it('is deterministic for a seed and different for another', () => {
    const a = decode(fixesAt(5, 20, 4), { k: 6 });
    const b = decode(fixesAt(5, 20, 4), { k: 6 });
    expect(a.hmmArcs).toEqual(b.hmmArcs);
    expect(a.logProb).toBe(b.logProb);
    expect(fixesAt(5, 20, 4)[3]?.x).not.toBe(fixesAt(6, 20, 4)[3]?.x);
  });

  it('moves a dot along a fixed line when sigma changes (same seed, same direction)', () => {
    const lo = fixesAt(3, 10, 4)[5];
    const hi = fixesAt(3, 20, 4)[5];
    if (!lo || !hi) throw new Error('no fix');
    expect((hi.x - hi.truthX) / (lo.x - lo.truthX)).toBeCloseTo(2, 9);
    expect((hi.y - hi.truthY) / (lo.y - lo.truthY)).toBeCloseTo(2, 9);
  });

  it('keeps the baseline equal to the nearest candidate and lists candidates nearest first', () => {
    const d = decode(fixesAt(2, 15, 4), { k: 6 });
    d.cands.forEach((cs, t) => {
      expect(cs.length).toBe(6);
      for (let i = 1; i < cs.length; i++) expect((cs[i] as { dist: number }).dist).toBeGreaterThanOrEqual((cs[i - 1] as { dist: number }).dist);
      expect(d.nearestArcs[t]).toBe((cs[0] as { arc: number }).arc);
    });
  });

  it('beats the nearest road at moderate noise with the textbook route distance, and both fail at extreme noise', () => {
    const mid = scoreAt(15, 4, 6);
    expect(mid.points.strict).toBeGreaterThan(mid.nearest.strict + 0.2);
    const wild = scoreAt(100, 4, 6);
    expect(wild.nearest.strict).toBeLessThan(0.4);
    expect(wild.points.strict).toBeLessThan(0.5);
  });

  it("shows the twin error with the project's route distance, and the what-if direction term shrinks it", () => {
    let project = 0;
    let withDir = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const f = fixesAt(seed, 10, 3);
      project += twinErrors(decode(f, { k: 6, variant: 'project' }).hmmArcs).length;
      withDir += twinErrors(decode(f, { k: 6, variant: 'projectDir' }).hmmArcs).length;
    }
    expect(project).toBeGreaterThan(20);
    expect(withDir).toBeLessThan(project / 2);
  });

  it("measures a street to its twin as 0 m in the project's route distance (the twin error's cause)", () => {
    const g = new GraphIndex(net);
    for (const a of net.arcs.filter((x) => x.twoWay)) expect(g.arcDistance(a.id, a.twin)).toBe(0);
    // the two carriageways are different roads: switching needs a loop, so the project's measure does charge for it
    const e = net.dual.east[2] as number;
    expect(g.arcDistance(e, net.arcs[e]?.twin as number)).toBeGreaterThan(100);
  });

  it('is fast: one decode of the default trip takes a few milliseconds', () => {
    const f = fixesAt(7, 14, 4);
    decode(f, { k: 6 });
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) decode(f, { k: 6 });
    expect((performance.now() - t0) / 20).toBeLessThan(25);
  });
});

describe('scoreboard', () => {
  it('is 100% for both methods at sigma 0 and falls with noise', () => {
    const z = scoreAt(0, 4, 6);
    expect(z.nearest.strict).toBe(1);
    expect(z.points.strict).toBe(1);
    expect(scoreAt(60, 4, 6).nearest.strict).toBeLessThan(z.nearest.strict);
    expect(SCORE_RUNS).toBeGreaterThan(10);
  });
});
