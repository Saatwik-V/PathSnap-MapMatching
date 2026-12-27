import { fmtCount, fmtFraction, fmtPercentValue } from '../lib/format';
import { CAVEAT_CONNECTED, CAVEAT_DEV, CAVEAT_LENIENT } from '../lib/content';
import type { Loadable } from '../hooks/useAsync';
import type { DecodedSummary } from '../lib/types';
import { ErrorNotice } from './Status';
import { PipelineChart } from './PipelineChart';
import { Value } from './Value';

interface Props {
  summary: Loadable<DecodedSummary>;
  onOpenTrip: (id: string) => void;
  onRetry: () => void;
}

export function SummaryPanel({ summary, onOpenTrip, onRetry }: Props) {
  if (summary.status === 'error' && !summary.data) {
    return <ErrorNotice title="The summary could not be loaded" detail={summary.error.message} onRetry={onRetry} />;
  }
  if (!summary.data) return <p className="loading-line">Loading the summary...</p>;
  const s = summary.data;
  const p = s.pipeline;
  return (
    <div className="summary">
      <section aria-labelledby="s-pipe">
        <h2 id="s-pipe">Across {s.nTrips !== null ? s.nTrips : 'the'} student-test trips</h2>
        <p className="lede">
          Each stage of the pipeline, averaged over the held-out trips. The HMM lifts accuracy from {fmtPercentValue(p.classifierAccuracyPct)} to{' '}
          {fmtPercentValue(p.hmmAccuracyPct)}; repair lifts continuity to {fmtPercentValue(p.repairContinuityPct)} without touching accuracy.
        </p>
        <PipelineChart pipeline={p} />
        <div className="caveat" role="note">
          <p>{CAVEAT_DEV}</p>
          <p>{CAVEAT_CONNECTED}</p>
          <p>{CAVEAT_LENIENT}</p>
        </div>
      </section>

      <section aria-labelledby="s-dir">
        <h3 id="s-dir">Where the errors are</h3>
        <dl className="ledger">
          <div className="ledger-row">
            <dt>
              Wrong points, pooled
              <span className="gloss">Over all {fmtCount(s.pooledPoints)} points in the ten trips.</span>
            </dt>
            <dd>
              <Value text={fmtCount(s.pooledWrongPoints)} />
            </dd>
          </div>
          <div className="ledger-row">
            <dt>
              On the reverse-direction twin
              <span className="gloss">
                Pooled share of the wrong points
                {s.twinPointsApprox !== null ? `, about ${fmtCount(s.twinPointsApprox)} points` : ''}. The mean of the per-trip shares is{' '}
                {fmtFraction(s.perTripTwinShareMean)}.
              </span>
            </dt>
            <dd>
              <Value text={fmtFraction(s.pooledTwinShare)} />
            </dd>
          </div>
          <div className="ledger-row">
            <dt>Gaps repaired, left broken</dt>
            <dd>
              <Value text={fmtCount(s.gapsRepaired)} /> and <Value text={fmtCount(s.gapsUnrepairable)} />
            </dd>
          </div>
          <div className="ledger-row">
            <dt>Trips where the HMM beat the classifier</dt>
            <dd>
              <Value text={fmtCount(s.tripsHmmBeatClassifier)} /> of <Value text={fmtCount(s.nTrips)} />
            </dd>
          </div>
        </dl>
      </section>

      {s.rows.length > 0 && (
        <section aria-labelledby="s-trips">
          <h3 id="s-trips">Trip by trip</h3>
          <table className="trips">
            <caption className="sr-only">Strict accuracy, continuity and reverse-twin share for each student-test trip. Choose a trip to open it on the map.</caption>
            <thead>
              <tr>
                <th scope="col">Trip</th>
                <th scope="col" className="num">
                  Accuracy
                </th>
                <th scope="col" className="num">
                  Continuity
                </th>
                <th scope="col" className="num">
                  Twin share
                </th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {r.hasGeometry ? (
                      <button type="button" className="link" onClick={() => onOpenTrip(r.id)}>
                        {r.id}
                      </button>
                    ) : (
                      r.id
                    )}
                  </th>
                  <td className="num">
                    <Value text={fmtFraction(r.hmmAccuracy)} />
                  </td>
                  <td className="num">
                    <Value text={fmtPercentValue(r.continuityPct)} />
                  </td>
                  <td className="num">
                    <Value text={fmtFraction(r.wrongReverseTwinShare)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="aside">Twin share is the part of that trip's wrong points that sit on the opposite-direction twin of a route arc.</p>
        </section>
      )}

      {s.evaluator && s.evaluator.meanAccuracyPct !== null && (
        <section aria-labelledby="s-eval">
          <h3 id="s-eval">Evaluator dry run</h3>
          <p>
            A separate set of {fmtCount(s.evaluator.nTrips)} trips scored a mean of {fmtPercentValue(s.evaluator.meanAccuracyPct)}. Its scores and
            errors were looked at in a dry run, so it is not a blind test, and it has no map here.
          </p>
        </section>
      )}
    </div>
  );
}
