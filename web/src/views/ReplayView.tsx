import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../lib/api';
import { analyseTrip, type TripAnalysis } from '../lib/analysis';
import { GHOST_NOTE, HEADLINE, REPLAY_LABEL, STORY_BUTTON } from '../lib/content';
import { GUIDE_STEPS } from '../lib/guide';
import { inspectorIndex, momentFacts, nearbyRoads, nearestInspected, pickBusyFix, roadsFromCands, roadsFromNearby, stepInspected } from '../lib/moment';
import { beatProgress, BEATS, isLocked, LAST_BEAT, sceneFor } from '../lib/story';
import { resolveStage, stageRows, storyNumbers, type StageId } from '../lib/stages';
import { isFirstVisit, readGuide, rememberVisit, writeGuide } from '../lib/storage';
import { DEFAULT_TRIP, pickInitialTrip } from '../lib/trips';
import type { DecodedStory, DecodedTrip } from '../lib/types';
import type { Theme } from '../lib/theme';
import { useAsync } from '../hooks/useAsync';
import { useEngine } from '../hooks/useEngine';
import { useGuide } from '../hooks/useGuide';
import { useHints } from '../hooks/useHints';
import { useMedia } from '../hooks/useMedia';
import { useStory } from '../hooks/useStory';
import { MapStage, type Insets, type MomentInput } from '../map/MapStage';
import { DEFAULT_LAYERS, type LayerFlags, type LayerId } from '../map/palette';
import { Guide } from '../components/Guide';
import { LayerChips } from '../components/LayerChips';
import { MomentCard } from '../components/MomentCard';
import { PlayDock } from '../components/PlayDock';
import { Scoreboard } from '../components/Scoreboard';
import { StageRail } from '../components/StageRail';
import { ErrorNotice, LoadingSheet } from '../components/Status';
import { StoryBar } from '../components/StoryBar';
import { StoryNumbers } from '../components/StoryNumbers';
import { SwipeHandle } from '../components/SwipeHandle';
import { TripStrip } from '../components/TripStrip';

interface Props {
  api: Api;
  /** the trip asked for by the route, or null for the default */
  tripId: string | null;
  onTrip: (id: string) => void;
  theme: Theme;
  reducedMotion: boolean;
  /** first visit: start the story; later visits: play the default trip once. Off in tests unless asked for. */
  autoplay?: boolean;
  /** the header's Guide button was pressed */
  guideRequest?: boolean;
  onGuideHandled?: () => void;
}

type Sheet = 'stages' | 'trips' | 'layers';
let autoplayed = false; // once per page load, however often the view is opened
const analysisCache = new WeakMap<object, TripAnalysis>(); // a route (or the trip itself, when it has none) to its analysis

const STORY_INSETS: Insets = { top: 96, right: 300, bottom: 190, left: 40 };
const PHONE_INSETS: Insets = { top: 190, right: 12, bottom: 215, left: 12 };

const OFF_ROUTE: Partial<LayerFlags> = { onRoute: false, twin: false, offRoute: false, snap: false };

