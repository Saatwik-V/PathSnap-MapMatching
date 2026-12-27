/** Types for the replay data described in web/SCHEMA.md (version 1). Fields marked optional there are optional here. */

export type Partition = 'student_test' | 'training' | 'evaluator';

/** Per-trip metrics. Accuracies and shares are fractions 0..1; fields ending `_pct` are percentages 0..100. */
export interface TripMetrics {
  n_points?: number;
  hmm_accuracy?: number;
  direction_agnostic_accuracy?: number;
  classifier_only_accuracy?: number;
  classifier_only_continuity_pct?: number;
  hmm_continuity_pct_before_repair?: number;
  hmm_continuity_pct_after_repair?: number;
  gaps_repaired?: number;
  gaps_unrepairable?: number;
  wrong_points?: number;
  wrong_reverse_twin_share?: number;
  wrong_reverse_twin_points_approx?: number;
  no_true_candidate_share?: number;
  longest_wrong_run?: number;
}

export interface TripIndexEntry {
  id: string;
  partition: Partition;
  counts_towards_accuracy_claims: boolean;
  has_prediction: boolean;
  bytes?: number;
  n_points?: number | null;
  n_gps_shown?: number;
  truth_arcs?: number;
  pred_arcs?: number;
  hmm_accuracy?: number;
  classifier_only_accuracy?: number;
  hmm_continuity_pct_after_repair?: number;
  /** [lat, lon] of the middle of the trip's box. The data names no place, so this is all there is. */
  centre?: [number, number];
  truth_km?: number;
  /** present when a story file exists for the trip (student-test trips only) */
  story?: { level: 'full' | 'points'; nearest_road_accuracy?: number; classifier_accuracy?: number };
}

export interface TripIndex {
  mode?: string;
  trips: TripIndexEntry[];
}

/** 0 on the reference route, 1 reverse-direction twin of a reference arc, 2 neither. -1: the file gave no usable class. */
export type ArcClass = -1 | 0 | 1 | 2;

/** A set of directed arcs, already resolved from the node table. */
export interface Segments {
  /** lat1, lon1, lat2, lon2 per arc (WGS84 degrees). */
  latlon: Float64Array;
  /** x1, y1, x2, y2 per arc in normalised Web Mercator (0..1), so drawing is a multiply and a subtract. */
  world: Float64Array;
  count: number;
}

export interface DecodedGps {
  count: number;
  lat: Float64Array;
  lon: Float64Array;
  worldX: Float64Array;
  worldY: Float64Array;
  /** Seconds from the first shown point. Built from `t`, else from `idx`, else the point order. */
  time: Float64Array;
  timeSource: 't' | 'idx' | 'order';
  /** speed_mps of each shown point (from consecutive-point displacement, as the original map computed it), or null when absent or unusable. */
  speed: Float64Array | null;
  /** Duration covered by the shown points, in seconds on the same scale as `time`. */
  span: number;
  step: number | null;
  nTotal: number | null;
  nTotalRange: [number, number] | null;
  /** 1 when the single nearest candidate road of a fix is on the reference route (student_test only; a naive baseline, not PathSnap). */
  nearestOnRoute: Uint8Array | null;
  /** 1 when the reference road is among the 10 candidates of a fix (student_test only; the ceiling of candidate generation). */
  trueInTop10: Uint8Array | null;
  /** Observation index (0-based, in the original trip) of each shown point, when the file gives it. */
  obs: Float64Array | null;
}

/** A PathSnap route: directed arcs in driving order with one correctness class per arc. */
export type PredRoute = Segments & { classes: Int8Array; classCounts: Record<ArcClass, number> };

/** The four stages of the pipeline, in order. */
export type StageId = 'nearest' | 'classifier' | 'hmm' | 'repair';

export interface DecodedTrip {
  id: string;
  partition: Partition;
  countsTowardsAccuracy: boolean;
  hasPrediction: boolean;
  bbox: [number, number, number, number];
  /** Bounds of the GPS points and both routes only (not the grey network), used to frame the map. */
  focus: [number, number, number, number];
  network: Segments & { sampled: boolean; sourceArcs: number | null; duplicatesDropped: number };
  truth: Segments;
  pred: PredRoute | null;
  gps: DecodedGps;
  metrics: TripMetrics;
}

export interface SummaryPipeline {
  /** mean of the ten trips for the nearest-road baseline, from the optional story block of the summary */
  nearestAccuracyPct?: number | null;
  classifierAccuracyPct: number | null;
  hmmAccuracyPct: number | null;
  repairAccuracyPct: number | null;
  classifierContinuityPct: number | null;
  hmmContinuityBeforePct: number | null;
  repairContinuityPct: number | null;
  directionAgnosticAccuracyPct: number | null;
}

export interface SummaryTripRow {
  id: string;
  /** Continuity percentages (0..100) for the three stages. */
  classifierContinuityPct: number | null;
  hmmContinuityBeforePct: number | null;
  partition: string;
  hasGeometry: boolean;
  nPoints: number | null;
  hmmAccuracy: number | null;
  classifierAccuracy: number | null;
  continuityPct: number | null;
  wrongReverseTwinShare: number | null;
}

export interface DecodedSummary {
  nTrips: number | null;
  nPoints: number | null;
  note: string | null;
  pipeline: SummaryPipeline;
  pooledWrongPoints: number | null;
  pooledPoints: number | null;
  pooledTwinShare: number | null;
  perTripTwinShareMean: number | null;
  twinPointsApprox: number | null;
  gapsRepaired: number | null;
  gapsUnrepairable: number | null;
  tripsHmmBeatClassifier: number | null;
  evaluator: { nTrips: number | null; meanAccuracyPct: number | null; note: string | null } | null;
  rows: SummaryTripRow[];
}

/** One stage of a story file. Per-fix arrays are aligned with the trip's shown points. */
export interface DecodedStage {
  id: StageId;
  label: string;
  /** over ALL observations of the trip */
  nCorrect: number;
  nWrong: number;
  nWrongTwin: number;
  /** fraction 0..1 */
  accuracy: number;
  continuityPct: number | null;
  /** per shown fix: 0 right, 1 wrong, 2 wrong on the reverse twin of a route arc */
  code: Uint8Array;
  /** per shown fix: correct observations among observations 0..idx inclusive, counted over ALL observations */
  running: Int32Array;
  /** the stage's own route (level full only); arc classes are worked out against the reference route */
  route: PredRoute | null;
  /** per shown fix, the index of the route arc the stage chose (level full only) */
  at: Int32Array | null;
}

/** The candidates of one fix, nearest first. Geometry is present at level full only. */
export interface InspectorCands {
  /** observation index */
  obs: number;
  prob: number[];
  emission: number[];
  dist: number[];
  onRoute: number[];
  reverse: number[];
  pickClassifier: number;
  pickHmm: number | null;
  /** lat1, lon1, lat2, lon2 per candidate, or null */
  latlon: Float64Array | null;
  /** x1, y1, x2, y2 per candidate in normalised Web Mercator, or null */
  world: Float64Array | null;
}

export interface DecodedStory {
  id: string;
  level: 'full' | 'points';
  nTotal: number;
  nShown: number;
  scoring: string;
  stages: Partial<Record<StageId, DecodedStage>>;
  stageOrder: StageId[];
  inspector: { k: number; sigmaM: number; betaM: number; emissionFormula: string; fixes: InspectorCands[] };
}
