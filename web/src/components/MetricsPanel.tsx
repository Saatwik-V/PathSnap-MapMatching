import { fmtCount, ordinalEvery } from '../lib/format';
import { buildMetricsView, type MetricRow } from '../lib/metrics';
import type { DecodedTrip } from '../lib/types';
import { CAVEAT_CONNECTED, CAVEAT_LENIENT } from '../lib/content';
import { Value } from './Value';

function Ledger({ rows, extra }: { rows: MetricRow[]; extra?: Partial<Record<MetricRow['key'], string>> }) {
  return (
    <dl className="ledger">
      {rows.map((r) => (
        <div className="ledger-row" key={r.key}>
          <dt>
            {r.label}
            {r.gloss && <span className="gloss">{r.gloss}</span>}
            {extra?.[r.key] && <span className="gloss">{extra[r.key]}</span>}
          </dt>
          <dd>
            <Value text={r.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function TripHead({ trip }: { trip: DecodedTrip }) {
  const g = trip.gps;
  const total =
    g.nTotal !== null
      ? `${fmtCount(g.nTotal)} GPS points`
      : g.nTotalRange
        ? `${fmtCount(g.nTotalRange[0])} or ${fmtCount(g.nTotalRange[1])} GPS points (exact length unknown)`
        : 'GPS points';
  const sampling = g.count === g.nTotal || g.step === 1 ? `all ${fmtCount(g.count)} shown` : `${fmtCount(g.count)} shown, ${ordinalEvery(g.step)}`;
  const counted = trip.countsTowardsAccuracy;
  return (
    <header className="trip-head">
      <h2 id="trip-h">Trip {trip.id}</h2>
      <p className={`status ${counted ? 'status-counted' : 'status-training'}`}>
        {counted ? 'Student-test trip, counted in accuracy' : 'Training example, not counted in accuracy'}
      </p>
      <p className="facts">
        {total}; {sampling}. {fmtCount(trip.truth.count)} true-route arcs
        {trip.pred ? `, ${fmtCount(trip.pred.count)} PathSnap arcs` : ''}.
      </p>
    </header>
  );
}

export function MetricsPanel({ trip }: { trip: DecodedTrip }) {
  const view = buildMetricsView(trip.metrics);

  if (!trip.countsTowardsAccuracy || !trip.pred) {
    return (
      <div className="training-note">
        <p>
          <strong>Training example.</strong> The classifier was trained on this trip, so it says nothing about accuracy. There is no PathSnap route and
          no accuracy figure for it: you are looking at the GPS points, the true route and the road network only.
        </p>
      </div>
    );
  }

  if (!view.hasAny) {
    return (
      <p className="empty">
        The saved results hold no accuracy figures for this trip, so none are shown. The route and GPS points on the map are still the saved output.
      </p>
    );
  }

  const extra = view.twinSentence ? { wrong_reverse_twin_share: view.twinSentence } : undefined;
  return (
    <div className="metrics">
      <section aria-labelledby="m-acc">
        <h3 id="m-acc">Accuracy</h3>
        <Ledger rows={view.headline} />
        <p className="aside">{CAVEAT_LENIENT}</p>
      </section>

      <section aria-labelledby="m-stage">
        <h3 id="m-stage">Pipeline stages</h3>
        <table className="stages">
          <caption className="sr-only">Accuracy and continuity after each pipeline stage for this trip</caption>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col" className="num">
                Accuracy
              </th>
              <th scope="col" className="num">
                Continuity
              </th>
            </tr>
          </thead>
          <tbody>
            {view.stages.map((s) => (
              <tr key={s.id}>
                <th scope="row">{s.label}</th>
                <td className="num">
                  <Value text={s.accuracy} />
                </td>
                <td className="num">
                  <Value text={s.continuity} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="aside">
          Repair joins broken stretches but never changes which road a point is matched to, so accuracy stays the same. {CAVEAT_CONNECTED}
        </p>
      </section>

      <section aria-labelledby="m-rep">
        <h3 id="m-rep">Connectivity repair</h3>
        <Ledger rows={view.repair} />
      </section>

      <section aria-labelledby="m-err">
        <h3 id="m-err">Where it went wrong</h3>
        <Ledger rows={view.errors} extra={extra} />
      </section>
    </div>
  );
}
