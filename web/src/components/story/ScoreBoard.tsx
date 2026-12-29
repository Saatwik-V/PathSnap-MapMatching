import { shapes, twinTotals } from 'virtual:trip-facts';
import { useState } from 'react';
import { CAVEAT_CONNECTED, CAVEAT_DEV, CAVEAT_LENIENT, DIRECTION_ERROR_SENTENCE } from '../../lib/content';
import { fmtCoord, fmtCount, fmtFraction, fmtPercentValue } from '../../lib/format';
import { formatRoute } from '../../lib/router';
import { DEFAULT_TRIP } from '../../lib/trips';
import type { DecodedSummary, TripIndexEntry } from '../../lib/types';
import { Roll } from './Roll';

const pct = (f: number | undefined): number | null => (typeof f === 'number' ? f * 100 : null);

/** The four stage figures of one trip, all from the trip index (repair never changes which road a reading is on). */
function stagesOf(t: TripIndexEntry) {
  return [
    { name: 'Nearest road', value: pct(t.story?.nearest_road_accuracy) },
    { name: 'Classifier alone', value: pct(t.story?.classifier_accuracy) },
    { name: '+ HMM', value: pct(t.hmm_accuracy) },
    { name: '+ Repair', value: pct(t.hmm_accuracy) },
  ];
}

/** One trip's figures, and every trip as a tile with its real shape. */
export function ScoreBoard({ trips, summary, calm, onWalk }: { trips: TripIndexEntry[]; summary: DecodedSummary | null; calm: boolean; onWalk?: (id: string) => void }) {
  const counted = trips.filter((t) => t.counts_towards_accuracy_claims && t.hmm_accuracy !== undefined);
  const [picked, setPicked] = useState(DEFAULT_TRIP);
  const trip = counted.find((t) => t.id === picked) ?? counted[0];
  const p = summary?.pipeline;
  const longest = Math.max(1, ...counted.map((t) => t.truth_km ?? 0));
  const clf = twinTotals.classifier;
  const hmm = twinTotals.hmm;
  if (!trip) return null;
  const km = trip.truth_km === undefined ? '' : `${trip.truth_km.toFixed(1)} km, `;

  return (
    <section className="proof" aria-labelledby="proof-h">
      <h2 id="proof-h">Every trip, every stage</h2>
      <ul className="caveats">
        <li>{CAVEAT_LENIENT}</li>
        <li>{CAVEAT_DEV}</li>
        <li>{CAVEAT_CONNECTED}</li>
      </ul>

      <div className="picked" role="group" aria-label={`Trip ${Number(trip.id)}`} aria-live="polite">
        <p className="picked-name">
          Trip {Number(trip.id)}: {km}
          {fmtCount(trip.n_points)} readings, near {fmtCoord(trip.centre)}
        </p>
        <dl className="picked-stages">
          {stagesOf(trip).map((s) => (
            <div key={s.name}>
              <dt>{s.name}</dt>
              <dd>
                <Roll value={s.value} calm={calm} />
              </dd>
            </div>
          ))}
        </dl>
        <p>
          Route continuity after repair: {fmtPercentValue(trip.hmm_continuity_pct_after_repair)}.{' '}
          <a href={formatRoute({ view: 'replay', trip: trip.id })}>Open this trip on the map</a>
        </p>
        {onWalk && trip.story?.level === 'full' && (
          <p>
            <button type="button" className="st-btn" onClick={() => onWalk(trip.id)}>
              Walk trip {Number(trip.id)} through the stages
            </button>
          </p>
        )}
      </div>

      <ul className="tiles" aria-label="The ten test trips">
        {counted.map((t) => (
          <li key={t.id} data-long={(t.truth_km ?? 0) > longest * 0.6 || undefined}>
            <button
              type="button"
              className="tile"
              aria-pressed={t.id === trip.id}
              // the name starts with the text on the tile, so voice control can use what it sees
              aria-label={`${fmtFraction(t.hmm_accuracy)} ${t.truth_km?.toFixed(1) ?? 'unknown'} km, trip ${Number(t.id)}`}
              onClick={() => setPicked(t.id)}
            >
              <svg viewBox="0 0 100 64" aria-hidden="true" focusable="false">
                <path d={shapes[t.id] ?? ''} />
              </svg>
              <span className="tile-acc">{fmtFraction(t.hmm_accuracy)}</span>
              <span className="tile-km">{t.truth_km === undefined ? '' : `${t.truth_km.toFixed(1)} km`}</span>
            </button>
          </li>
        ))}
      </ul>

      {p && (
        <p className="means">
          Mean of the ten trips: nearest road {fmtPercentValue(p.nearestAccuracyPct)}, classifier alone {fmtPercentValue(p.classifierAccuracyPct)}, with the HMM{' '}
          <strong>{fmtPercentValue(p.hmmAccuracyPct)}</strong>. Repair takes continuity from {fmtPercentValue(p.hmmContinuityBeforePct)} to {fmtPercentValue(p.repairContinuityPct)} and leaves accuracy where it is.
        </p>
      )}
      <div className="still-wrong">
        <h3>What it still gets wrong</h3>
        <p>
          {summary?.pooledTwinShare != null && (
            <>
              Of {fmtCount(summary.pooledWrongPoints)} wrong readings, {fmtFraction(summary.pooledTwinShare)} are on the right street in the opposite direction.{' '}
            </>
          )}
          {clf && hmm && (
            <>
              The HMM removes scattered wrong picks ({fmtCount(clf.wrong)} wrong down to {fmtCount(hmm.wrong)}) but puts more readings on the wrong side than the classifier did ({fmtCount(clf.twin)} up to {fmtCount(hmm.twin)}).
            </>
          )}
        </p>
        <p className="fine">{DIRECTION_ERROR_SENTENCE}</p>
      </div>
    </section>
  );
}
