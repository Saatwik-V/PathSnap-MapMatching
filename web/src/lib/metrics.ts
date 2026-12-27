import { ABSENT, fmtCount, fmtMetric } from './format';
import type { TripMetrics } from './types';

export interface MetricRow {
  key: keyof TripMetrics;
  label: string;
  value: string;
  /** Short plain-language gloss, shown under the label. */
  gloss?: string;
  available: boolean;
}

export interface StageRow {
  id: 'classifier' | 'hmm' | 'repair';
  label: string;
  accuracy: string;
  continuity: string;
  accuracyAvailable: boolean;
  continuityAvailable: boolean;
}

export interface MetricsView {
  headline: MetricRow[];
  stages: StageRow[];
  repair: MetricRow[];
  errors: MetricRow[];
  /** "61 of 83 wrong points", or null when either figure is missing. */
  twinSentence: string | null;
  /** False when the trip has no metrics at all (the training trip). */
  hasAny: boolean;
}

function row(m: TripMetrics, key: keyof TripMetrics, label: string, gloss?: string): MetricRow {
  const value = fmtMetric(key, m[key]);
  return { key, label, gloss, value, available: value !== ABSENT };
}

/** Turns the raw metrics object into display rows. Every field may be absent; absent fields render as an em dash. */
export function buildMetricsView(m: TripMetrics): MetricsView {
  const stage = (id: StageRow['id'], label: string, acc: keyof TripMetrics, cont: keyof TripMetrics): StageRow => {
    const accuracy = fmtMetric(acc, m[acc]);
    const continuity = fmtMetric(cont, m[cont]);
    return { id, label, accuracy, continuity, accuracyAvailable: accuracy !== ABSENT, continuityAvailable: continuity !== ABSENT };
  };
  const twin = m.wrong_reverse_twin_points_approx;
  const wrong = m.wrong_points;
  const twinSentence =
    typeof twin === 'number' && typeof wrong === 'number' && wrong > 0 ? `about ${fmtCount(twin)} of ${fmtCount(wrong)} wrong points` : null;
  const view: MetricsView = {
    headline: [
      row(m, 'hmm_accuracy', 'Strict accuracy', 'Matched road is anywhere on the true route.'),
      row(m, 'direction_agnostic_accuracy', 'Direction-agnostic accuracy', 'Also counts the opposite-direction twin as right.'),
    ],
    stages: [
      stage('classifier', 'Classifier alone', 'classifier_only_accuracy', 'classifier_only_continuity_pct'),
      stage('hmm', '+ HMM and Viterbi', 'hmm_accuracy', 'hmm_continuity_pct_before_repair'),
      stage('repair', '+ connectivity repair', 'hmm_accuracy', 'hmm_continuity_pct_after_repair'),
    ],
    repair: [row(m, 'gaps_repaired', 'Gaps repaired'), row(m, 'gaps_unrepairable', 'Gaps left broken', 'Beyond the 400 m search radius.')],
    errors: [
      row(m, 'wrong_points', 'Wrong points', 'Matched road is not on the true route.'),
      row(m, 'wrong_reverse_twin_share', 'Wrong points on the reverse twin', 'Right street, opposite direction.'),
      row(m, 'no_true_candidate_share', 'Points with no true road among the 10 candidates', 'The ceiling set by candidate search.'),
      row(m, 'longest_wrong_run', 'Longest run of wrong points'),
    ],
    twinSentence,
    hasAny: false,
  };
  view.hasAny = Object.values(m).some((v) => typeof v === 'number');
  return view;
}