export function ReplayView({ api, tripId, onTrip, theme, reducedMotion, autoplay = false, guideRequest = false, onGuideHandled }: Props) {
  const [retry, setRetry] = useState(0);
  const [flags, setFlags] = useState<LayerFlags>(DEFAULT_LAYERS);
  const [split, setSplit] = useState<number | null>(null);
  const [stageId, setStageId] = useState<StageId>('repair');
  const [momentFix, setMomentFix] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [map, setMap] = useState<MapStage | null>(null);
  const [tilesDown, setTilesDown] = useState(false);
  const [thumbVersion, setThumbVersion] = useState(0);
  const [offer, setOffer] = useState(false);
  const [miss, setMiss] = useState(false);
  const [follow, setFollow] = useState(false);
  const [storyAsk, setStoryAsk] = useState<{ id: string; story: DecodedStory | null } | null>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const phone = useMedia('(max-width: 759px)');

  const { runner, state: storyState } = useStory(reducedMotion);
  const guide = useGuide();
  const { used, markUsed } = useHints();
  const locked = isLocked(storyState);
  const splitNow = locked ? null : split;
  const beat = storyState.beat;
  const beatId = BEATS[beat]?.id;

  // ---- data ------------------------------------------------------------------------------------------------------
  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const selected = index.data ? pickInitialTrip(index.data, tripId) : null;
  const tripState = useAsync(selected, (s) => api.getTrip(selected as string, s), api.cachedTrip, retry);
  const trip = tripState.data;
  const busy = tripState.status === 'loading' && trip !== null;
  const entry = index.data?.trips.find((t) => t.id === trip?.id);
  const summary = useAsync('summary', (s) => api.getSummary(s), undefined, retry);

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
  const effectiveStage: StageId = locked ? 'repair' : stageId;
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
    if (locked) return STORY_INSETS;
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
  }, [phone, locked]);

  // Layers: the visitor's own, except while the story holds the controls (it chooses what each beat shows) and for stages that draw no route.
  const sceneNow = useMemo(() => sceneFor(beat, 0), [beat]);
  const effectiveFlags = useMemo<LayerFlags>(() => {
    if (locked) {
      const l = sceneNow.layers;
      return { network: l.network, gps: l.gps, truth: l.truth, onRoute: l.route, offRoute: l.route, twin: l.twin, snap: l.snap };
    }
    return view?.noRoute ? { ...flags, ...OFF_ROUTE } : flags;
  }, [locked, sceneNow, flags, view]);
  const ghost = !!view && !view.noRoute && !view.ownRoute && !!view.route && !locked;

  useEffect(() => void map?.setReducedMotion(reducedMotion), [map, reducedMotion]);
  useEffect(() => void map?.setTheme(theme), [map, theme]);
  useEffect(() => void map?.setFlags(effectiveFlags), [map, effectiveFlags]);
  useEffect(() => void map?.setGhost(ghost), [map, ghost]);
  useEffect(() => void map?.setPointFlags(view?.code ?? null), [map, view]);
  useEffect(() => {
    map?.bind(engine);
    return () => map?.bind(null);
  }, [map, engine]);
  useEffect(() => {
    map?.setEffects({ maskTwin: locked && sceneNow.maskTwin, emphasizeTwin: locked && sceneNow.focus === 'twin' });
  }, [map, locked, sceneNow]);

  // A new trip frames the map. A new stage only swaps the route (the camera stays where the visitor put it).
  const framed = useRef<string | null>(null);
  useEffect(() => {
    if (!map) return;
    map.setTrip(viewTrip, analysis);
    if (trip && framed.current !== trip.id) {
      const first = framed.current === null;
      framed.current = trip.id;
      map.setInsets(insets());
      map.fit(trip.focus, !first && !locked);
    }
    // `insets` is read at the moment a different trip arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, viewTrip, analysis, trip]);

  useEffect(() => {
    if (splitNow === null) map?.setSplit(null);
  }, [map, splitNow]);
  useEffect(() => {
    if (!map || locked) return;
    map.setFromFix(0);
    map.setFollow(follow ? 15 : null, 1400);
  }, [map, locked, follow, trip?.id]);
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
  const storyFix = useMemo(() => {
    if (!trip || !analysis) return -1;
    // Prefer a fix the story file inspected (real candidates), in the middle of the drive; else the busiest crossing of the sampled map.
    const mid = inspected.shown.filter((i) => i > trip.gps.count * 0.25 && i < trip.gps.count * 0.7 && inspected.at.get(i)?.world);
    if (mid.length > 0) {
      let best = mid[0] as number;
      let bestN = -1;
      for (const i of mid) {
        const c = inspected.at.get(i);
        const n = c ? c.dist.filter((d: number) => d < 60).length : 0;
        if (n > bestN) [best, bestN] = [i, n];
      }
      return best;
    }
    return pickBusyFix(trip, analysis);
  }, [trip, analysis, inspected]);
  // Beat one shows a stretch of the drive close up (about 650 m ending at the busy fix), so the scatter of the readings can be seen.
  const stretch = useMemo(() => {
    if (!trip || !analysis || storyFix < 0) return { from: 0, to: 0 };
    const cum = analysis.trail.cum;
    let from = storyFix;
    while (from > 0 && (cum[storyFix] as number) - (cum[from] as number) < 650) from--;
    return { from, to: storyFix };
  }, [trip, analysis, storyFix]);
  const shownMoment = locked ? (beatId === 'roads' ? storyFix : null) : momentFix;
  useEffect(() => {
    if (!map) return;
    map.setMoment(shownMoment !== null && shownMoment >= 0 ? buildMoment(shownMoment) : null);
  }, [map, shownMoment, buildMoment]);
  const facts = useMemo(() => (trip && analysis && momentFix !== null && !locked ? momentFacts(trip, analysis, momentFix, story, view?.code ?? null) : null), [trip, analysis, momentFix, locked, story, view]);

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
      if (locked || guide.state.open) return;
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

  // ---- the story -----------------------------------------------------------------------------------------------------
  const numbers = useMemo(() => storyNumbers(summary.data), [summary.data]);
  const cluster = analysis?.twinCluster ?? null;
  const spanOf = engine.span;

  useEffect(() => {
    if (!locked || !map || !trip) return;
    // Every frame of a running beat: put the replay clock where the beat says.
    return runner.subscribe(() => {
      const st = runner.current;
      if (!st.active) return;
      const id = BEATS[st.beat]?.id;
      const p = beatProgress(st);
      if (id === 'dots') {
        // The first part of the beat is the camera flying in; then the car drives the stretch.
        const q = Math.max(0, Math.min(1, (p - 0.16) / 0.84));
        const t0 = engine.times[stretch.from] ?? 0;
        const t1 = engine.times[stretch.to] ?? spanOf;
        engine.scrub(t0 + (t1 - t0) * sceneFor(st.beat, q).clock!);
        return;
      }
      const scene = sceneFor(st.beat, p);
      if (scene.clock !== null && id !== 'roads') engine.scrub(scene.clock * spanOf);
    });
  }, [runner, locked, map, trip, engine, spanOf, stretch]);

  useEffect(() => {
    // Each beat's camera and clock, applied once when the beat starts.
    if (!storyState.active || !map || !trip) return;
    const id = BEATS[beat]?.id;
    const settled = reducedMotion ? 1 : 0;
    const scene = sceneFor(beat, settled);
    map.setInsets(phone ? PHONE_INSETS : beat === LAST_BEAT ? insets() : STORY_INSETS);
    engine.pause();
    map.setFollow(null);
    map.setFromFix(0);
    if (id === 'dots' && trip.gps.count > 0) {
      map.setFromFix(stretch.from);
      engine.seek(reducedMotion ? (engine.times[stretch.to] ?? spanOf) : (engine.times[stretch.from] ?? 0));
      map.flyToPoint(trip.gps.lat[stretch.from] as number, trip.gps.lon[stretch.from] as number, 16);
      if (!reducedMotion) map.setFollow(16, 1500);
    } else if (id === 'roads') {
      engine.seekFix(storyFix + 1);
      map.focusFix(storyFix, 17);
    } else if (id === 'twin') {
      engine.seek(spanOf);
      map.fit(cluster?.bounds ?? trip.focus, true);
    } else if (id === 'drive') {
      map.fit(trip.focus, true);
      engine.seek(0);
      if (!reducedMotion) engine.play();
      else engine.seek(spanOf);
    } else {
      map.fit(trip.focus, id !== 'dots');
      engine.seek(scene.clock !== null ? scene.clock * spanOf : 0);
    }
    // The beat is what matters here; the other values are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyState.active, beat, map, trip?.id, stretch]);

  const startStory = useCallback(() => {
    if (!trip) return;
    setStageId('repair');
    setOffer(false);
    rememberVisit();
    if (index.data && trip.id !== DEFAULT_TRIP && index.data.trips.some((t) => t.id === DEFAULT_TRIP)) onTrip(DEFAULT_TRIP);
    runner.dispatch({ type: 'start' });
  }, [trip, index.data, onTrip, runner]);

  // The story ends (finished or skipped): remember it, put the controls back, and offer the tour once.
  const wasActive = useRef(false);
  const endStory = useRef<(fromLast: boolean) => void>(() => undefined);
  useEffect(() => {
    endStory.current = (fromLast) => {
      rememberVisit({ storyDone: true });
      if (!readGuide().done) setOffer(true);
      if (trip && !reducedMotion && !fromLast) {
        map?.setInsets(insets());
        map?.fit(trip.focus, true);
        engine.seek(0);
        engine.play();
      }
    };
  });
  useEffect(
    () =>
      runner.subscribeCoarse(() => {
        const st = runner.getCoarse();
        if (st.active) wasActive.current = true;
        else if (wasActive.current) {
          wasActive.current = false;
          endStory.current(st.beat === LAST_BEAT);
        }
      }),
    [runner],
  );

  // First visit: the story starts by itself. Later visits: the default trip drives once. Never when a particular trip was asked for.
  const firstVisit = useRef<boolean | null>(null);
  useEffect(() => {
    if (!autoplay || autoplayed || !trip || !map || tripId !== null || !index.data) return;
    autoplayed = true;
    firstVisit.current = isFirstVisit();
    if (firstVisit.current) {
      startStory();
      return;
    }
    if (reducedMotion) return;
    engine.seek(0);
    const id = window.setTimeout(() => engine.play(), 600);
    return () => window.clearTimeout(id);
  }, [autoplay, trip, map, tripId, index.data, reducedMotion, engine, startStory]);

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

  // ---- guide ----------------------------------------------------------------------------------------------------------
  useEffect(() => {
    if (!guideRequest || !trip) return;
    if (storyState.active) runner.dispatch({ type: 'skip' });
    guide.open(guide.resumeAt());
    onGuideHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideRequest, trip]);
  const onGuideStep = useCallback(
    (id: (typeof GUIDE_STEPS)[number]['id']) => {
      const s = GUIDE_STEPS.find((x) => x.id === id);
      if (phone) setSheet(s?.sheet ?? null);
    },
    [phone],
  );
  const closeGuide = guide.skip;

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
        if (reducedMotion) engine.seek(spanOf);
        else engine.play();
      }
    },
    [map, engine, reducedMotion, markUsed, spanOf, closeMoment],
  );
  const pickTrip = useCallback(
    (id: string) => {
      markUsed('trips');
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
      if (guide.state.open) return; // the guide handles its own keys
      if (locked) {
        if (e.key === 'Escape') return void runner.dispatch({ type: 'skip' });
        if (e.key === 'ArrowRight') return void (e.preventDefault(), runner.dispatch({ type: 'next' }));
        if (e.key === 'ArrowLeft') return void (e.preventDefault(), runner.dispatch({ type: 'back' }));
        if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A') return void (e.preventDefault(), runner.dispatch({ type: 'toggle' }));
        return;
      }
      if (e.key === 'Escape') {
        if (momentFix !== null) return closeMoment();
        if (storyState.active) return void runner.dispatch({ type: 'skip' });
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
        case 'g':
        case 'G':
          guide.open(guide.resumeAt());
          break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, locked, runner, storyState.active, guide, momentFix, stepMoment, inspectNow, closeMoment, trip, flags.snap, toggleLayer, setSplitOn, split]);

  // ---- render ---------------------------------------------------------------------------------------------------------
  const failed = index.status === 'error' && !index.data;
  const tripFailed = tripState.status === 'error';
  const loadingFirst = (index.status === 'loading' || (tripState.status === 'loading' && !trip)) && !failed;
  const canSplit = !!trip?.pred;
  const hintsOn = !locked && !guide.state.open;
  const label = trip
    ? `Map of trip ${trip.id}: ${trip.gps.count.toLocaleString('en-US')} GPS points, ${trip.truth.count.toLocaleString('en-US')} reference arcs${trip.pred ? `, ${trip.pred.count.toLocaleString('en-US')} PathSnap arcs` : ', no PathSnap route'}. Arrow keys pan the map, plus and minus zoom.`
    : 'Trip map. Arrow keys pan the map, plus and minus zoom.';

  const rail = trip && <StageRail rows={rows} active={effectiveStage} onPick={pickStage} hint={hintsOn && !used.has('stages')} />;
  const chips = <LayerChips trip={trip} flags={effectiveFlags} onToggle={toggleLayer} />;
  const strip = index.data && selected && (
    <TripStrip trips={index.data.trips} value={selected} onPick={pickTrip} getTrip={api.cachedTrip} version={thumbVersion} hint={hintsOn && !used.has('trips')} />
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
      hints={{ split: false, map: hintsOn && !used.has('map') }}
    />
  );

  return (
    <div className="stage" ref={stageEl} data-phone={phone || undefined} data-busy={busy || undefined} data-story={locked || undefined} data-view={splitNow !== null ? 'split' : 'replay'}>
      <div className="map-area" data-guide="map">
        <div ref={mapRef} className="map" role="region" aria-label={label} />
        {splitNow !== null && canSplit && <SwipeHandle key="free" value={splitNow} onLive={onLiveSplit} onCommit={(f) => setSplit(f)} />}
      </div>

      <div className="hud">
        <div className="col col-left">
          {!storyState.active && (
            <div className="lead">
              <h1>{HEADLINE}</h1>
              {(
                <button type="button" className="story-start" onClick={startStory} disabled={!trip}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                    <path d="M4 2l10 6-10 6z" fill="currentColor" />
                  </svg>
                  {STORY_BUTTON}
                </button>
              )}
              <p className="stamp-inline">{REPLAY_LABEL}</p>
            </div>
          )}
          {locked && beatId === 'numbers' && <StoryNumbers numbers={numbers} step={sceneNow.stageStep ?? 0} p={beatProgress(storyState)} reduced={reducedMotion} />}
          {!locked && !phone && rail}
          {!locked && !phone && chips}
        </div>

        <div className="col col-right">
          {trip && analysis && view && !(facts && phone) && !(phone && locked && beatId === 'numbers') && (
            <Scoreboard trip={viewTrip as DecodedTrip} analysis={analysis} engine={engine} stage={row} quiet={locked && (beatId === 'dots' || beatId === 'roads')} baseFix={locked && beatId === 'dots' ? stretch.from : 0} baseMetres={locked && beatId === 'dots' ? (analysis.trail.cum[stretch.from] ?? 0) : 0} stageHasRoute={view.ownRoute && !view.noRoute && effectiveFlags.twin} code={view.code} running={view.running} reducedMotion={reducedMotion} />
          )}
          {facts && !phone && <MomentCard facts={facts} onStep={stepMoment} onClose={closeMoment} />}
        </div>
        {facts && phone && (
          <div className="moment-phone">
            <MomentCard facts={facts} onStep={stepMoment} onClose={closeMoment} />
          </div>
        )}

        {storyState.active && (
          <StoryBar
            state={storyState}
            reduced={reducedMotion}
            onBack={() => runner.dispatch({ type: 'back' })}
            onNext={() => runner.dispatch({ type: 'next' })}
            onToggle={() => runner.dispatch({ type: 'toggle' })}
            onSkip={() => runner.dispatch({ type: 'skip' })}
            onGoto={(b) => runner.dispatch({ type: 'goto', beat: b })}
            onGuide={() => {
              runner.dispatch({ type: 'skip' });
              guide.open(0);
            }}
          />
        )}

        {!locked && (
          <div className="bottom">
            <div className="toasts">
              {offer && !guide.state.open && (
                <p className="toast" role="status">
                  <span>New here? Take the {GUIDE_STEPS.length}-step tour.</span>
                  <button type="button" onClick={() => (setOffer(false), guide.open(0))}>
                    Show me
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      setOffer(false);
                      writeGuide({ done: true, at: 0 });
                    }}
                  >
                    Not now
                  </button>
                </p>
              )}
              {!offer && hintsOn && !used.has('map') && trip && (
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
            {!phone && strip}
            {dock}
          </div>
        )}

        {!locked && phone && (
          <div className="sheet-wrap" data-open={sheet ?? undefined}>
            <div className="tabs" role="tablist" aria-label="Panels">
              {(['stages', 'trips', 'layers'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={sheet === t} onClick={() => setSheet((s) => (s === t ? null : t))}>
                  {t === 'stages' ? 'Stages' : t === 'trips' ? 'Trips' : 'Layers'}
                </button>
              ))}
            </div>
            <div className="sheet" hidden={sheet === null && !guide.state.open}>
              <div className="sheet-in" data-tab={sheet ?? ''}>
                {sheet === 'stages' && rail}
                {sheet === 'trips' && strip}
                {sheet === 'layers' && chips}
              </div>
            </div>
          </div>
        )}

        <p className="stamp" role="note">
          {REPLAY_LABEL}
        </p>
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

      <Guide state={guide.state} onNext={guide.next} onBack={guide.back} onSkip={closeGuide} onPause={guide.pause} onStep={onGuideStep} />
    </div>
  );
}
