import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { OSM_COPYRIGHT_URL } from '../lib/content';
import type { TripAnalysis } from '../lib/analysis';
import { revealedLength } from '../lib/analysis';
import { trailStateAt } from '../lib/trail';
import type { ReplayEngine } from '../lib/engine';
import type { DecodedTrip } from '../lib/types';
import { drawBase, drawLive, drawMatched, NO_FX, type Frame, type Fx, type MomentDraw, type MomentRoad, type PlayView, type Scene } from './draw';
import { DEFAULT_LAYERS, PALETTES, type LayerFlags } from './palette';
import type { Theme } from '../lib/theme';
import { FilteredTileLayer } from './tiles';

// The repo's Content-Security-Policy (web/vercel.json) allows https://*.tile.openstreetmap.org, so the tile URL uses the a, b, c subdomains.
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface StageHooks {
  onTilesDown: (down: boolean) => void;
  /** a click or tap on the map: the index of the nearest fix already passed, or null when none is close enough */
  onPick?: (fix: number | null) => void;
}

/** The inspector's input: one fix and the roads near it. */
export interface MomentInput {
  fix: number;
  roads: MomentRoad[];
  pickHmm: number | null;
  pickClassifier: number | null;
  /** draw PathSnap's saved arc nearest the fix as well (used with plain nearby roads) */
  showRouteArc: boolean;
}

export interface PerfCounters {
  frames: number;
  totalMs: number;
  maxMs: number;
}

/**
 * The map and everything drawn on it. Leaflet moves the tiles; four canvases the size of the map (network, matched layer, live layer,
 * survey-sheet edge) are redrawn on every map move, and the matched and live layers also on every replay frame. Nothing here is React:
 * the replay clock calls `bind(engine)` and the stage repaints itself, so a 60 fps replay never re-renders the page.
 */
export class MapStage {
  readonly map: L.Map;
  private base: HTMLCanvasElement;
  private matched: HTMLCanvasElement;
  private live: HTMLCanvasElement;
  private trip: DecodedTrip | null = null;
  private analysis: TripAnalysis | null = null;
  private flags: LayerFlags = DEFAULT_LAYERS;
  private theme: Theme = 'light';
  private revealWhole = false;
  private split: number | null = null;
  private insets: Insets = { top: 56, right: 24, bottom: 24, left: 24 };
  private reduced = false;
  private engine: ReplayEngine | null = null;
  private unbind: (() => void) | null = null;
  private dirty = { base: true, matched: true, live: true };
  private fxBase = { maskTwin: false, emphasizeTwin: false };
  private pointFlags: Uint8Array | null = null;
  private fromFix = 0;
  private follow: { zoom: number; after: number } | null = null;
  private moment: { input: MomentInput; since: number } | null = null;
  private raf = 0;
  private destroyed = false;
  private tiles: FilteredTileLayer;
  private ro: ResizeObserver;
  readonly perf: PerfCounters = { frames: 0, totalMs: 0, maxMs: 0 };

