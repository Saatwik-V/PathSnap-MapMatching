import { fmtCount } from '../lib/format';
import { layerItems } from '../lib/legend';
import { DIRECTION_ERROR_SENTENCE } from '../lib/content';
import type { DecodedTrip } from '../lib/types';
import type { LayerFlags, LayerId } from '../map/palette';

interface Props {
  trip: DecodedTrip | null;
  flags: LayerFlags;
  onToggle: (id: LayerId, on: boolean) => void;
}

export function Swatch({ id }: { id: LayerId }) {
  const common = { width: 38, height: 14, viewBox: '0 0 38 14', 'aria-hidden': true, focusable: false } as const;
  switch (id) {
    case 'network':
      return (
        <svg {...common}>
          <path d="M1 10 L14 4 L24 9 L37 3" fill="none" stroke={'var(--c-network)'} strokeWidth="1.5" />
        </svg>
      );
    case 'gps':
      return (
        <svg {...common}>
          <g fill={'var(--c-gps)'} stroke={'var(--c-gps-stroke)'} strokeWidth="1">
            <circle cx="7" cy="8" r="3" />
            <circle cx="19" cy="5" r="3" />
            <circle cx="31" cy="9" r="3" />
          </g>
        </svg>
      );
    case 'snap':
      return (
        <svg {...common}>
          <path d="M6 3 L8 11 M19 4 L18 11 M31 2 L32 11" stroke={'var(--c-onroute)'} strokeWidth="1" />
          <g fill={'var(--c-gps)'} stroke={'var(--c-gps-stroke)'} strokeWidth="1">
            <circle cx="6" cy="3" r="2.2" />
            <circle cx="19" cy="4" r="2.2" />
            <circle cx="31" cy="2.4" r="2.2" />
          </g>
          <path d="M2 11.5 H36" stroke={'var(--c-onroute)'} strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'truth':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-truth-band)'} strokeWidth="6" strokeLinecap="round" />
          <path d="M18 3.8 L22 7 L18 10.2" fill="none" stroke={'var(--c-truth-chevron)'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'onRoute':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-truth-band)'} strokeWidth="6" strokeLinecap="round" />
          <path d="M2 7 H36" stroke={'var(--c-onroute)'} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'twin':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke="var(--c-halo)" strokeWidth="6.5" strokeLinecap="round" />
          <path d="M2 7 H36" stroke={'var(--c-twin)'} strokeWidth="3.5" strokeLinecap="round" />
          <path d="M20 3.8 L16 7 L20 10.2" fill="none" stroke="var(--c-halo)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 3.8 L16 7 L20 10.2" fill="none" stroke={'var(--c-twin-chevron)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'offRoute':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-offroute)'} strokeWidth="2.75" strokeDasharray="6 3.5" strokeLinecap="round" />
        </svg>
      );
  }
}

/** The layer list: a checkbox, a swatch drawn like the map line, a label and what it holds. Used inside the Layers panel. */
export function LayerLegend({ trip, flags, onToggle }: Props) {
  const items = layerItems(trip);
  return (
    <ul className="legend-list">
      {items.map((it) => (
        <li key={it.id}>
          <label className={`legend-item${it.disabled ? ' is-disabled' : ''}`}>
            <input type="checkbox" checked={flags[it.id] && !it.disabled} disabled={it.disabled} onChange={(e) => onToggle(it.id, e.target.checked)} />
            <Swatch id={it.id} />
            <span className="legend-text">
              <span className="legend-label">{it.label}</span>
              <span className="legend-detail">{it.detail}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** The one sentence on direction errors, placed next to the status line so it is read before the numbers. */
export function DirectionNote({ trip }: { trip: DecodedTrip }) {
  if (!trip.pred) return null;
  return <p className="direction-note">{DIRECTION_ERROR_SENTENCE}</p>;
}

/** What the layers mean and what they are not. */
export function MapNotes({ trip }: { trip: DecodedTrip }) {
  const pred = trip.pred;
  return (
    <section aria-labelledby="m-read">
      <h3 id="m-read">Reading the drawing</h3>
      <ul className="notes">
        {trip.network.sampled && (
          <li>Sampled network: the grey roads are a random sample of the local road network, so gaps are expected and do not mean roads are missing.</li>
        )}
        {pred && pred.classCounts[-1] > 0 && <li>{fmtCount(pred.classCounts[-1])} PathSnap arcs carry no class in the data and are drawn as on-route.</li>}
        <li>Snap lines and the moving vehicle are computed in your browser from the saved fixes and the saved route, to show the data. The route itself was computed earlier, offline, and has no timing: revealing it beside the vehicle is a drawing choice.</li>
        <li>Routes are drawn a few pixels to the right of their direction of travel, with chevrons for direction, so the two sides of a street do not overlap.</li>
        <li>GPS points are one colour on purpose: the saved results do not say which individual points PathSnap got right.</li>
        <li>Only some GPS points were saved, and the true route and PathSnap route have no timing, so the replay cannot line a route up with a moment.</li>
      </ul>
    </section>
  );
}
