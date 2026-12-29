import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../lib/api';
import { analyseTrip, type TripAnalysis } from '../lib/analysis';
import { GHOST_NOTE } from '../lib/content';
import { inspectorIndex, momentFacts, nearbyRoads, nearestInspected, roadsFromCands, roadsFromNearby, stepInspected } from '../lib/moment';
import { resolveStage, stageRows, type StageId } from '../lib/stages';
import { pickInitialTrip } from '../lib/trips';
import type { DecodedStory, DecodedTrip } from '../lib/types';
import type { Theme } from '../lib/theme';
import { useAsync } from '../hooks/useAsync';
import { useEngine } from '../hooks/useEngine';
import { useHints } from '../hooks/useHints';
import { useMedia } from '../hooks/useMedia';
import { MapStage, type Insets, type MomentInput } from '../map/MapStage';
import { DEFAULT_LAYERS, type LayerFlags, type LayerId } from '../map/palette';
import { LayerChips } from '../components/LayerChips';
import { MomentCard } from '../components/MomentCard';
import { PlayDock } from '../components/PlayDock';
import { Scoreboard } from '../components/Scoreboard';
import { StageRail } from '../components/StageRail';
import { ErrorNotice, LoadingSheet } from '../components/Status';
import { SwipeHandle } from '../components/SwipeHandle';
import { TripStrip } from '../components/TripStrip';

interface Props {
  api: Api;
  /** the trip asked for by the route, or null for the default */
  tripId: string | null;
  onTrip: (id: string) => void;
  theme: Theme;
  reducedMotion: boolean;
}

type Sheet = 'stages' | 'trips' | 'layers';
const analysisCache = new WeakMap<object, TripAnalysis>(); // a route (or the trip itself, when it has none) to its analysis

const PHONE_INSETS: Insets = { top: 190, right: 12, bottom: 215, left: 12 };

const OFF_ROUTE: Partial<LayerFlags> = { onRoute: false, twin: false, offRoute: false, snap: false };