  constructor(host: HTMLElement, private hooks: StageHooks) {
    const map = L.map(host, {
      zoomControl: false,
      zoomAnimation: false, // the canvases cannot follow an animated zoom; flyTo still animates by itself
      fadeAnimation: false,
      markerZoomAnimation: false,
      inertia: false,
      zoomSnap: 0.5,
      preferCanvas: true,
      attributionControl: true,
    }).setView([30, 10], 3);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" rel="noopener">Leaflet</a>');
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
    let loaded = 0;
    let failed = 0;
    const tiles = new FilteredTileLayer(TILE_URL, {
      maxZoom: 19,
      subdomains: 'abc',
      attribution: `&copy; <a href="${OSM_COPYRIGHT_URL}" rel="noopener">OpenStreetMap</a> contributors`,
    }).addTo(map);
    tiles.on('tileload', () => {
      loaded++;
      this.hooks.onTilesDown(false);
    });
    tiles.on('tileerror', () => {
      failed++;
      if (loaded === 0 && failed >= 3) this.hooks.onTilesDown(true);
    });
    this.tiles = tiles;
    tiles.setTheme(this.theme);
    if (!tiles.bakesFilter) map.getContainer().classList.add('tiles-css');
    this.map = map;

    const make = (cls: string) => {
      const c = L.DomUtil.create('canvas', cls, map.getContainer());
      c.setAttribute('aria-hidden', 'true');
      return c;
    };
    this.base = make('ps-canvas ps-base');
    this.matched = make('ps-canvas ps-matched');
    this.live = make('ps-canvas ps-live');

    map.on('move zoom resize', this.onMove, this);
    map.on('click', this.onClick, this);
    this.ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      this.invalidate();
    });
    this.ro.observe(host);
    this.invalidate();
  }

  // ---- inputs ----------------------------------------------------------------------------------------------------

  setTrip(trip: DecodedTrip | null, analysis: TripAnalysis | null): void {
    this.trip = trip;
    this.analysis = analysis;
    this.invalidate();
  }
  setFlags(flags: LayerFlags): void {
    this.flags = flags;
    this.invalidate();
  }
  setTheme(theme: Theme): void {
    this.theme = theme;
    this.tiles.setTheme(theme);
    this.invalidate();
  }
  setRevealWhole(whole: boolean): void {
    this.revealWhole = whole;
    this.dirty.matched = this.dirty.live = true;
    this.schedule();
  }
  /** Fraction of the map width where the before-and-after divider sits, or null for no split. */
  setSplit(frac: number | null): void {
    this.split = frac;
    this.dirty.matched = true;
    this.schedule();
  }
  setInsets(i: Insets): void {
    this.insets = i;
  }
  setReducedMotion(r: boolean): void {
    this.reduced = r;
  }

  /** Follow a replay clock: every frame it emits repaints the matched and live layers. */
  bind(engine: ReplayEngine | null): void {
    this.unbind?.();
    this.engine = engine;
    this.unbind = engine ? engine.subscribe(() => this.onClock()) : null;
    this.dirty.matched = this.dirty.live = true;
    this.schedule();
  }

  // ---- camera ----------------------------------------------------------------------------------------------------

  fit(bounds: [number, number, number, number], animate: boolean): void {
    this.follow = null;
    const [s, w, n, e] = bounds;
    const b = L.latLngBounds([s, w], [n, e]);
    const opts = {
      paddingTopLeft: L.point(this.insets.left, this.insets.top),
      paddingBottomRight: L.point(this.insets.right, this.insets.bottom),
      maxZoom: 18,
    };
    if (animate && !this.reduced) this.map.flyToBounds(b, { ...opts, duration: 1.1 });
    else this.map.fitBounds(b, { ...opts, animate: false });
  }
  zoomBy(d: number): void {
    this.map.setZoom(this.map.getZoom() + d, { animate: false });
  }
  /** Effects for the story: show the reverse-direction roads in the route colour, or pulse them. */
  setEffects(fx: { maskTwin: boolean; emphasizeTwin: boolean }): void {
    this.fxBase = fx;
    this.dirty.matched = true;
    this.schedule();
  }
  /** Saved per-fix flags for the stage on screen (0 right, 1 wrong, 2 wrong on the reverse twin), or null. Wrong fixes are ringed. */
  setPointFlags(flags: Uint8Array | null): void {
    this.pointFlags = flags;
    this.dirty.live = true;
    this.schedule();
  }
  /** Draw GPS fixes only from this index on (the story shows one stretch of the drive). 0 shows them all. */
  setFromFix(n: number): void {
    this.fromFix = Math.max(0, n);
    this.dirty.live = true;
    this.schedule();
  }
  /**
   * Keep the vehicle in view at a fixed zoom, like a dash camera. `delayMs` waits for a fly-in to finish first. Null stops following.
   */
  setFollow(zoom: number | null, delayMs = 0): void {
    this.follow = zoom === null ? null : { zoom, after: performance.now() + delayMs };
    if (zoom !== null) this.map.stop();
  }
  /** Fly to a point at a zoom, with the map's free area (not the panels) centred on it. */
  flyToPoint(lat: number, lon: number, zoom: number, animate = true): void {
    this.follow = null;
    const target = this.centreFor(L.latLng(lat, lon), zoom);
    if (animate && !this.reduced) this.map.flyTo(target, zoom, { duration: 1.3 });
    else this.map.setView(target, zoom, { animate: false });
  }
  private centreFor(ll: L.LatLng, zoom: number): L.LatLng {
    const i = this.insets;
    const dx = (i.right - i.left) / 2;
    const dy = (i.bottom - i.top) / 2;
    if (dx === 0 && dy === 0) return ll;
    const p = this.map.project(ll, zoom).add([dx, dy]);
    return this.map.unproject(p, zoom);
  }
  /** Light the roads near one fix (the inspector, and the story's "several roads are close" beat), or switch it off with null. */
  setMoment(input: MomentInput | null): void {
    this.moment = input ? { input, since: performance.now() } : null;
    this.dirty.matched = this.dirty.live = true;
    this.schedule();
  }
  /** Show the matched layer faded: the route on screen is the final one standing in for a stage whose own route is not in the data. */
  setGhost(on: boolean): void {
    this.matched.dataset.ghost = on ? 'true' : 'false';
  }
  /** Fade the matched layer out and in again, so a changed route does not just pop. */
  pulseSwap(): void {
    if (this.reduced) return;
    this.matched.classList.remove('is-swapping');
    void this.matched.offsetWidth;
    this.matched.classList.add('is-swapping');
  }
  /** Fly to one fix at street level. */
  focusFix(fix: number, zoom = 17): void {
    const g = this.trip?.gps;
    if (!g || fix < 0 || fix >= g.count) return;
    this.follow = null;
    this.flyToPoint(g.lat[fix] as number, g.lon[fix] as number, zoom);
  }
  /** Slide to a fix at the current zoom (the inspector stepping from fix to fix). */
  panToFix(fix: number): void {
    const g = this.trip?.gps;
    if (!g || fix < 0 || fix >= g.count) return;
    this.follow = null;
    const target = this.centreFor(L.latLng(g.lat[fix] as number, g.lon[fix] as number), this.map.getZoom());
    this.map.panTo(target, { animate: !this.reduced, duration: 0.35 });
  }
  get size(): { w: number; h: number } {
    const s = this.map.getSize();
    return { w: s.x, h: s.y };
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------

  private onMove = (): void => {
    this.invalidate();
  };
  private onClick = (e: L.LeafletMouseEvent): void => {
    this.hooks.onPick?.(this.fixNear(e.containerPoint.x, e.containerPoint.y, 56));
  };
  /** The nearest fix the vehicle has passed, within `maxPx` screen pixels of (x, y), or null. */
  fixNear(x: number, y: number, maxPx: number): number | null {
    const trip = this.trip;
    const f = this.frame();
    if (!trip || !f) return null;
    const g = trip.gps;
    const shown = this.engine ? Math.min(this.engine.shown, g.count) : g.count;
    let best = -1;
    let bestD = maxPx * maxPx;
    for (let i = 0; i < shown; i++) {
      const dx = (g.worldX[i] as number) * f.scale - f.offX - x;
      const dy = (g.worldY[i] as number) * f.scale - f.offY - y;
      const d = dx * dx + dy * dy;
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? best : null;
  }
  private onClock = (): void => {
    const fol = this.follow;
    const e = this.engine;
    const trip = this.trip;
    if (fol && e && trip && trip.gps.count > 0 && performance.now() >= fol.after) {
      const st = this.analysis ? trailStateAt(trip.gps, this.analysis.trail, e.t) : null;
      if (st) {
        const lon = st.wx * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * st.wy))) * 180) / Math.PI;
        this.map.setView(this.centreFor(L.latLng(lat, lon), fol.zoom), fol.zoom, { animate: false });
      }
    }
    this.dirty.matched = this.dirty.live = true;
    this.schedule();
  };
  private invalidate(): void {
    this.dirty = { base: true, matched: true, live: true };
    this.schedule();
  }
  private schedule(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.destroyed) this.paint();
    });
  }

  private frame(): Frame | null {
    const size = this.map.getSize();
    if (size.x === 0 || size.y === 0) return null;
    const min = this.map.getPixelBounds().min;
    if (!min) return null;
    const zoom = this.map.getZoom();
    return { scale: 256 * Math.pow(2, zoom), offX: min.x, offY: min.y, w: size.x, h: size.y, zoom };
  }

  private playView(f: Frame): PlayView {
    const trip = this.trip;
    const a = this.analysis;
    const e = this.engine;
    void f;
    if (!trip || !a || !e) return { shown: trip ? trip.gps.count : 0, wx: 0, wy: 0, heading: null, revealPos: a?.route?.total ?? 0, whole: true };
    const st = trailStateAt(trip.gps, a.trail, e.t);
    const done = e.t >= e.span;
    const whole = this.revealWhole || done;
    return { shown: st.shown, wx: st.wx, wy: st.wy, heading: st.heading, revealPos: revealedLength(a, st.index, st.frac, whole), whole, playing: e.moving };
  }

  private prep(c: HTMLCanvasElement, size: { x: number; y: number }, dpr: number): CanvasRenderingContext2D | null {
    const W = Math.round(size.x * dpr);
    const H = Math.round(size.y * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
      c.style.width = `${size.x}px`;
      c.style.height = `${size.y}px`;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    return ctx;
  }

  private paint(): void {
    const t0 = performance.now();
    const f = this.frame();
    if (!f) return;
    const size = this.map.getSize();
    const dpr = window.devicePixelRatio || 1;
    const palette = PALETTES[this.theme];
    const d = this.dirty;
    this.dirty = { base: false, matched: false, live: false };
    const now = performance.now();
    const m = this.moment;
    const momentDraw = m && this.trip && this.analysis ? this.momentDraw(m.input, Math.min(1, (now - m.since) / (this.reduced ? 1 : 650))) : null;
    const fx: Fx = { ...NO_FX, ...this.fxBase, moment: momentDraw, pointFlags: this.pointFlags, fromFix: this.fromFix, now };
    const scene: Scene | null = this.trip && this.analysis ? { trip: this.trip, analysis: this.analysis, flags: this.flags, palette, fx } : null;
    // Keep repainting while something breathes or is still arriving.
    const animating = !!momentDraw || this.fxBase.emphasizeTwin;
    const p = this.playView(f);

    if (d.base) {
      const ctx = this.prep(this.base, size, dpr);
      if (ctx && scene) drawBase(ctx, f, scene);
    }
    if (d.matched) {
      const ctx = this.prep(this.matched, size, dpr);
      if (ctx && scene) {
        ctx.save();
        if (this.split !== null) {
          const x = Math.round(this.split * size.x);
          ctx.beginPath();
          ctx.rect(x, 0, size.x - x, size.y);
          ctx.clip();
        }
        drawMatched(ctx, f, scene, p);
        ctx.restore();
      }
    }
    if (d.live) {
      const ctx = this.prep(this.live, size, dpr);
      if (ctx && scene) drawLive(ctx, f, scene, p, true);
    }
    if (animating) {
      this.dirty.live = true;
      if (this.fxBase.emphasizeTwin) this.dirty.matched = true;
      this.schedule();
    }

    const ms = performance.now() - t0;
    this.perf.frames++;
    this.perf.totalMs += ms;
    if (ms > this.perf.maxMs) this.perf.maxMs = ms;
    (window as unknown as { __pathsnapPerf?: PerfCounters }).__pathsnapPerf = this.perf;
  }

  private momentDraw(input: MomentInput, t: number): MomentDraw | null {
    const trip = this.trip;
    const a = this.analysis;
    if (!trip || !a) return null;
    const sn = a.snaps[input.fix];
    const chosen = input.showRouteArc && sn && trip.pred ? { arc: sn.arc, cls: (trip.pred.classes[sn.arc] as number | undefined) ?? -1 } : null;
    return { fix: input.fix, roads: input.roads, pickHmm: input.pickHmm, pickClassifier: input.pickClassifier, chosen, t };
  }

  destroy(): void {
    this.destroyed = true;
    this.unbind?.();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro.disconnect();
    this.map.off('move zoom resize', this.onMove, this);
    this.map.off('click', this.onClick, this);
    this.map.remove();
  }
}
