import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../lib/api';
import { analyseTrip, snapStats } from '../lib/analysis';
import { DATA_ATTRIBUTION_LINE, DATA_DOI_URL, DATA_LICENCE_URL, REPLAY_LABEL } from '../lib/content';
import { buildTourSteps } from '../lib/tour';
import { pickInitialTrip } from '../lib/trips';
import type { Theme } from '../lib/theme';
import { useAsync } from '../hooks/useAsync';
import { useEngine } from '../hooks/useEngine';
import { useMedia } from '../hooks/useMedia';
import { MapStage, type Insets } from '../map/MapStage';
import { DEFAULT_LAYERS, type LayerFlags, type LayerId } from '../map/palette';
import { DirectionNote, LayerLegend, MapNotes } from '../components/LayerLegend';
import { MetricsPanel, TripHead } from '../components/MetricsPanel';
import { Panel } from '../components/Panel';
import { PlaybackBar } from '../components/PlaybackBar';
import { HelpPopover } from '../components/HelpPopover';
import { ErrorNotice, LoadingSheet } from '../components/Status';
import { SwipeHandle } from '../components/SwipeHandle';
import { TourCard } from '../components/TourCard';
import { TripPicker } from '../components/TripPicker';

interface Props {
  api: Api;
  /** the trip asked for by the route, or null for the default */
  tripId: string | null;
  onTrip: (id: string) => void;
  theme: Theme;
  reducedMotion: boolean;
  /** play the default trip once when the page first opens (never with reduced motion) */
  autoplay?: boolean;
}

type DockTab = 'trips' | 'layers' | 'numbers';
const NORTH = (
  <svg className="north" viewBox="0 0 24 34" width="20" height="28" aria-hidden="true" focusable="false">
    <path d="M12 2 L19 28 L12 23 L5 28 Z" fill="currentColor" />
    <path d="M12 2 L12 23 L5 28 Z" fill="var(--panel)" stroke="currentColor" strokeWidth="1" />
    <text x="12" y="34" textAnchor="middle" fontSize="8" fontWeight="700" fill="currentColor">
      N
    </text>
  </svg>
);

let autoplayed = false; // once per page load, however often the view is opened

