import type { DecodedStage, DecodedStory, DecodedSummary, DecodedTrip, PredRoute, StageId, TripIndexEntry } from './types';

export type { StageId };
export const STAGE_ORDER: StageId[] = ['nearest', 'classifier', 'hmm', 'repair'];

export interface StageRow {
  id: StageId;
  name: string;
  /** one short phrase for a tooltip */
  hint: string;
  /** accuracy as a fraction 0..1, or null when the data has none for this stage */
  accuracy: number | null;
  /** continuity in percent, or null */
  continuity: number | null;
  /** the stage has a route of its own on the map */
  hasRoute: boolean;
  /** the stage has per-fix right and wrong flags, so the drive can score it as it goes */
  hasFlags: boolean;
  /** where the accuracy figure came from: the story file, the trip's saved metrics, or a count over the shown points only */
  basis: 'story' | 'metrics' | 'index' | 'shown-points' | 'none';
}

export const STAGE_NAMES: Record<StageId, string> = {
  nearest: 'Nearest road',
  classifier: 'Classifier alone',
  hmm: '+ HMM',
  repair: '+ Repair',
};

const HINTS: Record<StageId, string> = {
  nearest: 'Every point takes the candidate road whose midpoint is closest. The two sides of a street share a midpoint, so this is a coin flip between them.',
  classifier: 'A trained model scores each point\u2019s candidate roads on its own and the best one wins.',
  hmm: 'A hidden Markov model weighs the whole drive at once, so neighbouring points must agree.',
  repair: 'Joins gaps between roads with shortest paths. It never changes which road a point is on, so accuracy stays put.',
};
export const stageHint = (id: StageId): string => HINTS[id];

/** Share of shown fixes whose nearest candidate road is on the reference route, or null when the flags are absent. Only a fallback: see `stageRows`. */
export function nearestRoadAccuracy(trip: DecodedTrip): number | null {
  const f = trip.gps.nearestOnRoute;
  if (!f || f.length === 0) return null;
  let on = 0;
  for (let i = 0; i < f.length; i++) on += f[i] as number;
  return on / f.length;
}

const num = (v: number | undefined | null) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The pipeline rows for one trip. Preference for each figure: the story file (counted over every observation), then the trip's saved metrics,
 * then, for the nearest road only, the index entry or a count over the shown points (marked as such). A figure the data lacks is null, never zero.
 */
export function stageRows(trip: DecodedTrip, story: DecodedStory | null, entry?: TripIndexEntry): StageRow[] {
  const m = trip.metrics;
  const counted = trip.countsTowardsAccuracy && trip.pred !== null;
  return STAGE_ORDER.map((id): StageRow => {
    const st = story?.stages[id];
    let accuracy: number | null = null;
    let basis: StageRow['basis'] = 'none';
    if (st) {
      accuracy = st.accuracy;
      basis = 'story';
    } else if (counted) {
      if (id === 'classifier' && num(m.classifier_only_accuracy) !== null) [accuracy, basis] = [m.classifier_only_accuracy as number, 'metrics'];
      else if ((id === 'hmm' || id === 'repair') && num(m.hmm_accuracy) !== null) [accuracy, basis] = [m.hmm_accuracy as number, 'metrics'];
      else if (id === 'nearest') {
        const idx = num(entry?.story?.nearest_road_accuracy);
        const shown = nearestRoadAccuracy(trip);
        if (idx !== null) [accuracy, basis] = [idx, 'index'];
        else if (shown !== null) [accuracy, basis] = [shown, 'shown-points'];
      }
    }
    let continuity: number | null = st?.continuityPct ?? null;
    if (continuity === null && counted) {
      continuity = id === 'classifier' ? num(m.classifier_only_continuity_pct) : id === 'hmm' ? num(m.hmm_continuity_pct_before_repair) : id === 'repair' ? num(m.hmm_continuity_pct_after_repair) : null;
    }
    return {
      id,
      name: STAGE_NAMES[id],
      hint: HINTS[id],
      accuracy,
      continuity,
      hasRoute: st?.route != null || (id === 'repair' && trip.pred !== null),
      hasFlags: st !== undefined || (id === 'nearest' && trip.gps.nearestOnRoute !== null),
      basis,
    };
  });
}

/** What the map and the scoreboard use for one stage of one trip. */
export interface StageView {
  id: StageId;
  stage: DecodedStage | null;
  /** the route to draw: the stage's own, else the trip's final route (then `ownRoute` is false and the map shows it faded) */
  route: PredRoute | null;
  ownRoute: boolean;
  /** per shown fix: 0 right, 1 wrong, 2 wrong on the reverse twin; null when nothing saved says */
  code: Uint8Array | null;
  /** correct observations so far, per shown fix, counted over all observations; null without a story */
  running: Int32Array | null;
  /** hide the route altogether: the stage is about single points (the nearest road) and has no route to show */
  noRoute: boolean;
}

export function resolveStage(trip: DecodedTrip, story: DecodedStory | null, id: StageId): StageView {
  const stage = story?.stages[id] ?? null;
  let code: Uint8Array | null = stage?.code ?? null;
  if (!code && id === 'nearest' && trip.gps.nearestOnRoute) code = Uint8Array.from(trip.gps.nearestOnRoute, (v) => (v === 1 ? 0 : 1));
  const ownRoute = stage?.route != null || (id === 'repair' && trip.pred !== null);
  const route = stage?.route ?? trip.pred;
  return { id, stage, route, ownRoute, code, running: stage?.running ?? null, noRoute: id === 'nearest' && !stage?.route };
}

/** The three averages the story counts up, from the summary the API serves. Null parts stay null. */
export interface StoryNumbers {
  nearest: number | null;
  classifier: number | null;
  hmm: number | null;
  repairContinuity: number | null;
  /** continuity before repair, where the last line of the story starts counting */
  joinedBefore: number | null;
}
export function storyNumbers(s: DecodedSummary | null): StoryNumbers {
  return {
    nearest: s?.pipeline.nearestAccuracyPct ?? null,
    classifier: s?.pipeline.classifierAccuracyPct ?? null,
    hmm: s?.pipeline.hmmAccuracyPct ?? null,
    repairContinuity: s?.pipeline.repairContinuityPct ?? null,
    joinedBefore: s?.pipeline.hmmContinuityBeforePct ?? null,
  };
}

/** A figure that counts up from `from` to `to`; p is 0..1 and is eased. Used for every ticking number so they all move alike. */
export function countUp(from: number, to: number, p: number): number {
  const x = Math.max(0, Math.min(1, p));
  const e = 1 - Math.pow(1 - x, 3);
  return from + (to - from) * e;
}
