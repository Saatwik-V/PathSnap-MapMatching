import { fmtCount, fmtFraction, fmtPercentValue } from './format';
import type { DecodedTrip, Segments } from './types';
import type { LayerFlags } from '../map/palette';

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

export type Bounds = [number, number, number, number];

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** where to fly (null: leave the view alone) */
  bounds: Bounds | null;
  /** layers forced for this step; the rest keep the visitor's own choice */
  flags: Partial<LayerFlags>;
  /** draw the dimming ring around `bounds`; false for steps about the whole trip */
  spotlight: boolean;
  /** which side panel to bring forward on a phone */
  dock?: 'trips' | 'layers' | 'numbers';
  /** open the before-and-after split at this fraction of the width, or null to close it */
  split: number | null;
  link?: { href: string; label: string };
}

export interface TourFacts {
  snapMedian: number | null;
  snapMax: number | null;
}

const ALL_OFF: Partial<LayerFlags> = { truth: false, onRoute: false, twin: false, offRoute: false, snap: false };

/**
 * The guided tour for one trip. Every sentence is built from what the saved data holds; a trip with no PathSnap route or no twin
 * arcs gets a step that says so instead of an empty highlight. Pure function of the decoded trip, so it is testable without a map.
 */
export function buildTourSteps(trip: DecodedTrip, cluster: TwinCluster | null, facts: TourFacts): TourStep[] {
  const pred = trip.pred;
  const m = trip.metrics;
  const whole: Bounds = trip.focus;
  const steps: TourStep[] = [];

  const shown = trip.gps.count;
  const every = trip.gps.step && trip.gps.step > 1 ? `, every ${trip.gps.step}${ordSuffix(trip.gps.step)} reading` : '';
  steps.push({
    id: 'noisy',
    title: 'Raw GPS is noisy',
    body: `These ${fmtCount(shown)} dots are what the receiver reported${every}. They scatter around the road instead of sitting on it, so the nearest road is not always the right one.`,
    bounds: whole,
    flags: { ...ALL_OFF },
    spotlight: false,
    split: null,
  });

  if (pred) {
    steps.push({
      id: 'matched',
      title: 'The route PathSnap returned',
      body: `PathSnap turned those readings into a sequence of ${fmtCount(pred.count)} road arcs. Each arc is one direction of one road, so the two sides of a street are two arcs. This is a saved result, not something your browser just computed.`,
      bounds: whole,
      flags: { ...ALL_OFF, onRoute: true, twin: true, offRoute: true },
      spotlight: false,
      split: 0.5,
    });
  } else {
    steps.push({
      id: 'matched',
      title: 'No PathSnap route for this trip',
      body: 'This is a training example. The classifier learned from it, so the saved results hold no PathSnap route and no accuracy figure for it. Open a student-test trip to see the matched route.',
      bounds: whole,
      flags: { ...ALL_OFF },
      spotlight: false,
      split: null,
    });
  }

  steps.push({
    id: 'truth',
    title: 'The true route',
    body: 'The pale blue band is the reference route that came with the data. Accuracy asks whether a matched road is anywhere on this band, which is lenient: it ignores when the car was there.',
    bounds: whole,
    flags: { ...ALL_OFF, truth: true, onRoute: !!pred, twin: !!pred, offRoute: !!pred },
    spotlight: false,
    split: null,
  });

  if (!pred) {
    steps.push({
      id: 'twin',
      title: 'Opposite carriageway',
      body: 'There is no PathSnap route for this trip, so there is nothing to compare against the true route.',
      bounds: null,
      flags: { ...ALL_OFF, truth: true },
      spotlight: false,
      split: null,
    });
  } else if (!cluster) {
    steps.push({
      id: 'twin',
      title: 'No opposite-carriageway arcs here',
      body: 'On this trip PathSnap never used the opposite-direction twin of a true-route arc. The errors it does have are elsewhere: arcs off the route, or points whose road is not on it.',
      bounds: null,
      flags: { ...ALL_OFF, truth: true, onRoute: true, twin: true, offRoute: true },
      spotlight: false,
      split: null,
    });
  } else {
    const share = m.wrong_reverse_twin_share;
    const tail = typeof share === 'number' ? ` On this trip about ${fmtFraction(share, 0)} of the wrong points sit on the twin of a true road; over all ten trips it is about 40%.` : '';
    steps.push({
      id: 'twin',
      title: 'Right street, wrong side',
      body: `The orange arcs are PathSnap's pick of the opposite carriageway. This stretch has ${fmtCount(cluster.twinArcs)} of the route's ${fmtCount(cluster.totalTwinArcs)} such arcs, the biggest cluster on the trip. The route stays connected, so continuity cannot see it.${tail}`,
      bounds: cluster.bounds,
      flags: { ...ALL_OFF, truth: true, onRoute: true, twin: true, offRoute: true },
      spotlight: true,
      split: null,
    });
  }

  if (pred && facts.snapMedian !== null && facts.snapMax !== null) {
    steps.push({
      id: 'snap',
      title: 'How far each reading moves',
      body: `The thin lines join each reading to the nearest point on the saved route: ${facts.snapMedian.toFixed(1)} m at the median, ${facts.snapMax.toFixed(1)} m at the longest. That measures how far the readings sit from the route PathSnap returned. It is not an error figure, because the route can be on the wrong road.`,
      bounds: whole,
      flags: { ...ALL_OFF, onRoute: true, twin: true, offRoute: true, snap: true },
      spotlight: false,
      split: null,
    });
  }

  const hasNumbers = trip.countsTowardsAccuracy && pred !== null && typeof m.hmm_accuracy === 'number';
  steps.push({
    id: 'metrics',
    title: 'What the numbers mean',
    body: hasNumbers
      ? `Strict accuracy ${fmtFraction(m.hmm_accuracy)} is the share of points whose matched road is on the true route. Continuity ${fmtPercentValue(m.hmm_continuity_pct_after_repair)} only says consecutive arcs join up. Connected is not correct. These are development results on 10 held-out trips.`
      : 'There are no accuracy figures for this trip in the saved results, so none are shown. Across the ten student-test trips the figures are in the Compare view.',
    bounds: null,
    flags: { onRoute: !!pred, twin: !!pred, offRoute: !!pred },
    spotlight: false,
    dock: 'numbers',
    split: null,
  });

  steps.push({
    id: 'how',
    title: 'How the route is found',
    body: 'Candidate roads from a KD-tree, a classifier that scores them, an HMM with Viterbi decoding, then connectivity repair. The explainer lets you run the HMM idea on a toy road network.',
    bounds: null,
    flags: {},
    spotlight: false,
    split: null,
    link: { href: '#/how', label: 'Open How it works' },
  });
  return steps;
}

function ordSuffix(n: number): string {
  const m100 = n % 100;
  const m10 = n % 10;
  return m100 >= 11 && m100 <= 13 ? 'th' : m10 === 1 ? 'st' : m10 === 2 ? 'nd' : m10 === 3 ? 'rd' : 'th';
}
