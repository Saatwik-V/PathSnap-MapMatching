import type { Segments } from './types';

export interface TwinCluster {
  /** first and last arc of the run, in route order (inclusive) */
  start: number;
  end: number;
  /** reverse-twin arcs inside the run */
  twinArcs: number;
  /** reverse-twin arcs on the whole route */
  totalTwinArcs: number;
  /** [minLat, minLon, maxLat, maxLon] over the run */
  bounds: [number, number, number, number];
}

/**
 * The largest cluster of class-1 (reverse-direction twin) arcs: runs of twin arcs in route order, where up to `maxGap` arcs of another
 * class may sit between two twin arcs of the same run (a short detour does not split an error). Largest means most twin arcs; a tie goes to the earlier run.
 * Route order is the only order PathSnap's arcs have, so the cluster is a stretch of the route, not a set of points in time.
 */
export function findTwinCluster(pred: Pick<Segments, 'latlon' | 'count'> & { classes: Int8Array }, maxGap = 2): TwinCluster | null {
  const twins: number[] = [];
  for (let k = 0; k < pred.count; k++) if (pred.classes[k] === 1) twins.push(k);
  if (twins.length === 0) return null;
  const runs: { start: number; end: number; n: number }[] = [];
  let cur = { start: twins[0] as number, end: twins[0] as number, n: 1 };
  for (let i = 1; i < twins.length; i++) {
    const k = twins[i] as number;
    if (k - cur.end - 1 <= maxGap) {
      cur.end = k;
      cur.n++;
    } else {
      runs.push(cur);
      cur = { start: k, end: k, n: 1 };
    }
  }
  runs.push(cur);
  let best = runs[0] as (typeof runs)[number];
  for (const r of runs) if (r.n > best.n) best = r;
  let s = Infinity;
  let w = Infinity;
  let n = -Infinity;
  let e = -Infinity;
  for (let k = best.start; k <= best.end; k++) {
    for (const o of [0, 2]) {
      const lat = pred.latlon[4 * k + o] as number;
      const lon = pred.latlon[4 * k + o + 1] as number;
      if (lat < s) s = lat;
      if (lat > n) n = lat;
      if (lon < w) w = lon;
      if (lon > e) e = lon;
    }
  }
  return { start: best.start, end: best.end, twinArcs: best.n, totalTwinArcs: twins.length, bounds: [s, w, n, e] };
}
