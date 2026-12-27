import { useState } from 'react';
import type { Api } from '../lib/api';
import { CAVEAT_CONNECTED, CAVEAT_DEV, CAVEAT_LENIENT } from '../lib/content';
import { fmtCount, fmtFraction, fmtPercentValue } from '../lib/format';
import { useAsync } from '../hooks/useAsync';
import { ErrorNotice } from '../components/Status';
import { PipelineChart } from '../components/PipelineChart';
import { ModelTable } from '../components/charts/ModelTable';
import { TripDumbbell } from '../components/charts/TripDumbbell';
import type { DumbbellMetric } from '../lib/dumbbell';
import { TwinShare } from '../components/charts/TwinShare';

interface Props {
  api: Api;
  onOpenTrip: (id: string) => void;
}

export default function CompareView({ api, onOpenTrip }: Props) {
  const [retrySummary, setRetrySummary] = useState(0);
  const [retryModels, setRetryModels] = useState(0);
  const [metric, setMetric] = useState<DumbbellMetric>('accuracy');
  const summary = useAsync('summary', (s) => api.getSummary(s), undefined, retrySummary);
  const models = useAsync('models', (s) => api.getModels(s), undefined, retryModels);
  const s = summary.data;

  return (
    <div className="page page-compare">
      <header className="page-head">
        <h1>Compare</h1>
        <p className="lede">
          What each stage of PathSnap adds, trip by trip, and how the five classifier families compared. Every figure is copied from a saved result file; nothing here is computed from a new run.
        </p>
        <div className="caveat" role="note">
          <p>{CAVEAT_DEV}</p>
          <p>{CAVEAT_CONNECTED}</p>
          <p>{CAVEAT_LENIENT}</p>
        </div>
      </header>

      {summary.status === 'error' && !s && <ErrorNotice title="The summary could not be loaded" detail={summary.error.message} onRetry={() => setRetrySummary((n) => n + 1)} />}
      {!s && summary.status !== 'error' && <p className="loading-line">Loading the summary</p>}

      {s && (
        <>
          <section className="block" aria-labelledby="c-stages">
            <h2 id="c-stages">Pipeline stages</h2>
            <p className="lede">
              Averaged over the ten student-test trips, accuracy goes from {fmtPercentValue(s.pipeline.classifierAccuracyPct)} for the classifier alone to {fmtPercentValue(s.pipeline.hmmAccuracyPct)} with the HMM. Repair does not change it. Continuity goes {fmtPercentValue(s.pipeline.classifierContinuityPct)}, {fmtPercentValue(s.pipeline.hmmContinuityBeforePct)}, then {fmtPercentValue(s.pipeline.repairContinuityPct)}, which says the route joins up and nothing more.
            </p>
            <div className="chart-box">
              <PipelineChart pipeline={s.pipeline} />
            </div>
            <p className="aside">
              The HMM beat the classifier on {s.tripsHmmBeatClassifier !== null ? fmtCount(s.tripsHmmBeatClassifier) : '\u2014'} of 10 trips. Repair bridged {fmtCount(s.gapsRepaired)} gaps and left {fmtCount(s.gapsUnrepairable)} that were beyond the 400 m search radius.
            </p>
          </section>

          <section className="block" aria-labelledby="c-trips">
            <h2 id="c-trips">Trip by trip</h2>
            <div className="seg" role="group" aria-label="Metric">
              <button type="button" aria-pressed={metric === 'accuracy'} onClick={() => setMetric('accuracy')}>
                Accuracy
              </button>
              <button type="button" aria-pressed={metric === 'continuity'} onClick={() => setMetric('continuity')}>
                Continuity
              </button>
            </div>
            <p className="lede">
              {metric === 'accuracy'
                ? 'Strict accuracy: the matched road is anywhere on the true route. The HMM and the repaired route share one mark, because repair never changes which road a point is matched to.'
                : 'Continuity: consecutive arcs join up. It is high after repair by construction, and it cannot see a wrong road that still connects.'}
            </p>
            <TripDumbbell rows={s.rows} metric={metric} onOpen={onOpenTrip} />
          </section>

          <section className="block" aria-labelledby="c-dir">
            <h2 id="c-dir">The main error: the other side of the street</h2>
            <p className="lede">The two directions of a street are almost the same segment. Pooled over the ten trips, about 40% of the wrong points sit on the opposite-direction twin of a true road. It is connected, so continuity does not notice.</p>
            <TwinShare summary={s} onOpen={onOpenTrip} />
          </section>
        </>
      )}

      <section className="block" aria-labelledby="c-models">
        <h2 id="c-models">Five model families</h2>
        {models.status === 'error' && !models.data && <ErrorNotice title="The model comparison could not be loaded" detail={models.error.message} onRetry={() => setRetryModels((n) => n + 1)} />}
        {!models.data && models.status !== 'error' && <p className="loading-line">Loading the model comparison</p>}
        {models.data && (
          <>
            <p className="lede">
              One family from each of five kinds, compared under trip-grouped cross-validation so no trip is on both sides. They land close together
              {models.data.histgbGapToBest !== null ? `: HistGradientBoosting is ${models.data.histgbGapToBest.toFixed(4)} macro F1 behind the neural network` : ''}
              {models.data.mlpToHistgbRatio !== null ? ` and trains about ${Math.round(models.data.mlpToHistgbRatio)} times faster` : ''}. That is why it was the one tuned and used.
            </p>
            <ModelTable models={models.data} />
            <ul className="notes">
              {models.data.scopes.cv && <li>{models.data.scopes.cv}</li>}
              {models.data.scopes.studentTest && <li>{models.data.scopes.studentTest}</li>}
              {models.data.scopes.continuity && <li>{models.data.scopes.continuity}</li>}
              {models.data.top1Range && (
                <li>
                  Student-test Top-1 accuracy here is the share of GPS points whose highest-scoring candidate is on the route, from {fmtFraction(models.data.top1Range[0], 2)} to {fmtFraction(models.data.top1Range[1], 2)}. It is a different measure from the 86.3% and 88.9% pipeline accuracies above, so do not compare the two sets of numbers.
                </li>
              )}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
