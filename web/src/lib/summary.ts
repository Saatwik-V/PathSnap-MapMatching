import type { DecodedSummary, SummaryTripRow } from './types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Read /api/summary tolerantly: every figure may be missing and then shows as absent. Returns null if the shape is unusable. */
export function decodeSummary(raw: unknown): DecodedSummary | null {
  if (!isRecord(raw) || !isRecord(raw.student_test)) return null;
  const st = raw.student_test;
  const mean = isRecord(st.mean_of_trips_pct) ? st.mean_of_trips_pct : {};
  const pooled = isRecord(st.pooled_over_points) ? st.pooled_over_points : {};
  const dir = isRecord(st.direction_errors) ? st.direction_errors : {};
  const repair = isRecord(st.repair) ? st.repair : {};
  const storyMean = isRecord(raw.story) && isRecord(raw.story.mean_of_trips_pct) ? raw.story.mean_of_trips_pct : {};
  const ev = isRecord(raw.evaluator_dry_run) ? raw.evaluator_dry_run : null;

  const rows: SummaryTripRow[] = [];
  if (Array.isArray(raw.trips)) {
    for (const r of raw.trips) {
      if (!isRecord(r) || typeof r.id !== 'string' || r.partition !== 'student_test') continue;
      rows.push({
        id: r.id,
        classifierContinuityPct: num(r.classifier_only_continuity_pct),
        hmmContinuityBeforePct: num(r.hmm_continuity_pct_before_repair),
        partition: r.partition,
        hasGeometry: r.has_geometry === true,
        nPoints: num(r.n_points),
        hmmAccuracy: num(r.hmm_accuracy),
        classifierAccuracy: num(r.classifier_only_accuracy),
        continuityPct: num(r.hmm_continuity_pct_after_repair),
        wrongReverseTwinShare: num(r.wrong_reverse_twin_share),
      });
    }
  }

  return {
    nTrips: num(st.n_trips),
    nPoints: num(st.n_points),
    note: str(st.note),
    pipeline: {
      nearestAccuracyPct: num(storyMean.nearest_road_accuracy),
      classifierAccuracyPct: num(mean.classifier_only_accuracy),
      hmmAccuracyPct: num(mean.hmm_accuracy),
      repairAccuracyPct: num(mean.hmm_plus_repair_accuracy),
      classifierContinuityPct: num(mean.classifier_only_continuity),
      hmmContinuityBeforePct: num(mean.hmm_continuity_before_repair),
      repairContinuityPct: num(mean.hmm_continuity_after_repair),
      directionAgnosticAccuracyPct: num(mean.direction_agnostic_accuracy),
    },
    pooledWrongPoints: num(pooled.wrong_points) ?? num(dir.wrong_points),
    pooledPoints: num(pooled.points),
    pooledTwinShare: num(dir.pooled_share_of_wrong_points_on_twin),
    perTripTwinShareMean: num(dir.mean_of_per_trip_shares),
    twinPointsApprox: num(dir.wrong_on_reverse_direction_twin_approx),
    gapsRepaired: num(repair.gaps_repaired),
    gapsUnrepairable: num(repair.gaps_unrepairable),
    tripsHmmBeatClassifier: num(dir.trips_where_hmm_beat_classifier),
    evaluator: ev
      ? { nTrips: num(ev.n_trips), meanAccuracyPct: num(ev.mean_hmm_accuracy_pct), note: str(ev.note) }
      : null,
    rows,
  };
}
