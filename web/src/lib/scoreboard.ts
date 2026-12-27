import { revealArc, type TripAnalysis, snapStats } from './analysis';
import { revealedLength } from './analysis';
import type { CoarseState } from './engine';
import { trailStateAt } from './trail';
import type { DecodedTrip } from './types';

/** Everything the live scoreboard shows. A field is null when the data cannot honestly give it. */
export interface Live {
  /** observations passed (counted in the original trip when the file gives their indices, else shown fixes) and the trip's total */
  fixes: number;
  fixTotal: number;
  distance: number;
  /** median snap distance of the fixes passed so far, metres */
  snapMedian: number | null;
  /** route arcs drawn so far, and how many of them are the reverse-direction twin of a true road (arc level, from the arc classes) */
  arcs: number | null;
  twinArcs: number | null;
  /** per-fix correctness for the stage on screen. Present only when the data has flags for it; otherwise null. */
  right: number | null;
  wrong: number | null;
  /** of the wrong ones, how many sit on the reverse twin (counted over the shown fixes) */
  wrongTwin: number | null;
  /** share of the observations passed that were right, 0..1 */
  rightShare: number | null;
}

/**
 * `code` and `running` are the stage's saved flags (story file) when it has them. With `running` the counts are over every observation
 * passed; with `code` alone (the nearest-road fallback from the trip file) they are over the shown fixes passed.
 */
export function liveNumbers(
  trip: DecodedTrip,
  a: TripAnalysis,
  s: Pick<CoarseState, 't' | 'shown'>,
  whole: boolean,
  code: Uint8Array | null = null,
  running: Int32Array | null = null,
): Live {
  const st = trailStateAt(trip.gps, a.trail, s.t);
  const shown = Math.min(s.shown, trip.gps.count);
  const obs = trip.gps.obs;
  const passed = shown > 0 && obs ? (obs[shown - 1] as number) + 1 : shown;
  const total = trip.gps.nTotal ?? trip.gps.count;
  let arcs: number | null = null;
  let twinArcs: number | null = null;
  if (a.route && trip.pred) {
    const pos = revealedLength(a, st.index, st.frac, whole || s.t >= (trip.gps.span ?? 0));
    const lim = revealArc(a.route, pos);
    arcs = Math.min(lim.arc, a.twinBefore.length - 1);
    twinArcs = a.twinBefore[arcs] as number;
  }
  let right: number | null = null;
  let wrong: number | null = null;
  let wrongTwin: number | null = null;
  if (code && code.length >= shown) {
    let w = 0;
    let t = 0;
    for (let i = 0; i < shown; i++) {
      if (code[i] !== 0) w++;
      if (code[i] === 2) t++;
    }
    wrongTwin = t;
    if (running && shown > 0) {
      right = running[shown - 1] as number;
      wrong = passed - right;
    } else {
      wrong = w;
      right = shown - w;
    }
  }
  const denom = running && shown > 0 ? passed : shown;
  return {
    fixes: passed,
    fixTotal: total,
    distance: st.distance,
    snapMedian: snapStats(a, shown).median,
    arcs,
    twinArcs,
    right,
    wrong,
    wrongTwin,
    rightShare: right !== null && denom > 0 ? right / denom : null,
  };
}

/** Trip length in kilometres from the true route (not the shown GPS points, which are subsampled), or null with no route. */
export function tripKm(trip: Pick<DecodedTrip, 'truth' | 'gps'>): number | null {
  const t = trip.truth;
  if (t.count === 0) return null;
  let m = 0;
  const R = 6371008.8;
  for (let k = 0; k < t.count; k++) {
    const la1 = ((t.latlon[4 * k] as number) * Math.PI) / 180;
    const la2 = ((t.latlon[4 * k + 2] as number) * Math.PI) / 180;
    const dLat = la2 - la1;
    const dLon = (((t.latlon[4 * k + 3] as number) - (t.latlon[4 * k + 1] as number)) * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
    m += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return m / 1000;
}
