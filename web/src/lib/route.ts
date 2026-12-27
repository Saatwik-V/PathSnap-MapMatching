import { pointSegment, type Projection } from './geo';
import type { Segments } from './types';

/** The result of looking up the nearest point on a route. Distances are metres. */
export interface Snap {
  dist: number;
  /** index of the nearest arc in route order */
  arc: number;
  /** position along that arc, 0..1 */
  t: number;
  /** distance along the whole route to the snapped point, in metres */
  pos: number;
  /** the snapped point in the metre frame */
  x: number;
  y: number;
}

export interface RouteIndex {
  proj: Projection;
  count: number;
  /** arc end points in metres */
  ax: Float64Array;
  ay: Float64Array;
  bx: Float64Array;
  by: Float64Array;
  /** cumulative length: cum[k] is the route distance at the start of arc k, cum[count] the total */
  cum: Float64Array;
  total: number;
  cell: number;
  nearest: (x: number, y: number) => Snap | null;
}

/**
 * A route as a polyline in metres with a uniform spatial grid, so "nearest point on the route" for a few hundred GPS fixes
 * touches a handful of arcs each instead of all of them. Every arc is registered in each grid cell its bounding box touches;
 * a query walks rings of cells outward and stops once no unvisited ring can hold anything closer.
 */
export function buildRouteIndex(segs: Segments, proj: Projection, cell = 60): RouteIndex {
  const n = segs.count;
  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const bx = new Float64Array(n);
  const by = new Float64Array(n);
  const cum = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) {
    ax[k] = proj.x(segs.latlon[4 * k + 1] as number);
    ay[k] = proj.y(segs.latlon[4 * k] as number);
    bx[k] = proj.x(segs.latlon[4 * k + 3] as number);
    by[k] = proj.y(segs.latlon[4 * k + 2] as number);
    cum[k + 1] = (cum[k] as number) + Math.hypot((bx[k] as number) - (ax[k] as number), (by[k] as number) - (ay[k] as number));
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < n; k++) {
    minX = Math.min(minX, ax[k] as number, bx[k] as number);
    maxX = Math.max(maxX, ax[k] as number, bx[k] as number);
    minY = Math.min(minY, ay[k] as number, by[k] as number);
    maxY = Math.max(maxY, ay[k] as number, by[k] as number);
  }
  const gw = n ? Math.floor((maxX - minX) / cell) + 1 : 0;
  const gh = n ? Math.floor((maxY - minY) / cell) + 1 : 0;
  const grid = new Map<number, number[]>();
  const key = (cx: number, cy: number) => cy * gw + cx;
  for (let k = 0; k < n; k++) {
    const x0 = Math.floor((Math.min(ax[k] as number, bx[k] as number) - minX) / cell);
    const x1 = Math.floor((Math.max(ax[k] as number, bx[k] as number) - minX) / cell);
    const y0 = Math.floor((Math.min(ay[k] as number, by[k] as number) - minY) / cell);
    const y1 = Math.floor((Math.max(ay[k] as number, by[k] as number) - minY) / cell);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const kk = key(cx, cy);
        const bucket = grid.get(kk);
        if (bucket) bucket.push(k);
        else grid.set(kk, [k]);
      }
    }
  }
  const total = cum[n] as number;

  const nearest = (px: number, py: number): Snap | null => {
    if (n === 0) return null;
    const qx = Math.floor((px - minX) / cell);
    const qy = Math.floor((py - minY) / cell);
    // Rings beyond this reach no cell of the grid, so the search must have seen every arc by then.
    const maxRing = Math.max(Math.abs(qx), Math.abs(qx - gw + 1), Math.abs(qy), Math.abs(qy - gh + 1)) + 1;
    let bestD2 = Infinity;
    let bestK = -1;
    let bestT = 0;
    const visit = (cx: number, cy: number) => {
      if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) return;
      const bucket = grid.get(key(cx, cy));
      if (!bucket) return;
      for (const k of bucket) {
        const r = pointSegment(px, py, ax[k] as number, ay[k] as number, bx[k] as number, by[k] as number);
        if (r.d2 < bestD2 || (r.d2 === bestD2 && k < bestK)) {
          bestD2 = r.d2;
          bestK = k;
          bestT = r.t;
        }
      }
    };
    for (let ring = 0; ring <= maxRing; ring++) {
      if (ring === 0) visit(qx, qy);
      else {
        for (let dx = -ring; dx <= ring; dx++) {
          visit(qx + dx, qy - ring);
          visit(qx + dx, qy + ring);
        }
        for (let dy = -ring + 1; dy <= ring - 1; dy++) {
          visit(qx - ring, qy + dy);
          visit(qx + ring, qy + dy);
        }
      }
      // Anything in ring+1 or beyond is at least `ring * cell` away from the query point.
      if (bestK >= 0 && Math.sqrt(bestD2) <= ring * cell) break;
    }
    if (bestK < 0) return null;
    const len = (cum[bestK + 1] as number) - (cum[bestK] as number);
    return {
      dist: Math.sqrt(bestD2),
      arc: bestK,
      t: bestT,
      pos: (cum[bestK] as number) + bestT * len,
      x: (ax[bestK] as number) + bestT * ((bx[bestK] as number) - (ax[bestK] as number)),
      y: (ay[bestK] as number) + bestT * ((by[bestK] as number) - (ay[bestK] as number)),
    };
  };

  return { proj, count: n, ax, ay, bx, by, cum, total, cell, nearest };
}

