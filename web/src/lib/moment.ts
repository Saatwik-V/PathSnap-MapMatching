import { pointSegment } from './geo';
import type { TripAnalysis } from './analysis';
import type { MomentRoad } from '../map/draw';
import type { DecodedStory, DecodedTrip, InspectorCands } from './types';

/** A road of the (sampled) grey network that lies close to a GPS fix. These are NOT the model's own candidate list, which the data does not hold. */
export interface NearbyRoad {
  /** index into trip.network */
  arc: number;
  /** metres from the fix to the road */
  dist: number;
  /** the closest point on the road, local metres */
  qx: number;
  qy: number;
}

interface NetXY {
  /** x1, y1, x2, y2 per network arc in the trail's local metre frame */
  xy: Float64Array;
  /** bounding boxes, minX, minY, maxX, maxY, to skip most arcs cheaply */
  box: Float64Array;
}
const cache = new WeakMap<DecodedTrip, NetXY>();

function netXY(trip: DecodedTrip, a: TripAnalysis): NetXY {
  const hit = cache.get(trip);
  if (hit) return hit;
  const net = trip.network;
  const xy = new Float64Array(net.count * 4);
  const box = new Float64Array(net.count * 4);
  const p = a.trail.proj;
  for (let k = 0; k < net.count; k++) {
    const x1 = p.x(net.latlon[4 * k + 1] as number);
    const y1 = p.y(net.latlon[4 * k] as number);
    const x2 = p.x(net.latlon[4 * k + 3] as number);
    const y2 = p.y(net.latlon[4 * k + 2] as number);
    xy[4 * k] = x1;
    xy[4 * k + 1] = y1;
    xy[4 * k + 2] = x2;
    xy[4 * k + 3] = y2;
    box[4 * k] = Math.min(x1, x2);
    box[4 * k + 1] = Math.min(y1, y2);
    box[4 * k + 2] = Math.max(x1, x2);
    box[4 * k + 3] = Math.max(y1, y2);
  }
  const v = { xy, box };
  cache.set(trip, v);
  return v;
}

/** The `k` network roads nearest to fix `i`, closest first, none farther than `maxM` metres. */
export function nearbyRoads(trip: DecodedTrip, a: TripAnalysis, fix: number, k = 10, maxM = 120): NearbyRoad[] {
  if (fix < 0 || fix >= trip.gps.count) return [];
  const { xy, box } = netXY(trip, a);
  const px = a.trail.x[fix] as number;
  const py = a.trail.y[fix] as number;
  const out: NearbyRoad[] = [];
  const max2 = maxM * maxM;
  for (let r = 0; r < trip.network.count; r++) {
    const o = 4 * r;
    // The box test: the point must be within maxM of the arc's box.
    if (px < (box[o] as number) - maxM || px > (box[o + 2] as number) + maxM || py < (box[o + 1] as number) - maxM || py > (box[o + 3] as number) + maxM) continue;
    const { d2, t } = pointSegment(px, py, xy[o] as number, xy[o + 1] as number, xy[o + 2] as number, xy[o + 3] as number);
    if (d2 > max2) continue;
    const qx = (xy[o] as number) + t * ((xy[o + 2] as number) - (xy[o] as number));
    const qy = (xy[o + 1] as number) + t * ((xy[o + 3] as number) - (xy[o + 1] as number));
    out.push({ arc: r, dist: Math.sqrt(d2), qx, qy });
  }
  out.sort((p, q) => p.dist - q.dist);
  return out.length > k ? out.slice(0, k) : out;
}