export default function ReplayView({ api, tripId, onTrip, theme, reducedMotion }: Props) {
  const [retry, setRetry] = useState(0);
  const [flags, setFlags] = useState<LayerFlags>(DEFAULT_LAYERS);
  const [split, setSplit] = useState<number | null>(null);
  const [stageId, setStageId] = useState<StageId>('repair');
  const [momentFix, setMomentFix] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [map, setMap] = useState<MapStage | null>(null);
  const [tilesDown, setTilesDown] = useState(false);
  const [thumbVersion, setThumbVersion] = useState(0);
  const [miss, setMiss] = useState(false);
  const [follow, setFollow] = useState(false);
  // Trips and Layers are folded away until asked for, so the map stays the thing on screen.
  const [tripsOpen, setTripsOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [storyAsk, setStoryAsk] = useState<{ id: string; story: DecodedStory | null } | null>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const phone = useMedia('(max-width: 759px)');

  const { used, markUsed } = useHints();

  // ---- data ------------------------------------------------------------------------------------------------------
  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const selected = index.data ? pickInitialTrip(index.data, tripId) : null;
  const tripState = useAsync(selected, (s) => api.getTrip(selected as string, s), api.cachedTrip, retry);
  const trip = tripState.data;
  const busy = tripState.status === 'loading' && trip !== null;
  const entry = index.data?.trips.find((t) => t.id === trip?.id);

  // The optional story file of the open trip. It never blocks anything: a 404 or an old API just means no per-fix flags and no stage routes.
  const tripKey = trip?.id ?? null;
  useEffect(() => {
    if (!tripKey) return;
    const ctrl = new AbortController();
    api.getStory(tripKey, ctrl.signal).then(
      (story) => {
        if (!ctrl.signal.aborted) setStoryAsk({ id: tripKey, story });
      },
      () => undefined,
    );
    return () => ctrl.abort();
  }, [api, tripKey]);
  const story = trip && storyAsk?.id === trip.id ? storyAsk.story : null;

  // ---- the stage on screen -----------------------------------------------------------------------------------------
  const effectiveStage: StageId = stageId;
  const rows = useMemo(() => (trip ? stageRows(trip, story, entry) : []), [trip, story, entry]);
  const row = rows.find((r) => r.id === effectiveStage) ?? null;
  const view = useMemo(() => (trip ? resolveStage(trip, story, effectiveStage) : null), [trip, story, effectiveStage]);
  const viewTrip = useMemo<DecodedTrip | null>(() => (trip && view ? { ...trip, pred: view.route } : null), [trip, view]);
  const analysis = useMemo(() => {
    if (!trip || !view) return null;
    const key = view.route ?? trip;
    const hit = analysisCache.get(key);
    if (hit) return hit;
    const a = analyseTrip(trip, view.route);
    analysisCache.set(key, a);
    return a;
  }, [trip, view]);
  const engine = useEngine(trip?.gps.time ?? null, trip?.gps.span ?? 0, trip?.id ?? '', reducedMotion);

  // ---- map plumbing --------------------------------------------------------------------------------------------
  const pickRef = useRef<(fix: number | null) => void>(() => undefined);
  const mapRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const s = new MapStage(el, { onTilesDown: setTilesDown, onPick: (f) => pickRef.current(f) });
    setMap(s);
    if (import.meta.env.DEV) (window as unknown as { __pathsnapStage?: MapStage }).__pathsnapStage = s;
    return () => {
      s.destroy();
      setMap(null);
    };
  }, []);

  const insets = useCallback((): Insets => {
    if (phone) return PHONE_INSETS;
    const host = stageEl.current;
    const rect = host?.getBoundingClientRect();
    if (!host || !rect) return { top: 70, right: 300, bottom: 200, left: 300 };
    const edge = (sel: string, side: 'left' | 'right' | 'bottom'): number => {
      const el = host.querySelector<HTMLElement>(sel);
      if (!el || el.offsetParent === null) return 0;
      const r = el.getBoundingClientRect();
      return side === 'left' ? Math.max(0, r.right - rect.left) : side === 'right' ? Math.max(0, rect.right - r.left) : Math.max(0, rect.bottom - r.top);
    };
    return { top: 64, left: Math.max(24, edge('.col-left', 'left') + 16), right: Math.max(24, edge('.col-right', 'right') + 16), bottom: Math.max(48, edge('.bottom', 'bottom') + 16) };
  }, [phone]);

  // Layers: the visitor's own, except for stages that draw no route.
  const effectiveFlags = useMemo<LayerFlags>(() => (view?.noRoute ? { ...flags, ...OFF_ROUTE } : flags), [flags, view]);
  const ghost = !!view && !view.noRoute && !view.ownRoute && !!view.route;

  useEffect(() => void map?.setReducedMotion(reducedMotion), [map, reducedMotion]);
  useEffect(() => void map?.setTheme(theme), [map, theme]);
  useEffect(() => void map?.setFlags(effectiveFlags), [map, effectiveFlags]);
  useEffect(() => void map?.setGhost(ghost), [map, ghost]);
  useEffect(() => void map?.setPointFlags(view?.code ?? null), [map, view]);
  useEffect(() => {
    map?.bind(engine);
    return () => map?.bind(null);
  }, [map, engine]);

  // A new trip frames the map. A new stage only swaps the route (the camera stays where the visitor put it).
  const framed = useRef<string | null>(null);
  useEffect(() => {
    if (!map) return;
    map.setTrip(viewTrip, analysis);
    if (trip && framed.current !== trip.id) {
      const first = framed.current === null;
      framed.current = trip.id;
      map.setInsets(insets());
      map.fit(trip.focus, !first);
    }
    // `insets` is read at the moment a different trip arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, viewTrip, analysis, trip]);

  useEffect(() => {
    if (split === null) map?.setSplit(null);
  }, [map, split]);
  useEffect(() => {
    if (!map) return;
    map.setFromFix(0);
    map.setFollow(follow ? 15 : null, 1400);
  }, [map, follow, trip?.id]);
  const onLiveSplit = useCallback((f: number) => map?.setSplit(f), [map]);

  // ---- the moment inspector ------------------------------------------------------------------------------------------
  const inspected = useMemo(() => (trip ? inspectorIndex(trip, story) : { shown: [] as number[], at: new Map() }), [trip, story]);
  const buildMoment = useCallback(
    (fix: number): MomentInput | null => {
      if (!trip || !analysis) return null;
      const cands = inspected.at.get(fix);
      if (cands?.world) return { fix, roads: roadsFromCands(cands), pickHmm: cands.pickHmm, pickClassifier: cands.pickClassifier, showRouteArc: false };
      return { fix, roads: roadsFromNearby(trip, nearbyRoads(trip, analysis, fix)), pickHmm: null, pickClassifier: null, showRouteArc: true };
    },
    [trip, analysis, inspected],
  );
  useEffect(() => {
    if (!map) return;
    map.setMoment(momentFix !== null && momentFix >= 0 ? buildMoment(momentFix) : null);
  }, [map, momentFix, buildMoment]);
  const facts = useMemo(() => (trip && analysis && momentFix !== null ? momentFacts(trip, analysis, momentFix, story, view?.code ?? null) : null), [trip, analysis, momentFix, story, view]);

  // Opening the inspector flies in to the fix; closing it flies back out, but only if it was the inspector that went in.
  const zoomedIn = useRef(false);
  const closeMoment = useCallback(() => {
    setMomentFix(null);
    if (zoomedIn.current && trip) {
      zoomedIn.current = false;
      map?.fit(trip.focus, true);
    }
  }, [map, trip]);
  const openMoment = useCallback(
    (fix: number) => {
      engine.pause();
      const f = nearestInspected(inspected.shown, fix);
      setMomentFix(f);
      markUsed('map');
      setMiss(false);
      if (map && trip && !zoomedIn.current && map.map.getZoom() < 16) {
        zoomedIn.current = true;
        map.focusFix(f, 17);
      } else map?.panToFix(f);
    },
    [engine, inspected, markUsed, map, trip],
  );
  useEffect(() => {
    pickRef.current = (fix) => {
      if (fix === null) {
        setMiss(true);
        window.setTimeout(() => setMiss(false), 2600);
        return;
      }
      openMoment(fix);
    };
  });
  const stepMoment = useCallback(
    (delta: number) => {
      if (momentFix === null || !trip) return;
      const limit = Math.max(0, Math.min(trip.gps.count, engine.shown) - 1);
      const next = Math.max(0, Math.min(limit, inspected.shown.length > 0 ? stepInspected(inspected.shown, momentFix, delta) : momentFix + delta));
      setMomentFix(next);
      map?.panToFix(next);
    },
    [momentFix, trip, engine, inspected, map],
  );
  // Playing again leaves the inspector.
  useEffect(() => engine.subscribeCoarse(() => engine.getCoarse().playing && closeMoment()), [engine, closeMoment]);
  const inspectNow = useCallback(() => {
    if (!trip) return;
    if (momentFix !== null) return closeMoment();
    openMoment(Math.max(0, Math.min(trip.gps.count, engine.shown) - 1));
  }, [trip, momentFix, engine, openMoment, closeMoment]);

  // A trip chosen from its card starts driving as soon as it has loaded.
  const playOnLoad = useRef<string | null>(null);
  useEffect(() => {
    if (!trip || playOnLoad.current !== trip.id) return;
    playOnLoad.current = null;
    if (reducedMotion) return;
    engine.seek(0);
    engine.play();
  }, [trip, engine, reducedMotion]);

  // Warm the other trips in the background so every card shows its route. Skipped when the browser asks to save data.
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
          /* a card that does not load is just a frame */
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

  // ---- actions --------------------------------------------------------------------------------------------------------
  const toggleLayer = useCallback(
    (id: LayerId, on: boolean) => {
      setFlags((f) => ({ ...f, [id]: on }));
      markUsed('layers');
    },
    [markUsed],
  );
  const pickStage = useCallback(
    (id: StageId) => {
      setStageId(id);
      markUsed('stages');
      closeMoment();
      map?.pulseSwap();
      // Switching stage keeps the moment of the trip you are at, so the scoreboard shows each stage at the same point and the two can be
      // compared. Only a replay that has not started yet is started.
      if (engine.t <= 0) {
        if (reducedMotion) engine.seek(engine.span);
        else engine.play();
      }
    },
    [map, engine, reducedMotion, markUsed, closeMoment],
  );
  const pickTrip = useCallback(
    (id: string) => {
      markUsed('trips');
      setTripsOpen(false);
      zoomedIn.current = false;
      setMomentFix(null);
      if (trip && id === trip.id) {
        engine.seek(0);
        if (!reducedMotion) engine.play();
        return;
      }
      playOnLoad.current = id;
      onTrip(id);
    },
    [markUsed, onTrip, trip, engine, reducedMotion],
  );
  const setSplitOn = useCallback(
    (on: boolean) => {
      setSplit(on ? 0.5 : null);
      if (on) markUsed('split');
    },
    [markUsed],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
      if (el?.closest('.leaflet-container') && e.key.startsWith('Arrow')) return; // the focused map pans
      if (e.key === 'Escape') {
        if (momentFix !== null) return closeMoment();
        return;
      }
      if ((e.key === ' ' || e.key === 'Spacebar') && (tag === 'BUTTON' || tag === 'A' || el?.getAttribute('role') === 'slider')) return;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          engine.toggle();
          break;
        case 'ArrowRight':
          if (momentFix !== null) return void (e.preventDefault(), stepMoment(1));
          engine.step(e.shiftKey ? 10 : 1);
          break;
        case 'ArrowLeft':
          if (momentFix !== null) return void (e.preventDefault(), stepMoment(-1));
          engine.step(e.shiftKey ? -10 : -1);
          break;
        case 'Home':
          e.preventDefault();
          engine.seekFix(1);
          break;
        case 'End':
          e.preventDefault();
          engine.seek(engine.span);
          break;
        case '1':
        case '2':
        case '3':
        case '4':
          engine.setSpeed(([0.5, 1, 2, 4] as const)[Number(e.key) - 1] as 0.5 | 1 | 2 | 4);
          break;
        case 'i':
        case 'I':
          inspectNow();
          break;
        case 's':
        case 'S':
          if (trip?.pred) toggleLayer('snap', !flags.snap);
          break;
        case 'b':
        case 'B':
          if (trip?.pred) setSplitOn(split === null);
          break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, momentFix, stepMoment, inspectNow, closeMoment, trip, flags.snap, toggleLayer, setSplitOn, split]);

  // ---- render ---------------------------------------------------------------------------------------------------------
  const failed = index.status === 'error' && !index.data;
  const tripFailed = tripState.status === 'error';
  const loadingFirst = (index.status === 'loading' || (tripState.status === 'loading' && !trip)) && !failed;
  const canSplit = !!trip?.pred;
  const label = trip
    ? `Map of trip ${trip.id}: ${trip.gps.count.toLocaleString('en-US')} GPS points, ${trip.truth.count.toLocaleString('en-US')} reference arcs${trip.pred ? `, ${trip.pred.count.toLocaleString('en-US')} PathSnap arcs` : ', no PathSnap route'}. Arrow keys pan the map, plus and minus zoom.`
    : 'Trip map. Arrow keys pan the map, plus and minus zoom.';

  const rail = trip && <StageRail rows={rows} active={effectiveStage} onPick={pickStage} />;
  const chips = <LayerChips trip={trip} flags={effectiveFlags} onToggle={toggleLayer} />;
  const strip = index.data && selected && (
    <TripStrip trips={index.data.trips} value={selected} onPick={pickTrip} getTrip={api.cachedTrip} version={thumbVersion} />
  );
  const dock = trip && (
    <PlayDock
      engine={engine}
      count={trip.gps.count}
      canSplit={canSplit}
      split={split !== null}
      onSplit={setSplitOn}
      onInspect={inspectNow}
      inspecting={momentFix !== null}
      follow={follow}
      onFollow={setFollow}
    />
  );

  return (
    <div className="stage" ref={stageEl} data-phone={phone || undefined} data-busy={busy || undefined} data-view={split !== null ? 'split' : 'replay'}>
      <div className="map-area">
        <div ref={mapRef} className="map" role="region" aria-label={label} />
        {split !== null && canSplit && <SwipeHandle key="free" value={split} onLive={onLiveSplit} onCommit={(f) => setSplit(f)} />}
      </div>

      <div className="hud">
        <div className="col col-left">
          <div className="lead">
            <h1>{trip ? `Trip ${Number(trip.id)} on the map` : 'The map'}</h1>
          </div>
          {!phone && (
            <details className="fold" open={layersOpen} onToggle={(e) => setLayersOpen(e.currentTarget.open)}>
              <summary>Layers and legend</summary>
              {chips}
            </details>
          )}
          {!phone && rail}
        </div>

        <div className="col col-right">
          {trip && analysis && view && !(facts && phone) && (
            <Scoreboard trip={viewTrip as DecodedTrip} analysis={analysis} engine={engine} stage={row} stageHasRoute={view.ownRoute && !view.noRoute && effectiveFlags.twin} code={view.code} running={view.running} reducedMotion={reducedMotion} />
          )}
          {facts && !phone && <MomentCard facts={facts} onStep={stepMoment} onClose={closeMoment} />}
        </div>
        {facts && phone && (
          <div className="moment-phone">
            <MomentCard facts={facts} onStep={stepMoment} onClose={closeMoment} />
          </div>
        )}

        {(
          <div className="bottom">
            <div className="toasts">
              {!used.has('map') && trip && (
                <p className="toast toast-try" role="status">
                  <span className="try-tag">Try this</span>
                  <span>{miss ? 'No dot there. Click closer to one.' : 'Click any dot on the map.'}</span>
                </p>
              )}
              {used.has('map') && miss && (
                <p className="toast toast-try" role="status">
                  <span>No dot there. Click closer to one.</span>
                </p>
              )}
              {ghost && (
                <p className="toast toast-note" role="status">
                  {GHOST_NOTE}
                </p>
              )}
            </div>
            {!phone && strip && (
              <details className="fold fold-trips" open={tripsOpen} onToggle={(e) => setTripsOpen(e.currentTarget.open)}>
                <summary>{entry?.truth_km !== undefined ? `Change trip (now ${entry.truth_km.toFixed(1)} km)` : 'Change trip'}</summary>
                {strip}
              </details>
            )}
            {dock}
          </div>
        )}

        {phone && (
          <div className="sheet-wrap" data-open={sheet ?? undefined}>
            <div className="tabs" role="tablist" aria-label="Panels">
              {(['stages', 'trips', 'layers'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={sheet === t} onClick={() => setSheet((s) => (s === t ? null : t))}>
                  {t === 'stages' ? 'Stages' : t === 'trips' ? 'Trips' : 'Layers'}
                </button>
              ))}
            </div>
            <div className="sheet" hidden={sheet === null}>
              <div className="sheet-in" data-tab={sheet ?? ''}>
                {sheet === 'stages' && rail}
                {sheet === 'trips' && strip}
                {sheet === 'layers' && chips}
              </div>
            </div>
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
      </div>

    </div>
  );
}
