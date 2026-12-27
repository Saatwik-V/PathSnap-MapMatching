import { useEffect, useMemo, useRef } from 'react';
import { fmtCoord, fmtCount, fmtFraction } from '../lib/format';
import { tripKm } from '../lib/scoreboard';
import { thumbPath } from '../lib/thumb';
import { isCounted } from '../lib/trips';
import type { DecodedTrip, TripIndexEntry } from '../lib/types';

interface Props {
  trips: TripIndexEntry[];
  value: string;
  onPick: (id: string) => void;
  getTrip: (id: string) => DecodedTrip | undefined;
  /** bumped when another trip finishes loading, so the cards refresh */
  version: number;
  hint?: boolean;
}

const W = 96;
const H = 54;

function Card({ t, active, trip, onPick }: { t: TripIndexEntry; active: boolean; trip: DecodedTrip | undefined; onPick: (id: string) => void }) {
  const d = useMemo(() => (trip ? thumbPath(trip, W, H, 5) : ''), [trip]);
  const km = typeof t.truth_km === 'number' ? t.truth_km : trip ? tripKm(trip) : null;
  const where = t.centre ? fmtCoord(t.centre) : null;
  const counted = isCounted(t);
  const acc = counted && typeof t.hmm_accuracy === 'number' ? t.hmm_accuracy : null;
  const pts = typeof t.n_points === 'number' ? fmtCount(t.n_points) : '\u2248';
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [active]);
  const label = `Trip ${t.id}: ${km !== null ? `${km.toFixed(1)} kilometres, ` : ''}${where ? `near ${where}, ` : ''}${typeof t.n_points === 'number' ? `${pts} points, ` : ''}${acc !== null ? `${fmtFraction(acc)} accuracy` : 'training example, not counted'}`;
  return (
    <li>
      <button ref={ref} type="button" className="card" aria-current={active ? 'true' : undefined} aria-label={label} onClick={() => onPick(t.id)}>
        <svg className="card-thumb" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" focusable="false">
          {d ? (
            <>
              <path d={d} className="card-route-glow" />
              <path d={d} className="card-route" />
            </>
          ) : (
            <rect x="8" y="8" width={W - 16} height={H - 16} className="card-pending" />
          )}
        </svg>
        <span className="card-km">{km !== null ? `${km.toFixed(1)} km` : '\u2014'}</span>
        <span className="card-pts">{pts} pts</span>
        {where && <span className="card-where">{where}</span>}
        <span className={`card-acc${acc === null ? ' is-none' : ''}`} style={{ ['--acc' as string]: `${acc !== null ? acc * 100 : 0}%` }}>
          {acc !== null ? fmtFraction(acc) : 'training'}
        </span>
      </button>
    </li>
  );
}

/** Every trip as a small card: the shape of its route, its length, its points and its accuracy. Tap one to fly there. */
export function TripStrip({ trips, value, onPick, getTrip, version, hint }: Props) {
  return (
    <section className="strip" data-guide="trips" data-hint={hint ? '' : undefined} aria-label="Trips" data-version={version}>
      <ul className="strip-list">
        {trips.map((t) => (
          <Card key={t.id} t={t} active={t.id === value} trip={getTrip(t.id)} onPick={onPick} />
        ))}
      </ul>
    </section>
  );
}
