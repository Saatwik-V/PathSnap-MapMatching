import { describe, expect, it } from 'vitest';
import { analyseTrip, revealArc, revealedLength, snapStats } from '../src/lib/analysis';
import { decodeTrip } from '../src/lib/decode';
import { bearingDeg, makeProjection, median, pointSegment } from '../src/lib/geo';
import { arcAtPos, buildRouteIndex, mapFixesToRoute, nearestBrute, revealPosition } from '../src/lib/route';
import { polyline, readData, rng, tinyTrip } from './helpers';

describe('geometry helpers', () => {
  it('projects to metres: a degree of latitude is 111 km', () => {
    const p = makeProjection(50, 10);
    expect(p.y(51)).toBeCloseTo(111139, 0);
    expect(p.x(11)).toBeCloseTo(111139 * Math.cos((50 * Math.PI) / 180), 0);
  });
  it('gives compass bearings and none for a stationary leg', () => {
    expect(bearingDeg(10, 20, 10.001, 20)).toBeCloseTo(0);
    expect(bearingDeg(10, 20, 10, 20.001)).toBeCloseTo(90);
    expect(bearingDeg(10, 20, 9.999, 20)).toBeCloseTo(180);
    expect(bearingDeg(10, 20, 10, 19.999)).toBeCloseTo(270);
    expect(bearingDeg(10, 20, 10, 20)).toBeNull();
  });
  it('finds the nearest point on a segment, clamped to its ends', () => {
    expect(pointSegment(5, 3, 0, 0, 10, 0)).toEqual({ d2: 9, t: 0.5 });
    expect(pointSegment(-4, 3, 0, 0, 10, 0)).toEqual({ d2: 25, t: 0 });
    expect(pointSegment(14, -3, 0, 0, 10, 0)).toEqual({ d2: 25, t: 1 });
    expect(pointSegment(1, 1, 2, 2, 2, 2).t).toBe(0); // zero-length segment
  });
  it('takes the median of the first n values', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([9, 1, 100], 2)).toBe(5);
    expect(median([], 0)).toBeNull();
  });
});

describe('route index (spatial grid)', () => {
  // A wiggly route about 3 km across.
  const rand = rng(7);
  const pts: [number, number][] = [];
  let lat = 43.4;
  let lon = 77.1;
  for (let i = 0; i < 400; i++) {
    lat += (rand() - 0.45) * 0.0006;
    lon += (rand() - 0.3) * 0.0008;
    pts.push([lat, lon]);
  }
  const proj = makeProjection(pts[0]![0], pts[0]![1]);
  const idx = buildRouteIndex(polyline(pts), proj);

  it('agrees with a brute-force scan for points near, far and outside the route', () => {
    const r = rng(11);
    for (let i = 0; i < 300; i++) {
      const x = (r() - 0.5) * 12000; // up to 6 km away, well outside the route's own box
      const y = (r() - 0.5) * 12000;
      const a = idx.nearest(x, y)!;
      const b = nearestBrute(idx, x, y)!;
      expect(a.dist).toBeCloseTo(b.dist, 6);
      expect(a.pos).toBeCloseTo(b.pos, 4);
    }
  });
  it('puts a point on the route at distance zero and reports the distance along the route', () => {
    const k = 100;
    const s = idx.nearest(idx.bx[k] as number, idx.by[k] as number)!;
    expect(s.dist).toBeLessThan(1e-6);
    expect(s.pos).toBeCloseTo(idx.cum[k + 1] as number, 3);
  });
  it('has a cumulative length that adds up, and an empty route finds nothing', () => {
    let sum = 0;
    for (let k = 0; k < idx.count; k++) sum += Math.hypot((idx.bx[k] as number) - (idx.ax[k] as number), (idx.by[k] as number) - (idx.ay[k] as number));
    expect(idx.total).toBeCloseTo(sum, 6);
    const empty = buildRouteIndex(polyline([[1, 1]]), makeProjection(1, 1));
    expect(empty.count).toBe(0);
    expect(empty.nearest(0, 0)).toBeNull();
  });
  it('finds the arc that holds a distance along the route', () => {
    expect(arcAtPos(idx.cum, idx.count, 0)).toBe(0);
    expect(arcAtPos(idx.cum, idx.count, idx.total)).toBe(idx.count - 1);
    const mid = ((idx.cum[50] as number) + (idx.cum[51] as number)) / 2;
    expect(arcAtPos(idx.cum, idx.count, mid)).toBe(50);
  });
});

