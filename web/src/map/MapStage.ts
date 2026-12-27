import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { OSM_COPYRIGHT_URL } from '../lib/content';
import type { TripAnalysis } from '../lib/analysis';
import { revealedLength } from '../lib/analysis';
import { trailStateAt } from '../lib/trail';
import type { ReplayEngine } from '../lib/engine';
import type { DecodedTrip } from '../lib/types';
import { drawBase, drawLive, drawMatched, niceStep, type Frame, type PlayView, type Scene } from './draw';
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
  private neat: HTMLCanvasElement;
  private spot: HTMLDivElement;
  private trip: DecodedTrip | null = null;
  private analysis: TripAnalysis | null = null;
  private flags: LayerFlags = DEFAULT_LAYERS;
  private theme: Theme = 'light';
  private revealWhole = false;
  private split: number | null = null;
  private spotBounds: [number, number, number, number] | null = null;
  private insets: Insets = { top: 56, right: 24, bottom: 24, left: 24 };
  private reduced = false;
  private engine: ReplayEngine | null = null;
  private unbind: (() => void) | null = null;
  private dirty = { base: true, matched: true, live: true, neat: true };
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
    this.neat = make('ps-canvas ps-neatline');
    this.spot = L.DomUtil.create('div', 'ps-spot', map.getContainer());
    this.spot.setAttribute('aria-hidden', 'true');
    this.spot.hidden = true;

    map.on('move zoom resize', this.onMove, this);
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
  /** Ring the dimming spotlight around a box, or remove it with null. */
  spotlight(bounds: [number, number, number, number] | null): void {
    this.spotBounds = bounds;
    this.placeSpot();
  }
  get size(): { w: number; h: number } {
    const s = this.map.getSize();
    return { w: s.x, h: s.y };
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------

  private onMove = (): void => {
    this.invalidate();
    this.placeSpot();
  };
  private onClock = (): void => {
    this.dirty.matched = this.dirty.live = true;
    this.schedule();
  };
  private invalidate(): void {
    this.dirty = { base: true, matched: true, live: true, neat: true };
    this.schedule();
  }
  private schedule(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.destroyed) this.paint();
    });
  }

  private placeSpot(): void {
    const b = this.spotBounds;
    if (!b) {
      this.spot.hidden = true;
      return;
    }
    const a = this.map.latLngToContainerPoint([b[2], b[1]]);
    const c = this.map.latLngToContainerPoint([b[0], b[3]]);
    const pad = 18;
    const x = Math.min(a.x, c.x) - pad;
    const y = Math.min(a.y, c.y) - pad;
    Object.assign(this.spot.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${Math.abs(c.x - a.x) + 2 * pad}px`,
      height: `${Math.abs(c.y - a.y) + 2 * pad}px`,
    });
    this.spot.hidden = false;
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
    return { shown: st.shown, wx: st.wx, wy: st.wy, heading: st.heading, revealPos: revealedLength(a, st.index, st.frac, whole), whole };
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
    this.dirty = { base: false, matched: false, live: false, neat: false };
    const scene: Scene | null = this.trip && this.analysis ? { trip: this.trip, analysis: this.analysis, flags: this.flags, palette } : null;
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
    if (d.neat) this.drawNeatline(size, dpr, palette.label, palette.labelHalo);

    const ms = performance.now() - t0;
    this.perf.frames++;
    this.perf.totalMs += ms;
    if (ms > this.perf.maxMs) this.perf.maxMs = ms;
    (window as unknown as { __pathsnapPerf?: PerfCounters }).__pathsnapPerf = this.perf;
  }

  /** Survey-sheet edge: ticks at round latitude and longitude values, with the values written along the left and bottom edges. */
  private drawNeatline(size: L.Point, dpr: number, ink: string, halo: string): void {
    const ctx = this.prep(this.neat, size, dpr);
    if (!ctx) return;
    const map = this.map;
    const b = map.getBounds();
    const center = map.getCenter();
    const lonPerPx = (b.getEast() - b.getWest()) / size.x;
    const latPerPx = lonPerPx * Math.cos((center.lat * Math.PI) / 180);
    const step = niceStep(lonPerPx * 120);
    const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.font = '600 10px "Overpass Variable", system-ui, sans-serif';
    ctx.textBaseline = 'alphabetic';
    const label = (text: string, x: number, y: number, rotate: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotate);
      ctx.lineWidth = 3;
      ctx.strokeStyle = halo;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, 0, 0);
      ctx.fillStyle = ink;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    const minor = step / 5;
    for (let lon = Math.ceil(b.getWest() / minor) * minor; lon <= b.getEast(); lon += minor) {
      const x = Math.round(map.latLngToContainerPoint([center.lat, lon]).x) + 0.5;
      const major = Math.abs(lon / step - Math.round(lon / step)) < 1e-6;
      const len = major ? 9 : 4;
      ctx.beginPath();
      ctx.moveTo(x, size.y);
      ctx.lineTo(x, size.y - len);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, len);
      ctx.stroke();
      if (major && x > 40 && x < size.x - 120) label(`${Math.abs(lon).toFixed(decimals)}\u00b0${lon < 0 ? 'W' : 'E'}`, x + 3, size.y - 11, 0);
    }
    const latStep = niceStep(latPerPx * 120);
    const latDecimals = Math.max(0, Math.ceil(-Math.log10(latStep) - 1e-9));
    const latMinor = latStep / 5;
    for (let lat = Math.ceil(b.getSouth() / latMinor) * latMinor; lat <= b.getNorth(); lat += latMinor) {
      const y = Math.round(map.latLngToContainerPoint([lat, center.lng]).y) + 0.5;
      const major = Math.abs(lat / latStep - Math.round(lat / latStep)) < 1e-6;
      const len = major ? 9 : 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(len, y);
      ctx.moveTo(size.x, y);
      ctx.lineTo(size.x - len, y);
      ctx.stroke();
      if (major && y > 50 && y < size.y - 50) label(`${Math.abs(lat).toFixed(latDecimals)}\u00b0${lat < 0 ? 'S' : 'N'}`, 11, y - 3, -Math.PI / 2);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.unbind?.();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro.disconnect();
    this.map.off('move zoom resize', this.onMove, this);
    this.map.remove();
  }
}