/** Reference implementation: look at every arc. Used by the tests to check the grid. */
export function nearestBrute(route: RouteIndex, px: number, py: number): Snap | null {
  let bestD2 = Infinity;
  let bestK = -1;
  let bestT = 0;
  for (let k = 0; k < route.count; k++) {
    const r = pointSegment(px, py, route.ax[k] as number, route.ay[k] as number, route.bx[k] as number, route.by[k] as number);
    if (r.d2 < bestD2) {
      bestD2 = r.d2;
      bestK = k;
      bestT = r.t;
    }
  }
  if (bestK < 0) return null;
  const len = (route.cum[bestK + 1] as number) - (route.cum[bestK] as number);
  return {
    dist: Math.sqrt(bestD2),
    arc: bestK,
    t: bestT,
    pos: (route.cum[bestK] as number) + bestT * len,
    x: (route.ax[bestK] as number) + bestT * ((route.bx[bestK] as number) - (route.ax[bestK] as number)),
    y: (route.ay[bestK] as number) + bestT * ((route.by[bestK] as number) - (route.ay[bestK] as number)),
  };
}

/** Index of the arc that holds route distance `pos` (the last arc for pos at or beyond the total). */
export function arcAtPos(cum: Float64Array, count: number, pos: number): number {
  if (count === 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((cum[mid] as number) <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The visual reveal. Walks the GPS fixes in order and gives each one a position along the saved route: the nearest point on the
 * route that is not behind the previous fix and not absurdly far ahead of it. The result never decreases. This is only a way to
 * draw a saved route progressively beside the moving vehicle. It is NOT the matching: the route was computed offline and has no timing.
 */
export function mapFixesToRoute(fx: ArrayLike<number>, fy: ArrayLike<number>, route: RouteIndex): Float64Array {
  const n = fx.length;
  const out = new Float64Array(n);
  if (route.count === 0 || n === 0) return out;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const x = fx[i] as number;
    const y = fy[i] as number;
    const step = i > 0 ? Math.hypot(x - (fx[i - 1] as number), y - (fy[i - 1] as number)) : 0;
    const lo = i === 0 ? 0 : prev;
    const hi = i === 0 ? route.total * 0.25 : Math.min(route.total, prev + 3 * step + 250);
    const k0 = arcAtPos(route.cum, route.count, lo);
    let best = Infinity;
    let bestPos = prev;
    for (let k = k0; k < route.count && (route.cum[k] as number) <= hi; k++) {
      const r = pointSegment(x, y, route.ax[k] as number, route.ay[k] as number, route.bx[k] as number, route.by[k] as number);
      if (r.d2 < best) {
        best = r.d2;
        const len = (route.cum[k + 1] as number) - (route.cum[k] as number);
        bestPos = Math.max(prev, (route.cum[k] as number) + r.t * len);
      }
    }
    out[i] = bestPos;
    prev = bestPos;
  }
  return out;
}

/** Route distance revealed at fractional fix position `i + frac`, linearly between the mapped positions of fixes i and i+1. */
export function revealPosition(mapped: Float64Array, i: number, frac: number): number {
  if (mapped.length === 0) return 0;
  const a = mapped[Math.max(0, Math.min(mapped.length - 1, i))] as number;
  const b = mapped[Math.max(0, Math.min(mapped.length - 1, i + 1))] as number;
  return a + (b - a) * Math.max(0, Math.min(1, frac));
}
