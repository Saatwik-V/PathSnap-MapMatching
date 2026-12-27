import { useRef, type KeyboardEvent } from 'react';
import type { Loadable } from '../hooks/useAsync';
import type { DecodedSummary, DecodedTrip } from '../lib/types';
import { DirectionNote, MapNotes } from './LayerLegend';
import { MetricsPanel, TripHead } from './MetricsPanel';
import { SummaryPanel } from './SummaryPanel';

export type Tab = 'trip' | 'summary';

interface Props {
  tab: Tab;
  onTab: (t: Tab) => void;
  trip: DecodedTrip | null;
  busy: boolean;
  summary: Loadable<DecodedSummary>;
  onRetrySummary: () => void;
  onOpenTrip: (id: string) => void;
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'trip', label: 'This trip' },
  { id: 'summary', label: 'All ten trips' },
];

export function SidePanel({ tab, onTab, trip, busy, summary, onRetrySummary, onOpenTrip }: Props) {
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({ trip: null, summary: null });
  const onKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let next: number;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else return;
    e.preventDefault();
    const target = TABS[next];
    if (target) {
      onTab(target.id);
      refs.current[target.id]?.focus();
    }
  };
  return (
    <aside className="side" aria-label="Results">
      <div className="side-inner" id="panel" tabIndex={-1}>
        <div className="tabs" role="tablist" aria-label="Results view" onKeyDown={onKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[t.id] = el;
              }}
              role="tab"
              type="button"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`tabpanel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="tabpanel-trip" aria-labelledby="tab-trip" hidden={tab !== 'trip'} aria-busy={busy} className={busy ? 'is-busy' : undefined}>
          {trip && (
            <>
              <TripHead trip={trip} />
              <DirectionNote trip={trip} />
              <MetricsPanel trip={trip} />
              <MapNotes trip={trip} />
            </>
          )}
        </div>
        <div role="tabpanel" id="tabpanel-summary" aria-labelledby="tab-summary" hidden={tab !== 'summary'}>
          {tab === 'summary' && <SummaryPanel summary={summary} onRetry={onRetrySummary} onOpenTrip={onOpenTrip} />}
        </div>
      </div>
    </aside>
  );
}
