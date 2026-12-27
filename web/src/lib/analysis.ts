import { worldX, worldY } from './decode';
import { M_PER_DEG, maxOf, median } from './geo';
import { arcAtPos, buildRouteIndex, mapFixesToRoute, revealPosition, type RouteIndex, type Snap } from './route';
import { buildTrail, type Trail } from './trail';
import { findTwinCluster, type TwinCluster } from './tour';
import type { DecodedTrip } from './types';

/** Everything the replay derives from a decoded trip, computed once when the trip loads. All of it is a visual aid computed in the browser from saved results. */
export interface TripAnalysis {
  trail: Trail;
  /** the saved PathSnap route as a polyline, or null when the trip has none */
  route: RouteIndex | null;
  /** nearest point on the PathSnap route for every shown fix */
  snaps: (Snap | null)[];
  /** distance from each fix to the route, metres (NaN when there is no route) */
  snapDist: Float64Array;
  /** the snapped points in normalised Web Mercator, x then y per fix (NaN when there is no route) */
  snapWorld: Float64Array;
  /** where along the route each fix is placed by the monotone reveal mapping, metres */
  reveal: Float64Array;
  twinCluster: TwinCluster | null;
  /** twinBefore[k]: reverse-twin arcs among the first k arcs of the route (length count + 1). All zero without a route. */
  twinBefore: Int32Array;
  /** offBefore[k]: arcs of class 2 among the first k (the repair bridges are in here, so it is not a count of wrong guesses). */
  offBefore: Int32Array;
}

/**
 * `pred` overrides which route is analysed (a stage's own route in richer data); by default it is the trip's final route.
 */
export function analyseTrip(trip: DecodedTrip, pred: DecodedTrip['pred'] = trip.pred): TripAnalysis {
  const trail = buildTrail(trip.gps);
  const n = trip.gps.count;
  const snapDist = new Float64Array(n).fill(Number.NaN);
  const snaps: (Snap | null)[] = new Array<Snap | null>(n).fill(null);
  const snapWorld = new Float64Array(2 * n).fill(Number.NaN);
  let route: RouteIndex | null = null;
  let reveal: Float64Array = new Float64Array(n);
  if (pred && pred.count > 0) {
    route = buildRouteIndex(pred, trail.proj);
    for (let i = 0; i < n; i++) {
      const s = route.nearest(trail.x[i] as number, trail.y[i] as number);
      snaps[i] = s;
      if (s) {
        snapDist[i] = s.dist;
        snapWorld[2 * i] = worldX(trail.proj.lon0 + s.x / trail.proj.kx);
        snapWorld[2 * i + 1] = worldY(trail.proj.lat0 + s.y / M_PER_DEG);
      }
    }
    reveal = mapFixesToRoute(trail.x, trail.y, route);
  }
  const cnt = pred?.count ?? 0;
  const twinBefore = new Int32Array(cnt + 1);
  const offBefore = new Int32Array(cnt + 1);
  for (let k = 0; k < cnt; k++) {
    const c = pred?.classes[k];
    twinBefore[k + 1] = (twinBefore[k] as number) + (c === 1 ? 1 : 0);
    offBefore[k + 1] = (offBefore[k] as number) + (c === 2 ? 1 : 0);
  }
  return { trail, route, snaps, snapDist, snapWorld, reveal, twinCluster: pred ? findTwinCluster(pred) : null, twinBefore, offBefore };
}

export interface SnapStats {
  count: number;
  median: number | null;
  max: number | null;
}

/** Median and maximum snap distance over the first `shown` fixes. Null figures when there is no route or no fix yet. */
export function snapStats(a: TripAnalysis, shown: number): SnapStats {
  if (!a.route || shown <= 0) return { count: 0, median: null, max: null };
  const n = Math.min(shown, a.snapDist.length);
  return { count: n, median: median(a.snapDist, n), max: maxOf(a.snapDist, n) };
}

/** Route distance revealed at the vehicle's place: fix index i plus fraction frac, or the whole route when `whole`. */
export function revealedLength(a: TripAnalysis, index: number, frac: number, whole: boolean): number {
  if (!a.route) return 0;
  if (whole) return a.route.total;
  if (index < 0) return 0;
  return revealPosition(a.reveal, index, frac);
}

/** Arc index and fraction of that arc reached when `pos` metres of the route are revealed. */
export function revealArc(route: RouteIndex, pos: number): { arc: number; frac: number } {
  if (pos >= route.total) return { arc: route.count, frac: 0 };
  const arc = arcAtPos(route.cum, route.count, pos);
  const len = (route.cum[arc + 1] as number) - (route.cum[arc] as number);
  return { arc, frac: len > 0 ? Math.max(0, Math.min(1, (pos - (route.cum[arc] as number)) / len)) : 1 };
}
