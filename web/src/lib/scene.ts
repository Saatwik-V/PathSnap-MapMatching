/**
 * The geometry behind the Story page: one short stretch of one saved trip, in local metres. Pure, so it can be tested without a canvas.
 * Nothing here matches anything: every chosen road, flag and candidate is read from the trip and story files.
 */
import type { DecodedStory, DecodedTrip, Segments, StageId } from './types';

export interface Pt {
  x: number;
  y: number;
}
export interface Seg {
  a: Pt;
  b: Pt;
}

export const STRETCH_LENGTH = 24;

/** Metres east and north of (lat0, lon0). Flat-earth is fine over a few hundred metres. */
export function toMetres(lat: number, lon: number, lat0: number, lon0: number): Pt {
  return { x: (lon - lon0) * 111_320 * Math.cos((lat0 * Math.PI) / 180), y: (lat - lat0) * 110_540 };
}

/** The closest point to p on segment s. */
export function project(p: Pt, s: Seg): Pt {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len)) : 0;
  return { x: s.a.x + t * dx, y: s.a.y + t * dy };
}

export const distance = (p: Pt, q: Pt): number => Math.hypot(p.x - q.x, p.y - q.y);

/**
 * The start of the window of `length` shown readings where the HMM recovers the most of what the classifier got wrong (recovered minus
 * newly broken), keeping only windows small enough for the noise to be visible. Ties go to the window with more inspected readings.
 * This is chosen to illustrate, and the page says so.
 */
export function pickStretch(trip: DecodedTrip, story: DecodedStory, length = STRETCH_LENGTH): number {
  const clf = story.stages.classifier?.code;
  const hmm = story.stages.hmm?.code;
  const n = trip.gps.count;
  if (!clf || !hmm || n <= length) return 0;
  const inspected = new Set(story.inspector.fixes.map((f) => f.obs));
  const lat0 = trip.gps.lat[0] as number;
  const lon0 = trip.gps.lon[0] as number;
  const pts = Array.from({ length: n }, (_, i) => toMetres(trip.gps.lat[i] as number, trip.gps.lon[i] as number, lat0, lon0));
  let best = 0;
  let bestScore = -Infinity;
  for (let start = 0; start + length <= n; start++) {
    const win = pts.slice(start, start + length);
    const extent = Math.max(
      Math.max(...win.map((p) => p.x)) - Math.min(...win.map((p) => p.x)),
      Math.max(...win.map((p) => p.y)) - Math.min(...win.map((p) => p.y)),
    );
    if (extent < 80 || extent > 600) continue;
    let score = 0;
    for (let i = start; i < start + length; i++) {
      if (clf[i] !== 0 && hmm[i] === 0) score += 1;
      if (clf[i] === 0 && hmm[i] !== 0) score -= 1;
      if (trip.gps.obs && inspected.has(trip.gps.obs[i] as number)) score += 0.1;
    }
    if (score > bestScore) [best, bestScore] = [start, score];
  }
  return best;
}

export interface SceneStage {
  /** where each reading is drawn once this stage has chosen its road */
  snapped: Pt[];
  /** the road each reading was given */
  chosen: Seg[];
  /** 0 right, 1 wrong, 2 right street, opposite direction */
  code: number[];
  /** the stage's route across the stretch */
  route: Seg[];
}

export interface SceneFix {
  /** index within the stretch */
  at: number;
  candidates: { seg: Seg; prob: number; dist: number; onRoute: boolean; reverse: boolean }[];
}

