import { fmtCount, fmtFraction } from '../lib/format';
import { isCounted } from '../lib/trips';
import type { DecodedTrip, TripIndexEntry } from '../lib/types';
import { Thumb } from './Thumb';

interface Props {
  trips: TripIndexEntry[];
  value: string;
  onChange: (id: string) => void;
  getTrip: (id: string) => DecodedTrip | undefined;
  /** bumped when another trip finishes loading, so the thumbnails refresh */
  version: number;
}

function Row({ t, value, onChange, getTrip }: { t: TripIndexEntry; value: string; onChange: (id: string) => void; getTrip: Props['getTrip'] }) {
  const counted = isCounted(t);
  const points = typeof t.n_points === 'number' ? `${fmtCount(t.n_points)} points` : 'length not exact';
  return (
    <li>
      <button type="button" className="trip-row" aria-current={t.id === value ? 'true' : undefined} onClick={() => onChange(t.id)}>
        <Thumb trip={getTrip(t.id)} />
        <span className="trip-row-text">
          <span className="trip-row-id">{t.id}</span>
          <span className="trip-row-sub">{points}</span>
          <span className="trip-row-sub">
            {counted ? (typeof t.hmm_accuracy === 'number' ? `${fmtFraction(t.hmm_accuracy)} strict accuracy` : 'no accuracy figure') : 'training example, not counted'}
          </span>
        </span>
      </button>
    </li>
  );
}

/** The trips as a list of buttons with a thumbnail of each route. The training example is in its own group and shows no accuracy. */
export function TripPicker({ trips, value, onChange, getTrip, version }: Props) {
  const counted = trips.filter(isCounted);
  const other = trips.filter((t) => !isCounted(t));
  return (
    <div className="picker" data-version={version}>
      {counted.length > 0 && (
        <>
          <h3 className="picker-group">Student-test trips, counted in accuracy</h3>
          <ul className="picker-list">
            {counted.map((t) => (
              <Row key={t.id} t={t} value={value} onChange={onChange} getTrip={getTrip} />
            ))}
          </ul>
        </>
      )}
      {other.length > 0 && (
        <>
          <h3 className="picker-group">Training example, not counted</h3>
          <ul className="picker-list">
            {other.map((t) => (
              <Row key={t.id} t={t} value={value} onChange={onChange} getTrip={getTrip} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