/** A fix with plenty of roads close by, in the middle of the drive, so the "several roads could be right" beat has something to show. */
export function pickBusyFix(trip: DecodedTrip, a: TripAnalysis, from = 0.25, to = 0.7, radius = 45): number {
  const n = trip.gps.count;
  if (n === 0) return -1;
  const lo = Math.floor(n * from);
  const hi = Math.max(lo + 1, Math.floor(n * to));
  let best = lo;
  let bestScore = -1;
  const step = Math.max(1, Math.floor((hi - lo) / 80));
  for (let i = lo; i < hi && i < n; i += step) {
    const near = nearbyRoads(trip, a, i, 12, radius);
    // Many roads within the radius, and a spread of directions, beat one long road.
    const score = near.length;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** Nearby network roads as drawable roads. */
export function roadsFromNearby(trip: DecodedTrip, nearby: NearbyRoad[]): MomentRoad[] {
  const w = trip.network.world;
  return nearby.map((r) => ({ w: [w[4 * r.arc] as number, w[4 * r.arc + 1] as number, w[4 * r.arc + 2] as number, w[4 * r.arc + 3] as number], dist: r.dist }));
}

/** The real candidates of a fix (story file, level "full"), as drawable roads; empty without geometry. */
export function roadsFromCands(c: InspectorCands): MomentRoad[] {
  if (!c.world) return [];
  const out: MomentRoad[] = [];
  for (let j = 0; j < c.prob.length; j++) out.push({ w: [c.world[4 * j] as number, c.world[4 * j + 1] as number, c.world[4 * j + 2] as number, c.world[4 * j + 3] as number], dist: c.dist[j] as number });
  return out;
}

/** Shown-fix index of an observation index, by binary search over the saved indices (or the sampling step when they are absent). */
export function shownIndexOf(trip: DecodedTrip, obs: number): number {
  const g = trip.gps;
  if (!g.obs) return Math.max(0, Math.min(g.count - 1, Math.round(obs / (g.step ?? 1))));
  let lo = 0;
  let hi = g.count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((g.obs[mid] as number) < obs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Inspector entries keyed by shown-fix index, ascending. */
export function inspectorIndex(trip: DecodedTrip, story: DecodedStory | null): { shown: number[]; at: Map<number, InspectorCands> } {
  const at = new Map<number, InspectorCands>();
  for (const c of story?.inspector.fixes ?? []) at.set(shownIndexOf(trip, c.obs), c);
  return { shown: [...at.keys()].sort((a, b) => a - b), at };
}

/** The inspector fix closest to `fix`, or `fix` itself when the story file has no inspector. */
export function nearestInspected(shown: number[], fix: number): number {
  if (shown.length === 0) return fix;
  let best = shown[0] as number;
  for (const s of shown) if (Math.abs(s - fix) < Math.abs(best - fix)) best = s;
  return best;
}

/** The inspector fix `delta` entries away from `fix` (-1, +1), staying inside the list. */
export function stepInspected(shown: number[], fix: number, delta: number): number {
  if (shown.length === 0) return fix + delta;
  let i = 0;
  for (let k = 0; k < shown.length; k++) if ((shown[k] as number) <= fix) i = k;
  return shown[Math.max(0, Math.min(shown.length - 1, i + delta))] as number;
}

/** What the inspector shows about one fix. Every field is from the saved data or from geometry; none is a guess about the model. */
export interface MomentFacts {
  fix: number;
  /** observation index of the fix in the original trip (1-based for display) and the trip's total */
  obs: number;
  of: number;
  /** the model's own candidates for this fix, when the story file has them */
  cands: InspectorCands | null;
  nearby: NearbyRoad[];
  /** distance from the fix to the nearest point of PathSnap's saved route, metres */
  snapDist: number | null;
  /** class of the route arc nearest to the fix: 0 on the true route, 1 reverse twin, 2 neither, null without a route */
  routeClass: number | null;
  /** the stage on screen got this fix: 0 right, 1 wrong, 2 wrong on the reverse twin, null when not saved */
  stageCode: number | null;
  nearestOnRoute: boolean | null;
  trueInTop10: boolean | null;
  speedKmh: number | null;
}

export function momentFacts(trip: DecodedTrip, a: TripAnalysis, fix: number, story: DecodedStory | null, stageCode: Uint8Array | null): MomentFacts | null {
  if (fix < 0 || fix >= trip.gps.count) return null;
  const g = trip.gps;
  const snap = a.snaps[fix] ?? null;
  const flag = (f: Uint8Array | null) => (f ? f[fix] === 1 : null);
  // Candidate scores without road geometry (level "points") cannot be matched to anything on the map, so only full candidates are used.
  const found = inspectorIndex(trip, story).at.get(fix) ?? null;
  const cands = found && found.world ? found : null;
  return {
    fix,
    obs: g.obs ? (g.obs[fix] as number) : fix,
    of: g.nTotal ?? g.count,
    cands,
    nearby: nearbyRoads(trip, a, fix),
    snapDist: snap ? snap.dist : null,
    routeClass: snap && trip.pred ? ((trip.pred.classes[snap.arc] as number | undefined) ?? null) : null,
    stageCode: stageCode ? (stageCode[fix] as number) : null,
    nearestOnRoute: flag(g.nearestOnRoute),
    trueInTop10: flag(g.trueInTop10),
    speedKmh: g.speed ? (g.speed[fix] as number) * 3.6 : null,
  };
}
