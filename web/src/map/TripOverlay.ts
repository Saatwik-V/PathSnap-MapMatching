import L from 'leaflet';
import type { DecodedTrip } from '../lib/types';
import { COLORS, type LayerFlags } from './palette';

const PAD = 0.25; // the drawing canvas is this much bigger than the view on every side, so dragging never shows an edge

interface Frame {
  scale: number; // world pixels at this zoom
  offX: number;
  offY: number;
  w: number;
  h: number;
  zoom: number;
}

function laneOffset(zoom: number): number {
  return zoom >= 14 ? 3.5 : zoom >= 12 ? 2.5 : 1.5;
}

/**
 * One Leaflet layer that draws everything on two canvases: a static one (network, routes) that is redrawn when the view
 * or the toggles change, and a light one (GPS points) that is redrawn on every replay step. Geometry is decoded once into
 * normalised Web Mercator, so a redraw is multiply, subtract, stroke.
 *
 * Directed arcs are drawn a few pixels to the right of their direction of travel, like the two carriageways of a street, so
 * a route on the opposite-direction twin visibly sits on the other side of the same road. That offset is a presentation
 * choice: the data holds one centreline per direction, not lanes.
 */
export class TripOverlay extends L.Layer {
  private staticCanvas: HTMLCanvasElement | null = null;
  private dynCanvas: HTMLCanvasElement | null = null;
  private neatline: HTMLCanvasElement | null = null;
  private trip: DecodedTrip | null = null;
  private flags: LayerFlags | null = null;
  private shown = 0;
  private atEnd = true;
  private staticRaf = 0;
  private dynRaf = 0;
  private neatRaf = 0;
  private frame: Frame | null = null;

  setTrip(trip: DecodedTrip | null, flags: LayerFlags): void {
    this.trip = trip;
    this.flags = flags;
    this.shown = trip ? trip.gps.count : 0;
    this.atEnd = true;
    this.scheduleStatic();
    this.scheduleDynamic();
  }

  setFlags(flags: LayerFlags): void {
    this.flags = flags;
    this.scheduleStatic();
    this.scheduleDynamic();
  }

  setReplay(shown: number, total: number): void {
    this.shown = shown;
    this.atEnd = shown >= total;
    this.scheduleDynamic();
  }

  onAdd(map: L.Map): this {
    const pane = map.getPanes().overlayPane;
    this.staticCanvas = L.DomUtil.create('canvas', 'pathsnap-canvas', pane);
    this.dynCanvas = L.DomUtil.create('canvas', 'pathsnap-canvas', pane);
    this.neatline = L.DomUtil.create('canvas', 'pathsnap-neatline', map.getContainer());
    for (const c of [this.staticCanvas, this.dynCanvas, this.neatline]) c.setAttribute('aria-hidden', 'true');
    map.on('moveend zoomend resize', this.reset, this);
    map.on('move zoom resize', this.scheduleNeatline, this);
    this.reset();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend resize', this.reset, this);
    map.off('move zoom resize', this.scheduleNeatline, this);
    cancelAnimationFrame(this.staticRaf);
    cancelAnimationFrame(this.dynRaf);
    cancelAnimationFrame(this.neatRaf);
    for (const c of [this.staticCanvas, this.dynCanvas, this.neatline]) c?.remove();
    this.staticCanvas = this.dynCanvas = this.neatline = null;
    return this;
  }

  private reset = (): void => {
    const map = this._map;
    if (!map || !this.staticCanvas || !this.dynCanvas) return;
    const size = map.getSize();
    const w = Math.ceil(size.x * (1 + 2 * PAD));
    const h = Math.ceil(size.y * (1 + 2 * PAD));
    const topLeft = map.containerPointToLayerPoint([-size.x * PAD, -size.y * PAD]).round();
    const dpr = window.devicePixelRatio || 1;
    for (const c of [this.staticCanvas, this.dynCanvas]) {
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      L.DomUtil.setPosition(c, topLeft);
    }
    const origin = map.getPixelOrigin();
    const zoom = map.getZoom();
    this.frame = { scale: map.options.crs!.scale(zoom), offX: origin.x + topLeft.x, offY: origin.y + topLeft.y, w, h, zoom };
    this.scheduleStatic();
    this.scheduleDynamic();
    this.scheduleNeatline();
  };

  private scheduleStatic = (): void => {
    if (this.staticRaf) return;
    this.staticRaf = requestAnimationFrame(() => {
      this.staticRaf = 0;
      this.drawStatic();
    });
  };

