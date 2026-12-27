import { fmtFraction, fmtPercentValue } from './format';
import type { SummaryTripRow } from './types';

export type DumbbellMetric = 'accuracy' | 'continuity';

export interface Mark {
  key: 'clf' | 'hmm' | 'rep';
  label: string;
  /** value on the 0..100 axis, or null when the data has none */
  value: number | null;
  shown: string;
}

/** The stage values of one trip on a 0..100 scale. Accuracy of the repaired route equals the HMM's, because repair never changes which road a point is matched to. */
export function marksFor(row: SummaryTripRow, metric: DumbbellMetric): Mark[] {
  if (metric === 'accuracy') {
    const clf = row.classifierAccuracy === null ? null : row.classifierAccuracy * 100;
    const hmm = row.hmmAccuracy === null ? null : row.hmmAccuracy * 100;
    return [
      { key: 'clf', label: 'Classifier alone', value: clf, shown: fmtFraction(row.classifierAccuracy) },
      { key: 'rep', label: 'HMM, with or without repair', value: hmm, shown: fmtFraction(row.hmmAccuracy) },
    ];
  }
  return [
    { key: 'clf', label: 'Classifier alone', value: row.classifierContinuityPct, shown: fmtPercentValue(row.classifierContinuityPct) },
    { key: 'hmm', label: 'HMM', value: row.hmmContinuityBeforePct, shown: fmtPercentValue(row.hmmContinuityBeforePct) },
    { key: 'rep', label: 'HMM plus repair', value: row.continuityPct, shown: fmtPercentValue(row.continuityPct) },
  ];
}