describe('reveal mapping', () => {
  // A route that goes east 1 km, then comes straight back west 1 km along the same line (an out-and-back).
  const east: [number, number][] = [];
  for (let i = 0; i <= 10; i++) east.push([10, 20 + i * 0.001]);
  const back: [number, number][] = [...east].reverse().slice(1);
  const route = polyline([...east, ...back]);
  const proj = makeProjection(10, 20);
  const idx = buildRouteIndex(route, proj);

  it('never goes backwards, even where the route doubles back over itself', () => {
    // Fixes drive out and then back, 100 m apart, slightly off the line.
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i <= 10; i++) {
      xs.push(proj.x(20 + i * 0.001));
      ys.push(8);
    }
    for (let i = 9; i >= 0; i--) {
      xs.push(proj.x(20 + i * 0.001));
      ys.push(-8);
    }
    const m = mapFixesToRoute(xs, ys, idx);
    for (let i = 1; i < m.length; i++) expect(m[i]).toBeGreaterThanOrEqual(m[i - 1] as number);
    // The outward leg maps to the first half of the route and the return to the second half.
    expect(m[10]).toBeLessThan(idx.total * 0.55);
    expect(m[m.length - 1]).toBeGreaterThan(idx.total * 0.9);
  });
  it('starts near the start of the route and ends near its end for a straight trip', () => {
    const line = polyline(east);
    const i2 = buildRouteIndex(line, proj);
    const xs = east.map((p) => proj.x(p[1]));
    const ys = east.map(() => 5);
    const m = mapFixesToRoute(xs, ys, i2);
    expect(m[0]).toBeLessThan(1);
    expect(m[m.length - 1]).toBeCloseTo(i2.total, 0);
  });
  it('interpolates the revealed length between two fixes', () => {
    const m = Float64Array.from([0, 100, 300]);
    expect(revealPosition(m, 0, 0.5)).toBe(50);
    expect(revealPosition(m, 1, 0.25)).toBe(150);
    expect(revealPosition(m, 2, 0.9)).toBe(300);
    expect(revealPosition(new Float64Array(0), 0, 0.5)).toBe(0);
  });
});

describe('trip analysis', () => {
  const trip = decodeTrip(readData('trips/00000007.json'));
  const a = analyseTrip(trip);

  it('snaps every fix of a real trip to its saved route, with plausible distances', () => {
    expect(a.route).not.toBeNull();
    expect(a.snapDist.length).toBe(trip.gps.count);
    expect(Array.from(a.snapDist).every((d) => Number.isFinite(d) && d >= 0)).toBe(true);
    const s = snapStats(a, trip.gps.count);
    expect(s.median).toBeGreaterThan(0);
    expect(s.max as number).toBeGreaterThanOrEqual(s.median as number);
    expect(s.max).toBeLessThan(2000);
  });
  it('reports statistics over the revealed fixes only, and none before the first fix', () => {
    expect(snapStats(a, 0)).toEqual({ count: 0, median: null, max: null });
    const first = snapStats(a, 1);
    expect(first.median).toBe(a.snapDist[0]);
    expect(first.max).toBe(a.snapDist[0]);
    expect(snapStats(a, 5).count).toBe(5);
  });
  it('reveals a growing, monotone part of the route as the vehicle drives', () => {
    let last = -1;
    for (let i = 0; i < trip.gps.count; i += 25) {
      const len = revealedLength(a, i, 0, false);
      expect(len).toBeGreaterThanOrEqual(last);
      last = len;
    }
    expect(revealedLength(a, 3, 0.5, true)).toBe(a.route!.total);
    expect(revealedLength(a, -1, 0, false)).toBe(0);
    const end = revealArc(a.route!, a.route!.total);
    expect(end.arc).toBe(a.route!.count);
  });
  it('gives a trip without a PathSnap route no route, no snaps and no statistics', () => {
    const training = analyseTrip(decodeTrip(readData('trips/00000061.json')));
    expect(training.route).toBeNull();
    expect(snapStats(training, 50)).toEqual({ count: 0, median: null, max: null });
    expect(training.twinCluster).toBeNull();
  });
  it('handles a three-point trip', () => {
    const t = analyseTrip(decodeTrip(tinyTrip()));
    expect(t.snaps).toHaveLength(3);
    expect(t.snapDist[0]).toBeLessThan(1);
  });
  it('replays the largest trip with a fast analysis', () => {
    const big = decodeTrip(readData('trips/00000076.json'));
    const t0 = performance.now();
    const an = analyseTrip(big);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(an.route!.count).toBe(big.pred!.count);
  });
});
