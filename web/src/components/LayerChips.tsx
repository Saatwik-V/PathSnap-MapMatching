import { layerItems } from '../lib/legend';
import type { DecodedTrip } from '../lib/types';
import type { LayerFlags, LayerId } from '../map/palette';
import { Swatch } from './LayerLegend';

const SHORT: Record<LayerId, string> = {
  network: 'Roads',
  gps: 'GPS',
  snap: 'Snap lines',
  truth: 'True road',
  onRoute: 'PathSnap',
  twin: 'Wrong side',
  offRoute: 'Off route',
};

interface Props {
  trip: DecodedTrip | null;
  flags: LayerFlags;
  onToggle: (id: LayerId, on: boolean) => void;
  hint?: boolean;
}

/** Layer switches with a swatch drawn like the map line. The long explanation is the tooltip, not text on the page. */
export function LayerChips({ trip, flags, onToggle, hint }: Props) {
  const items = layerItems(trip);
  return (
    <section className="chips" data-guide="layers" data-hint={hint ? '' : undefined} aria-label="Layers">
      <ul>
        {items.map((it) => {
          const on = flags[it.id] && !it.disabled;
          return (
            <li key={it.id}>
              <button
                type="button"
                className="chip"
                aria-pressed={on}
                disabled={it.disabled}
                title={`${it.label}${it.detail ? `: ${it.detail}` : ''}`}
                onClick={() => onToggle(it.id, !flags[it.id])}
              >
                <Swatch id={it.id} />
                <span>{SHORT[it.id]}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