  private scheduleDynamic = (): void => {
    if (this.dynRaf) return;
    this.dynRaf = requestAnimationFrame(() => {
      this.dynRaf = 0;
      this.drawDynamic();
    });
  };

  private scheduleNeatline = (): void => {
    if (this.neatRaf) return;
    this.neatRaf = requestAnimationFrame(() => {
      this.neatRaf = 0;
      this.drawNeatline();
    });
  };

  private prepare(canvas: HTMLCanvasElement | null): CanvasRenderingContext2D | null {
    const ctx = canvas?.getContext('2d') ?? null;
    if (!canvas || !ctx || !this.frame) return null;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.frame.w, this.frame.h);
    return ctx;
  }

  private drawStatic(): void {
    const t0 = performance.now();
    const ctx = this.prepare(this.staticCanvas);
    const f = this.frame;
    const trip = this.trip;
    const flags = this.flags;
    if (!ctx || !f || !trip || !flags) return;
    const lane = laneOffset(f.zoom);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (flags.network) {
      ctx.strokeStyle = COLORS.network;
      ctx.lineWidth = 1;
      ctx.beginPath();
      strokeSegments(ctx, trip.network.world, trip.network.count, f, 0, null, -1);
      ctx.stroke();
    }

    if (flags.truth) {
      ctx.strokeStyle = COLORS.truthBand;
      ctx.lineWidth = 6;
      ctx.beginPath();
      strokeSegments(ctx, trip.truth.world, trip.truth.count, f, lane, null, -1);
      ctx.stroke();
    }

    const pred = trip.pred;
    if (pred) {
      const pass = (cls: number, color: string, width: number, dash: number[] | null, casing: boolean) => {
        ctx.setLineDash([]);
        if (casing) {
          ctx.strokeStyle = COLORS.halo;
          ctx.lineWidth = width + 3;
          ctx.beginPath();
          strokeSegments(ctx, pred.world, pred.count, f, lane, pred.classes, cls);
          ctx.stroke();
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        if (dash) ctx.setLineDash(dash);
        ctx.beginPath();
        strokeSegments(ctx, pred.world, pred.count, f, lane, pred.classes, cls);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      // Unclassified arcs (no usable arc_class in the file) are drawn like on-route arcs, in the same navy.
      if (flags.onRoute) {
        pass(0, COLORS.onRoute, 2.5, null, false);
        pass(-1, COLORS.onRoute, 2.5, null, false);
      }
      if (flags.offRoute) pass(2, COLORS.offRoute, 2.75, [6, 3.5], false);
      if (flags.twin) pass(1, COLORS.twin, 3.5, null, true);
    }

    // Direction chevrons: on the reference route and on the reverse-twin arcs, where direction is the point.
    if (flags.truth) chevrons(ctx, trip.truth.world, trip.truth.count, f, lane, null, -1, COLORS.truthChevron, false);
    if (pred && flags.twin) chevrons(ctx, pred.world, pred.count, f, lane, pred.classes, 1, COLORS.twinChevron, true);

    try {
      performance.measure('pathsnap:draw', { start: t0, end: performance.now() });
    } catch {
      /* best effort */
    }
  }

  private drawDynamic(): void {
    const ctx = this.prepare(this.dynCanvas);
    const f = this.frame;
    const trip = this.trip;
    if (!ctx || !f || !trip || !this.flags?.gps) return;
    const g = trip.gps;
    const n = Math.min(this.shown, g.count);
    // Dots shrink at low zoom, where hundreds of them share a few pixels.
    const r = f.zoom >= 15 ? 3.4 : f.zoom >= 13 ? 2.8 : 2.2;
    ctx.lineWidth = f.zoom >= 13 ? 1 : 0.7;
    ctx.fillStyle = COLORS.gpsFill;
    ctx.strokeStyle = 'rgba(23, 35, 45, 0.7)';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (g.worldX[i] as number) * f.scale - f.offX;
      const y = (g.worldY[i] as number) * f.scale - f.offY;
      if (x < -6 || y < -6 || x > f.w + 6 || y > f.h + 6) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
    if (n > 0 && !this.atEnd) {
      const x = (g.worldX[n - 1] as number) * f.scale - f.offX;
      const y = (g.worldY[n - 1] as number) * f.scale - f.offY;
      ctx.lineWidth = 4;
      ctx.strokeStyle = COLORS.halo;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = COLORS.ink;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Survey-sheet edge: ticks at round latitude and longitude values, with the values written along the left and bottom edges. */
  private drawNeatline(): void {
    const map = this._map;
    const c = this.neatline;
    if (!map || !c) return;
    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(size.x * dpr) || c.height !== Math.round(size.y * dpr)) {
      c.width = Math.round(size.x * dpr);
      c.height = Math.round(size.y * dpr);
      c.style.width = `${size.x}px`;
      c.style.height = `${size.y}px`;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    const b = map.getBounds();
    const center = map.getCenter();
    const lonPerPx = (b.getEast() - b.getWest()) / size.x;
    const latPerPx = lonPerPx * Math.cos((center.lat * Math.PI) / 180);
    const step = niceStep(lonPerPx * 120);
    const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
    ctx.strokeStyle = COLORS.ink;
    ctx.fillStyle = COLORS.ink;
    ctx.lineWidth = 1;
    ctx.font = '600 10px "Overpass Variable", system-ui, sans-serif';
    ctx.textBaseline = 'alphabetic';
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
      if (major && x > 40 && x < size.x - 260) label(ctx, `${Math.abs(lon).toFixed(decimals)}\u00b0${lon < 0 ? 'W' : 'E'}`, x + 3, size.y - 11, 0);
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
      if (major && y > 50 && y < size.y - 50) label(ctx, `${Math.abs(lat).toFixed(latDecimals)}\u00b0${lat < 0 ? 'S' : 'N'}`, 11, y - 3, -Math.PI / 2);
    }
  }
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, rotate: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotate);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(237,240,238,0.92)';
  ctx.lineJoin = 'round';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = COLORS.ink;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** The smallest of 1, 2, 5 x 10^n that is at least `raw`. */
export function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

/** Adds the visible arcs of one class (or all, when `classes` is null) to the current path, offset to the right of travel. */
function strokeSegments(
  ctx: CanvasRenderingContext2D,
  world: Float64Array,
  count: number,
  f: Frame,
  lane: number,
  classes: Int8Array | null,
  cls: number,
): void {
  const { scale, offX, offY, w, h } = f;
  for (let k = 0; k < count; k++) {
    if (classes && classes[k] !== cls) continue;
    const o = k * 4;
    let x1 = (world[o] as number) * scale - offX;
    let y1 = (world[o + 1] as number) * scale - offY;
    let x2 = (world[o + 2] as number) * scale - offX;
    let y2 = (world[o + 3] as number) * scale - offY;
    if ((x1 < -20 && x2 < -20) || (x1 > w + 20 && x2 > w + 20) || (y1 < -20 && y2 < -20) || (y1 > h + 20 && y2 > h + 20)) continue;
    if (lane > 0) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) {
        const ox = (-dy / len) * lane;
        const oy = (dx / len) * lane;
        x1 += ox;
        y1 += oy;
        x2 += ox;
        y2 += oy;
      }
    }
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
}

const MAX_CHEVRON_ARCS = 4000;
const MIN_CHEVRON_PX = 22;

function chevrons(
  ctx: CanvasRenderingContext2D,
  world: Float64Array,
  count: number,
  f: Frame,
  lane: number,
  classes: Int8Array | null,
  cls: number,
  color: string,
  halo: boolean,
): void {
  const { scale, offX, offY, w, h } = f;
  let drawn = 0;
  const size = 3.6;
  const path = new Path2D();
  for (let k = 0; k < count && drawn < MAX_CHEVRON_ARCS; k++) {
    if (classes && classes[k] !== cls) continue;
    const o = k * 4;
    const x1 = (world[o] as number) * scale - offX;
    const y1 = (world[o + 1] as number) * scale - offY;
    const x2 = (world[o + 2] as number) * scale - offX;
    const y2 = (world[o + 3] as number) * scale - offY;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < MIN_CHEVRON_PX) continue;
    const ux = dx / len;
    const uy = dy / len;
    const mx = (x1 + x2) / 2 + -uy * lane;
    const my = (y1 + y2) / 2 + ux * lane;
    if (mx < 0 || my < 0 || mx > w || my > h) continue;
    // arrowhead pointing along travel: two short strokes back from the tip
    const tipX = mx + ux * size;
    const tipY = my + uy * size;
    path.moveTo(tipX - ux * size * 1.6 - uy * size, tipY - uy * size * 1.6 + ux * size);
    path.lineTo(tipX, tipY);
    path.lineTo(tipX - ux * size * 1.6 + uy * size, tipY - uy * size * 1.6 - ux * size);
    drawn++;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (halo) {
    ctx.strokeStyle = COLORS.halo;
    ctx.lineWidth = 4.2;
    ctx.stroke(path);
  }
  ctx.strokeStyle = halo ? COLORS.twinChevron : color;
  ctx.lineWidth = halo ? 2 : 1.5;
  ctx.stroke(path);
}
