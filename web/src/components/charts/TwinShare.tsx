import { fmtCount, fmtFraction } from '../../lib/format';
import type { DecodedSummary } from '../../lib/types';

/** Of the wrong points, how many sit on the opposite-direction twin: pooled over the ten trips, and trip by trip. Plain bars from zero. */
export function TwinShare({ summary, onOpen }: { summary: DecodedSummary; onOpen: (id: string) => void }) {
  const rows = summary.rows.filter((r) => r.wrongReverseTwinShare !== null);
  const wrong = summary.pooledWrongPoints;
  const twin = summary.twinPointsApprox;
  return (
    <div className="twin">
      {wrong !== null && twin !== null && wrong > 0 && (
        <figure className="split-bar">
          <div className="split-bar-track" role="img" aria-label={`About ${fmtCount(twin)} of ${fmtCount(wrong)} wrong points are on the opposite-direction twin`}>
            <span className="split-twin" style={{ width: `${(twin / wrong) * 100}%` }} />
          </div>
          <figcaption>
            About <b>{fmtCount(twin)}</b> of the <b>{fmtCount(wrong)}</b> wrong points ({fmtFraction(summary.pooledTwinShare)}) are on the opposite-direction twin of a true road. The count is approximate: each trip's share is stored to four decimals.
          </figcaption>
        </figure>
      )}
      <ul className="share-list">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" className="share-row" onClick={() => onOpen(r.id)} aria-label={`Trip ${r.id}: ${fmtFraction(r.wrongReverseTwinShare)} of wrong points on the twin. Open in the replay.`}>
              <span className="share-id">{r.id}</span>
              <span className="mbar">
                <span className="mbar-fill mbar-twin" style={{ width: `${(r.wrongReverseTwinShare ?? 0) * 100}%` }} />
              </span>
              <span className="share-val">{fmtFraction(r.wrongReverseTwinShare)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="aside">
        Pooled over points the share is {fmtFraction(summary.pooledTwinShare)}. The mean of the ten trips' shares is {fmtFraction(summary.perTripTwinShareMean)}: it is a different average, and it shows how uneven the error is from trip to trip.
      </p>
    </div>
  );
}
