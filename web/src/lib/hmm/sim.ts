import { distanceToArc, type Arc, type Network } from './network';
import { standardNormals } from './prng';

/** The toy car's speed, and how often a perfect receiver would report. */
export const SPEED_MPS = 10;
const START_OFFSET_M = 3.7;

export interface Drive {
  /** The route's arcs in order, with the distance along the trip at which each starts. */
  arcs: number[];
  start: Float64Array;
  length: number;
  /** Whole seconds the trip lasts; there is one true position per second. */
  seconds: number;
  truthX: Float64Array;
  truthY: Float64Array;
  truthArc: Int32Array;
  /** The true path as a drawable polyline (it steps sideways a few metres at corners, where the lane changes sides). */
  path: [number, number][];
}

/** Drives the network's route at constant speed. The car is always exactly on the arc it is driving. */
export function makeDrive(net: Network): Drive {
  const start = new Float64Array(net.route.length);
  let length = 0;
  const path: [number, number][] = [];
  net.route.forEach((id, i) => {
    const a = net.arcs[id] as Arc;
    start[i] = length;
    length += Math.hypot(a.bx - a.ax, a.by - a.ay);
    path.push([a.ax, a.ay], [a.bx, a.by]);
  });
  const seconds = Math.floor((length - START_OFFSET_M) / SPEED_MPS) + 1;
  const d: Drive = { arcs: net.route, start, length, seconds, truthX: new Float64Array(seconds), truthY: new Float64Array(seconds), truthArc: new Int32Array(seconds), path };
  for (let s = 0; s < seconds; s++) {
    const p = positionAt(d, net, s);
    d.truthX[s] = p.x;
    d.truthY[s] = p.y;
    d.truthArc[s] = p.arc;
  }
  return d;
}

/** True position, heading and arc at `t` seconds (fractional is fine; used to move the car smoothly). */
export function positionAt(d: Drive, net: Network, t: number): { x: number; y: number; arc: number; angle: number } {
  const s = Math.min(d.length - 1e-6, Math.max(0, START_OFFSET_M + t * SPEED_MPS));
  let lo = 0;
  let hi = d.arcs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((d.start[mid] as number) <= s) lo = mid;
    else hi = mid - 1;
  }
  const id = d.arcs[lo] as number;
  const a = net.arcs[id] as Arc;
  const l = Math.hypot(a.bx - a.ax, a.by - a.ay);
  const f = l > 0 ? (s - (d.start[lo] as number)) / l : 0;
  return { x: a.ax + (a.bx - a.ax) * f, y: a.ay + (a.by - a.ay) * f, arc: id, angle: a.heading };
}

export interface Fix {
  /** Seconds since the start of the trip. */
  t: number;
  x: number;
  y: number;
  truthX: number;
  truthY: number;
  truthArc: number;
}

/** The reproducible noise of one seed: one pair of standard normals per second of driving. */
export function noiseFor(seed: number, seconds: number): Float64Array {
  return standardNormals(seed, seconds * 2);
}

/**
 * Noisy fixes: the true position plus sigma times the seed's normals, kept at every `gap`-th second.
 * Because the normals are fixed by the seed, moving sigma slides every dot along a fixed line instead of re-rolling it.
 */
export function makeFixes(d: Drive, noise: Float64Array, sigma: number, gap: number): Fix[] {
  const fixes: Fix[] = [];
  for (let s = 0; s < d.seconds; s += Math.max(1, Math.round(gap))) {
    const tx = d.truthX[s] as number;
    const ty = d.truthY[s] as number;
    fixes.push({ t: s, x: tx + sigma * (noise[2 * s] as number), y: ty + sigma * (noise[2 * s + 1] as number), truthX: tx, truthY: ty, truthArc: d.truthArc[s] as number });
  }
  return fixes;
}

export interface Candidate {
  arc: number;
  /** Distance from the fix to the road, metres. */
  dist: number;
  /** Where the closest point on the road is, and how far along the road (0..1) it lies. */
  fx: number;
  fy: number;
  t: number;
}

/** The `k` nearest roads to a point, nearest first. Exact point-to-segment distance (the project ranks by arc midpoint first). */
export function nearestArcs(net: Network, x: number, y: number, k: number): Candidate[] {
  const best: Candidate[] = [];
  const want = Math.min(k, net.arcs.length);
  for (const a of net.arcs) {
    const r = distanceToArc(a, x, y);
    if (best.length === want && r.d >= (best[want - 1] as Candidate).dist) continue;
    let i = best.length === want ? want - 1 : best.length;
    while (i > 0 && (best[i - 1] as Candidate).dist > r.d) {
      best[i] = best[i - 1] as Candidate;
      i--;
    }
    best[i] = { arc: a.id, dist: r.d, fx: r.x, fy: r.y, t: r.t };
  }
  return best;
}
