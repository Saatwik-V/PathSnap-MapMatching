import { useCallback, useMemo, useState } from 'react';
import { createApi, type Api } from './lib/api';
import { REPLAY_LABEL } from './lib/content';
import { useAsync } from './hooks/useAsync';
import { useHashTrip } from './hooks/useHashTrip';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useReplay } from './hooks/useReplay';
import { Footer } from './components/Footer';
import { LayerLegend } from './components/LayerLegend';
import { ReplayBar } from './components/ReplayBar';
import { SidePanel, type Tab } from './components/SidePanel';
import { ErrorNotice, LoadingSheet } from './components/Status';
import { TripSelector } from './components/TripSelector';
import { MapView } from './map/MapView';
import { DEFAULT_LAYERS, type LayerFlags, type LayerId } from './map/palette';
import { pickInitialTrip } from './lib/trips';

const NO_TIMES = new Float64Array(0);

export default function App({ api: apiProp }: { api?: Api }) {
  const api = useMemo(() => apiProp ?? createApi(), [apiProp]);
  const [hashId, setHashId] = useHashTrip();
  const [retry, setRetry] = useState(0);
  const [summaryRetry, setSummaryRetry] = useState(0);
  const [tab, setTab] = useState<Tab>('trip');
  const [summaryWanted, setSummaryWanted] = useState(false);
  const [flags, setFlags] = useState<LayerFlags>(DEFAULT_LAYERS);
  const reduced = usePrefersReducedMotion();

  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const selected = index.data ? pickInitialTrip(index.data, hashId) : null;
  const tripState = useAsync(selected, (s) => api.getTrip(selected as string, s), api.cachedTrip, retry);
  const summary = useAsync(summaryWanted ? 'summary' : null, (s) => api.getSummary(s), undefined, summaryRetry);

  const trip = tripState.data;
  const busy = tripState.status === 'loading' && trip !== null;
  const replay = useReplay(trip?.gps.time ?? NO_TIMES, trip?.gps.span ?? 0, trip?.id ?? '', reduced);

  const toggle = useCallback((id: LayerId, on: boolean) => setFlags((f) => ({ ...f, [id]: on })), []);
  const onTab = useCallback((t: Tab) => {
    setTab(t);
    if (t === 'summary') setSummaryWanted(true);
  }, []);
  const openTrip = useCallback(
    (id: string) => {
      setHashId(id);
      setTab('trip');
    },
    [setHashId],
  );

  const failed = index.status === 'error' && !index.data;
  const tripFailed = tripState.status === 'error';

  return (
    <div className="sheet">
      <a className="skip" href="#panel">
        Skip to the results
      </a>
      <header className="masthead">
        <div className="brand">
          <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" focusable="false">
            <path d="M4 24 L12 16 L18 20 L28 8" fill="none" stroke="#0072b2" strokeOpacity=".4" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4 24 L12 16 L18 20 L28 8" fill="none" stroke="#0b3a5e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            <g fill="#f0e442" stroke="#17232d">
              <circle cx="5" cy="21" r="2.3" />
              <circle cx="13" cy="19" r="2.3" />
              <circle cx="17" cy="17" r="2.3" />
              <circle cx="27" cy="11" r="2.3" />
            </g>
          </svg>
          <div>
            <h1>PathSnap</h1>
            <p>Map matching, replayed</p>
          </div>
        </div>
        {index.data && selected && <TripSelector trips={index.data.trips} value={selected} onChange={setHashId} />}
        <p className="stamp">{REPLAY_LABEL}</p>
      </header>
      <p className="reading">
        Yellow dots are raw GPS readings. The blue band is the true route. The line on it is the road sequence PathSnap matched, orange where it chose the
        opposite side of the street.
      </p>

      <main className="workspace">
        <div className="plot">
          <div className="stage">
            <MapView trip={trip} flags={flags} shown={replay.shown} busy={busy} />
            {(index.status === 'loading' || (tripState.status === 'loading' && !trip)) && !failed && <LoadingSheet label="Loading the first trip" />}
            {(failed || tripFailed) && (
              <div className={`stage-cover${trip && !failed ? ' is-banner' : ''}`}>
                <ErrorNotice
                  title={failed ? 'The trip list could not be loaded' : `Trip ${selected ?? ''} could not be loaded`}
                  detail={(failed ? index.error : tripState.error)?.message}
                  onRetry={() => setRetry((n) => n + 1)}
                />
              </div>
            )}
            <LayerLegend trip={trip} flags={flags} onToggle={toggle} />
          </div>
          {trip ? <ReplayBar gps={trip.gps} replay={replay} /> : <div className="replay replay-empty" aria-hidden="true" />}
        </div>
        <SidePanel
          tab={tab}
          onTab={onTab}
          trip={trip}
          busy={busy}
          summary={summary}
          onRetrySummary={() => setSummaryRetry((n) => n + 1)}
          onOpenTrip={openTrip}
        />
      </main>
      <Footer />
    </div>
  );
}