export interface Scene {
  readings: Pt[];
  roads: Seg[];
  truth: Seg[];
  stages: Record<'classifier' | 'hmm' | 'repair', SceneStage>;
  /** arcs the repair added to the HMM route */
  bridges: Seg[];
  fixes: SceneFix[];
  /** the reading farthest from the reference route, and how far */
  worst: { at: number; metres: number; on: Pt };
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function segsOf(src: Segments, lat0: number, lon0: number, from = 0, to = src.count - 1): Seg[] {
  const out: Seg[] = [];
  for (let k = from; k <= to; k++) {
    const o = 4 * k;
    out.push({
      a: toMetres(src.latlon[o] as number, src.latlon[o + 1] as number, lat0, lon0),
      b: toMetres(src.latlon[o + 2] as number, src.latlon[o + 3] as number, lat0, lon0),
    });
  }
  return out;
}

const segKey = (s: Seg) => [s.a.x, s.a.y, s.b.x, s.b.y].map((v) => v.toFixed(1)).join(',');

/** Null when the trip's story lacks a stage route (level "points"), so the page shows text and figures only. */
export function buildScene(trip: DecodedTrip, story: DecodedStory, start = pickStretch(trip, story), length = STRETCH_LENGTH): Scene | null {
  const count = Math.min(length, trip.gps.count - start);
  if (count < 2) return null;
  const lat0 = trip.gps.lat[start] as number;
  const lon0 = trip.gps.lon[start] as number;
  const readings = Array.from({ length: count }, (_, i) => toMetres(trip.gps.lat[start + i] as number, trip.gps.lon[start + i] as number, lat0, lon0));

  const stage = (id: StageId): SceneStage | null => {
    const st = story.stages[id];
    if (!st?.route || !st.at) return null;
    const at = Array.from({ length: count }, (_, i) => st.at![start + i] as number);
    const all = segsOf(st.route, lat0, lon0);
    const chosen = at.map((k) => all[k]);
    if (chosen.some((s) => !s)) return null;
    return {
      chosen: chosen as Seg[],
      snapped: (chosen as Seg[]).map((s, i) => project(readings[i]!, s)),
      code: Array.from({ length: count }, (_, i) => st.code[start + i] as number),
      // The classifier's picks need not connect, so its "route" is just the roads it picked.
      route: id === 'classifier' ? (chosen as Seg[]) : all.slice(Math.min(...at), Math.max(...at) + 1),
    };
  };
  const classifier = stage('classifier');
  const hmm = stage('hmm');
  const repair = stage('repair');
  if (!classifier || !hmm || !repair) return null;

  const xs = [...readings, ...hmm.snapped].map((p) => p.x);
  const ys = [...readings, ...hmm.snapped].map((p) => p.y);
  const bounds = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  // Keep only roads within reach of the stretch: the canvas never pans.
  const reach = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) + 100;
  const near = (s: Seg) => s.a.x > bounds.minX - reach && s.a.x < bounds.maxX + reach && s.a.y > bounds.minY - reach && s.a.y < bounds.maxY + reach;
  const truth = segsOf(trip.truth, lat0, lon0).filter(near);

  let worst = { at: 0, metres: 0, on: readings[0]! };
  readings.forEach((p, i) => {
    let on = p;
    let d = Infinity;
    for (const s of truth) {
      const q = project(p, s);
      const e = distance(p, q);
      if (e < d) [on, d] = [q, e];
    }
    if (Number.isFinite(d) && d > worst.metres) worst = { at: i, metres: d, on };
  });

  const fixes: SceneFix[] = [];
  for (const f of story.inspector.fixes) {
    if (!f.latlon || !trip.gps.obs) continue;
    const at = trip.gps.obs.indexOf(f.obs) - start;
    if (at < 0 || at >= count) continue;
    const candidates = f.prob.map((prob, j) => ({
      seg: segsOf({ latlon: f.latlon!, world: f.world!, count: f.prob.length }, lat0, lon0, j, j)[0]!,
      prob,
      dist: f.dist[j] as number,
      onRoute: f.onRoute[j] === 1,
      reverse: f.reverse[j] === 1,
    }));
    fixes.push({ at, candidates });
  }

  const had = new Set(hmm.route.map(segKey));
  // A sampled network reads as random sticks at this zoom, so for those trips draw only real roads this stretch actually involved:
  // the saved candidates of its inspected readings.
  const context = trip.network.sampled ? fixes.flatMap((f) => f.candidates.map((c) => c.seg)) : segsOf(trip.network, lat0, lon0).filter(near);

  return {
    readings,
    roads: context,
    truth,
    stages: { classifier, hmm, repair },
    bridges: repair.route.filter((s) => !had.has(segKey(s))),
    fixes,
    worst,
    bounds,
  };
}

/** One step of a damped spring toward `target` (semi-implicit Euler). Returns true once it has settled. */
export function springStep(p: Pt, v: Pt, target: Pt, dt: number, stiffness = 90, damping = 14): boolean {
  v.x += ((target.x - p.x) * stiffness - v.x * damping) * dt;
  v.y += ((target.y - p.y) * stiffness - v.y * damping) * dt;
  p.x += v.x * dt;
  p.y += v.y * dt;
  if (Math.abs(v.x) + Math.abs(v.y) < 2 && distance(p, target) < 0.3) {
    p.x = target.x;
    p.y = target.y;
    v.x = v.y = 0;
    return true;
  }
  return false;
}