export function ReplayView({ api, tripId, onTrip, theme, reducedMotion, autoplay = false }: Props) {
  const [retry, setRetry] = useState(0);
  const [flags, setFlags] = useState<LayerFlags>(DEFAULT_LAYERS);
  const [revealWhole, setRevealWhole] = useState(false);
  const [split, setSplit] = useState<number | null>(null);
  const [tourAt, setTourAt] = useState<number | null>(null);
  const [dock, setDock] = useState<DockTab | null>(null);
  const [stage, setStage] = useState<MapStage | null>(null);
  const [tilesDown, setTilesDown] = useState(false);
  const [thumbVersion, setThumbVersion] = useState(0);
  const [creditOpen, setCreditOpen] = useState(false);
  const stageEl = useRef<HTMLDivElement>(null);
  const phone = useMedia('(max-width: 759px)');

  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const selected = index.data ? pickInitialTrip(index.data, tripId) : null;
  const tripState = useAsync(selected, (s) => api.getTrip(selected as string, s), api.cachedTrip, retry);
  const trip = tripState.data;
  const busy = tripState.status === 'loading' && trip !== null;
  const analysis = useMemo(() => (trip ? analyseTrip(trip) : null), [trip]);
  const engine = useEngine(trip?.gps.time ?? null, trip?.gps.span ?? 0, trip?.id ?? '', reducedMotion);

  // ---- map plumbing --------------------------------------------------------------------------------------------
  const mapRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const s = new MapStage(el, { onTilesDown: setTilesDown });
    setStage(s);
    if (import.meta.env.DEV) (window as unknown as { __pathsnapStage?: MapStage }).__pathsnapStage = s;
    return () => {
      s.destroy();
      setStage(null);
    };
  }, []);

  const steps = useMemo(() => {
    if (!trip || !analysis) return [];
    const stats = snapStats(analysis, trip.gps.count);
    return buildTourSteps(trip, analysis.twinCluster, { snapMedian: stats.median, snapMax: stats.max });
  }, [trip, analysis]);
  const step = tourAt !== null ? (steps[tourAt] ?? null) : null;
  const effectiveFlags = useMemo<LayerFlags>(() => (step ? { ...flags, network: true, gps: true, ...step.flags } : flags), [flags, step]);
  const effectiveSplit = step ? step.split : split;

  const insets = useCallback((): Insets => {
    const host = stageEl.current;
    const rect = host?.getBoundingClientRect();
    if (!host || !rect) return { top: 56, right: 24, bottom: 24, left: 24 };
    const edge = (sel: string, side: 'left' | 'right' | 'bottom'): number => {
      const el = host.querySelector<HTMLElement>(sel);
      if (!el || el.offsetParent === null) return 0;
      const r = el.getBoundingClientRect();
      return side === 'left' ? Math.max(0, r.right - rect.left) : side === 'right' ? Math.max(0, rect.right - r.left) : Math.max(0, rect.bottom - r.top);
    };
    if (phone) return { top: 56, right: 16, bottom: 24, left: 16 };
    return {
      top: 64,
      left: Math.max(24, edge('.dock-left', 'left') + 16, edge('.tour', 'left') + 16),
      right: Math.max(24, edge('.dock-right', 'right') + 16),
      bottom: Math.max(48, edge('.playbar', 'bottom') + 16),
    };
  }, [phone]);

  useEffect(() => {
    stage?.setReducedMotion(reducedMotion);
  }, [stage, reducedMotion]);
  useEffect(() => {
    stage?.setTheme(theme);
  }, [stage, theme]);
  useEffect(() => {
    stage?.setFlags(effectiveFlags);
  }, [stage, effectiveFlags]);
  useEffect(() => {
    stage?.setRevealWhole(revealWhole || step !== null);
  }, [stage, revealWhole, step]);
  useEffect(() => {
    stage?.bind(engine);
    return () => stage?.bind(null);
  }, [stage, engine]);
  useEffect(() => {
    if (!stage) return;
    stage.setTrip(trip, analysis);
    if (trip) {
      stage.setInsets(insets());
      stage.fit(trip.focus, false);
    }
    // Only a different trip re-frames the map; `insets` is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, trip, analysis]);

  // The tour moves the camera and the spotlight; leaving it puts the dimming away.
  useEffect(() => {
    if (!stage) return;
    if (!step || !trip) {
      stage.spotlight(null);
      return;
    }
    stage.setInsets(insets());
    stage.fit(step.bounds ?? trip.focus, true);
    stage.spotlight(step.spotlight ? step.bounds : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, step]);

  const onLiveSplit = useCallback((f: number) => stage?.setSplit(f), [stage]);
  useEffect(() => {
    if (effectiveSplit === null) stage?.setSplit(null);
  }, [stage, effectiveSplit]);

  // First visit: the default trip drives once on its own, unless motion is reduced. Anything the visitor does takes over.
  useEffect(() => {
    if (!autoplay || autoplayed || reducedMotion || !trip || !stage || tripId !== null) return;
    autoplayed = true;
    engine.seek(0);
    const id = window.setTimeout(() => engine.play(), 600);
    return () => window.clearTimeout(id);
  }, [autoplay, reducedMotion, trip, stage, engine, tripId]);

  // Warm the other trips in the background so every thumbnail shows its route. Skipped when the browser asks to save data.
  const tripList = index.data?.trips;
  useEffect(() => {
    if (!tripList || !trip) return;
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return;
    const ctrl = new AbortController();
    let cancelled = false;
    const run = async () => {
      for (const t of tripList) {
        if (cancelled) return;
        if (api.cachedTrip(t.id)) continue;
        try {
          await api.getTrip(t.id, ctrl.signal);
          if (!cancelled) setThumbVersion((v) => v + 1);
        } catch {
          /* a thumbnail that does not load is just a frame */
        }
        await new Promise((r) => window.setTimeout(r, 120));
      }
    };
    const start = window.setTimeout(() => void run(), 400);
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(start);
    };
  }, [api, tripList, trip]);

  // ---- actions ------------------------------------------------------------------------------------------------
  const toggleLayer = useCallback((id: LayerId, on: boolean) => setFlags((f) => ({ ...f, [id]: on })), []);
  const startTour = useCallback(() => {
    engine.seek(engine.span);
    setSplit(null);
    setTourAt(0);
  }, [engine]);
  const closeTour = useCallback(() => setTourAt(null), []);
  const goStep = useCallback(
    (i: number) => {
      const next = Math.max(0, Math.min(steps.length - 1, i));
      setTourAt(next);
      const d = steps[next]?.dock;
      if (d && phone) setDock(d);
    },
    [steps, phone],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
      if (el?.closest('.leaflet-container') && e.key.startsWith('Arrow')) return; // the focused map pans
      if (tourAt !== null) {
        if (e.key === 'Escape') return closeTour();
        if (e.key === 'ArrowRight') return void (e.preventDefault(), goStep(tourAt + 1));
        if (e.key === 'ArrowLeft') return void (e.preventDefault(), goStep(tourAt - 1));
      }
      if ((e.key === ' ' || e.key === 'Spacebar') && (tag === 'BUTTON' || tag === 'A' || el?.getAttribute('role') === 'slider')) return;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          engine.toggle();
          break;
        case 'ArrowRight':
          engine.step(e.shiftKey ? 10 : 1);
          break;
        case 'ArrowLeft':
          engine.step(e.shiftKey ? -10 : -1);
          break;
        case 'Home':
          engine.seekFix(1);
          break;
        case 'End':
          engine.seek(engine.span);
          break;
        case '1':
        case '2':
        case '3':
        case '4':
          engine.setSpeed(([0.5, 1, 2, 4] as const)[Number(e.key) - 1] as 0.5 | 1 | 2 | 4);
          break;
        case 's':
        case 'S':
          if (trip?.pred) toggleLayer('snap', !flags.snap);
          break;
        case 'b':
        case 'B':
          if (trip?.pred) setSplit((v) => (v === null ? 0.5 : null));
          break;
        case 't':
        case 'T':
          if (tourAt === null) startTour();
          else closeTour();
          break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, tourAt, goStep, trip, flags.snap, toggleLayer, startTour, closeTour]);

  const failed = index.status === 'error' && !index.data;
  const tripFailed = tripState.status === 'error';
  const loadingFirst = (index.status === 'loading' || (tripState.status === 'loading' && !trip)) && !failed;
  const tabs: { id: DockTab; label: string }[] = [
    { id: 'trips', label: 'Trips' },
    { id: 'layers', label: 'Layers' },
    { id: 'numbers', label: 'Numbers' },
  ];
  const canSplit = !!trip?.pred;

  const label = trip
    ? `Map of trip ${trip.id}: ${trip.gps.count.toLocaleString('en-US')} GPS points, ${trip.truth.count.toLocaleString('en-US')} reference arcs${trip.pred ? `, ${trip.pred.count.toLocaleString('en-US')} PathSnap arcs` : ', no PathSnap route'}. Arrow keys pan the map, plus and minus zoom.`
    : 'Trip map. Arrow keys pan the map, plus and minus zoom.';

  return (
    <div className="stage" ref={stageEl} data-phone={phone || undefined} data-busy={busy || undefined} data-tour={tourAt !== null || undefined}>
      <div className="map-area">
        <div ref={mapRef} className="map" role="region" aria-label={label} />
        {effectiveSplit !== null && canSplit && (
          <SwipeHandle
            key={step ? `tour-${step.id}` : 'free'}
            value={effectiveSplit}
            onLive={onLiveSplit}
            onCommit={(f) => (step ? undefined : setSplit(f))}
          />
        )}

        <div className="toolbar" role="toolbar" aria-label="Map tools">
          <button type="button" className="tool tool-tour" onClick={tourAt === null ? startTour : closeTour} aria-pressed={tourAt !== null} disabled={!trip}>
            {tourAt === null ? 'Guided tour' : 'Leave tour'}
          </button>
          <button
            type="button"
            className="tool"
            aria-pressed={effectiveSplit !== null}
            disabled={!canSplit || step !== null}
            title={canSplit ? undefined : 'This trip has no PathSnap route to compare'}
            onClick={() => setSplit((v) => (v === null ? 0.5 : null))}
          >
            Before and after
          </button>
          <span className="tool-group">
            <button type="button" className="tool tool-square" aria-label="Zoom in" onClick={() => stage?.zoomBy(1)}>
              +
            </button>
            <button type="button" className="tool tool-square" aria-label="Zoom out" onClick={() => stage?.zoomBy(-1)}>
              &minus;
            </button>
          </span>
          <HelpPopover />
          <div className="credit">
            <button type="button" className="tool" aria-expanded={creditOpen} onClick={() => setCreditOpen((o) => !o)}>
              Data credit
            </button>
            {creditOpen && (
              <p className="credit-pop">
                {DATA_ATTRIBUTION_LINE} <a href={DATA_DOI_URL}>Dataset record</a>, <a href={DATA_LICENCE_URL}>licence text</a>.
              </p>
            )}
          </div>
        </div>

        <p className="stamp" role="note">
          {REPLAY_LABEL}
        </p>

        {tourAt !== null && <TourCard steps={steps} index={tourAt} onIndex={goStep} onClose={closeTour} />}

        {loadingFirst && <LoadingSheet label="Loading the first trip" />}
        {(failed || tripFailed) && (
          <div className={`stage-cover${trip && !failed ? ' is-banner' : ''}`}>
            <ErrorNotice
              title={failed ? 'The trip list could not be loaded' : `Trip ${selected ?? ''} could not be loaded`}
              detail={(failed ? index.error : tripState.error)?.message}
              onRetry={() => setRetry((n) => n + 1)}
            />
          </div>
        )}
        {tilesDown && (
          <p className="map-note" role="status">
            Basemap tiles could not load. The GPS points and routes are still drawn in the right place.
          </p>
        )}
        {busy && (
          <p className="map-busy" role="status">
            Loading trip
          </p>
        )}
      </div>

      {trip && analysis ? <PlaybackBar trip={trip} analysis={analysis} engine={engine} /> : <div className="playbar playbar-empty" aria-hidden="true" />}

      <div className="docks" data-dock={dock ?? ''}>
        {phone && (
          <div className="dock-tabs" role="tablist" aria-label="Panels">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={dock === t.id}
                onClick={() => setDock((d) => (d === t.id ? null : t.id))}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <div className="dock dock-left">
          <Panel title="Trips" className="panel-trips" active={dock === 'trips'} meta={index.data ? `${index.data.trips.length}` : undefined}>
            {index.data && selected ? (
              <TripPicker trips={index.data.trips} value={selected} onChange={onTrip} getTrip={api.cachedTrip} version={thumbVersion} />
            ) : (
              <p className="panel-empty">{failed ? 'The trip list is not available.' : 'Loading trips'}</p>
            )}
          </Panel>
          <Panel title="Layers" className="panel-layers" active={dock === 'layers'} defaultOpen={!phone}>
            <LayerLegend trip={trip} flags={effectiveFlags} onToggle={toggleLayer} />
            <label className="opt">
              <input type="checkbox" checked={revealWhole} onChange={(e) => setRevealWhole(e.target.checked)} disabled={!trip?.pred} />
              <span>
                Show the whole PathSnap route
                <small>Otherwise it is drawn up to the vehicle. That is a drawing of a saved result, not live matching.</small>
              </span>
            </label>
          </Panel>
        </div>
        <div className="dock dock-right">
          <Panel title="Title block" className="panel-numbers" active={dock === 'numbers'} meta={NORTH}>
            {trip ? (
              <>
                <TripHead trip={trip} />
                <DirectionNote trip={trip} />
                <MetricsPanel trip={trip} />
                <MapNotes trip={trip} />
              </>
            ) : (
              <p className="panel-empty">Numbers appear when a trip has loaded.</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
