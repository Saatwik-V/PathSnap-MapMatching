import { isCounted, optionText } from '../lib/trips';
import type { TripIndexEntry } from '../lib/types';

interface Props {
  trips: TripIndexEntry[];
  value: string;
  onChange: (id: string) => void;
}

/** Native select (keyboard and screen-reader behaviour for free) with previous and next buttons. */
export function TripSelector({ trips, value, onChange }: Props) {
  const idx = trips.findIndex((t) => t.id === value);
  const counted = trips.filter(isCounted);
  const other = trips.filter((t) => !isCounted(t));
  const step = (d: number) => {
    const next = trips[(idx + d + trips.length) % trips.length];
    if (next) onChange(next.id);
  };
  return (
    <div className="selector">
      <label htmlFor="trip-select">Trip</label>
      <div className="selector-row">
        <button type="button" className="step" onClick={() => step(-1)} aria-label="Previous trip" disabled={trips.length < 2}>
          <span aria-hidden="true">&#8249;</span>
        </button>
        <select id="trip-select" value={value} onChange={(e) => onChange(e.target.value)}>
          {counted.length > 0 && (
            <optgroup label="Student-test trips, counted in accuracy">
              {counted.map((t) => (
                <option key={t.id} value={t.id}>
                  {optionText(t)}
                </option>
              ))}
            </optgroup>
          )}
          {other.length > 0 && (
            <optgroup label="Training example, not counted in accuracy">
              {other.map((t) => (
                <option key={t.id} value={t.id}>
                  {optionText(t)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button type="button" className="step" onClick={() => step(1)} aria-label="Next trip" disabled={trips.length < 2}>
          <span aria-hidden="true">&#8250;</span>
        </button>
      </div>
    </div>
  );
}
