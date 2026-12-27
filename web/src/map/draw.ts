import type { TripAnalysis } from '../lib/analysis';
import { revealArc } from '../lib/analysis';
import type { DecodedTrip } from '../lib/types';
import type { LayerFlags, Palette } from './palette';

/** The canvas is the size of the map container; world coordinates are normalised Web Mercator, so a point is a multiply and a subtract. */
export interface Frame {
  scale: number;
  offX: number;
  offY: number;
  w: number;
  h: number;
  zoom: number;
}

export interface Scene {
  trip: DecodedTrip;
  analysis: TripAnalysis;
  flags: LayerFlags;
  palette: Palette;
}

/** What the replay clock says right now. */
export interface PlayView {
  /** fixes passed */
  shown: number;
  /** vehicle position, normalised Web Mercator */
  wx: number;
  wy: number;
  heading: number | null;
  /** metres of the PathSnap route revealed (the whole length when the reveal is complete or switched off) */
  revealPos: number;
  whole: boolean;
}

export function laneOffset(zoom: number): number {
  return zoom >= 14 ? 3.5 : zoom >= 12 ? 2.5 : 1.5;
}

const OFF = 20;

/** Adds arcs [from, to) of the given class (or all when `classes` is null), offset to the right of travel, to the current path. `partial` shortens arc `to`. */
function strokeRange(
  ctx: CanvasRenderingContext2D,
  world: Float64Array,
  from: number,
  to: number,
  f: Frame,
  lane: number,
  classes: Int8Array | null,
  cls: number,
  partialFrac = 0,
): void {
  const { scale, offX, offY, w, h } = f;
  const last = partialFrac > 0 ? to : to - 1;
  for (let k = from; k <= last; k++) {
    if (classes && classes[k] !== cls) continue;
    const o = k * 4;
    if (o + 3 >= world.length) break;
    let x1 = (world[o] as number) * scale - offX;
    let y1 = (world[o + 1] as number) * scale - offY;
    let x2 = (world[o + 2] as number) * scale - offX;
    let y2 = (world[o + 3] as number) * scale - offY;
    if (k === to && partialFrac > 0) {
      x2 = x1 + (x2 - x1) * partialFrac;
      y2 = y1 + (y2 - y1) * partialFrac;
    }
    if ((x1 < -OFF && x2 < -OFF) || (x1 > w + OFF && x2 > w + OFF) || (y1 < -OFF && y2 < -OFF) || (y1 > h + OFF && y2 > h + OFF)) continue;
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

export function drawBase(ctx: CanvasRenderingContext2D, f: Frame, s: Scene): void {
  if (!s.flags.network) return;
  const net = s.trip.network;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = s.palette.network;
  ctx.lineWidth = 1;
  ctx.beginPath();
  strokeRange(ctx, net.world, 0, net.count, f, 0, null, -1);
  ctx.stroke();
}

/** The part of the picture that belongs to the matched side of the before-and-after split: the reference band, PathSnap's route as revealed so far, the snap lines. */
export function drawMatched(ctx: CanvasRenderingContext2D, f: Frame, s: Scene, p: PlayView): void {
  const { trip, analysis, flags, palette } = s;
  const lane = laneOffset(f.zoom);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (flags.truth) {
    ctx.strokeStyle = palette.truthBand;
    ctx.lineWidth = 6;
    ctx.beginPath();
    strokeRange(ctx, trip.truth.world, 0, trip.truth.count, f, lane, null, -1);
    ctx.stroke();
  }

  const pred = trip.pred;
  const route = analysis.route;
  if (pred && route) {
    const lim = p.whole ? { arc: pred.count, frac: 0 } : revealArc(route, p.revealPos);
    const pass = (cls: number, color: string, width: number, dash: number[] | null, casing: boolean) => {
      ctx.setLineDash([]);
      if (casing) {
        ctx.strokeStyle = palette.halo;
        ctx.lineWidth = width + 3;
        ctx.beginPath();
        strokeRange(ctx, pred.world, 0, lim.arc, f, lane, pred.classes, cls, lim.frac);
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      strokeRange(ctx, pred.world, 0, lim.arc, f, lane, pred.classes, cls, lim.frac);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    // Arcs without a usable class (-1) are drawn like on-route arcs.
    if (flags.onRoute) {
      pass(0, palette.onRoute, 2.5, null, false);
      pass(-1, palette.onRoute, 2.5, null, false);
    }
    if (flags.offRoute) pass(2, palette.offRoute, 2.75, [6, 3.5], false);
    if (flags.twin) pass(1, palette.twin, 3.5, null, true);
    if (flags.truth) chevrons(ctx, trip.truth.world, trip.truth.count, trip.truth.count, f, lane, null, -1, palette.truthChevron, null);
    if (flags.twin) chevrons(ctx, pred.world, pred.count, lim.arc, f, lane, pred.classes, 1, palette.twinChevron, palette.halo);

    if (flags.snap && flags.gps) {
      const n = Math.min(p.shown, trip.gps.count);
      const g = trip.gps;
      ctx.strokeStyle = palette.snap;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const sn = analysis.snaps[i];
        if (!sn || (!p.whole && sn.pos > p.revealPos)) continue;
        const x1 = (g.worldX[i] as number) * f.scale - f.offX;
        const y1 = (g.worldY[i] as number) * f.scale - f.offY;
        let x2 = (analysis.snapWorld[2 * i] as number) * f.scale - f.offX;
        let y2 = (analysis.snapWorld[2 * i + 1] as number) * f.scale - f.offY;
        if ((x1 < -OFF && x2 < -OFF) || (x1 > f.w + OFF && x2 > f.w + OFF) || (y1 < -OFF && y2 < -OFF) || (y1 > f.h + OFF && y2 > f.h + OFF)) continue;
        // Land on the drawn (offset) line of that arc, not on its centreline.
        const o = sn.arc * 4;
        const dx = ((pred.world[o + 2] as number) - (pred.world[o] as number)) * f.scale;
        const dy = ((pred.world[o + 3] as number) - (pred.world[o + 1] as number)) * f.scale;
        const len = Math.hypot(dx, dy);
        if (len > 0.01) {
          x2 += (-dy / len) * lane;
          y2 += (dx / len) * lane;
        }
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }
  }
}

/** GPS fixes and the vehicle: visible on both sides of the split. */
export function drawLive(ctx: CanvasRenderingContext2D, f: Frame, s: Scene, p: PlayView, showVehicle: boolean): void {
  const { trip, palette, flags } = s;
  const g = trip.gps;
  if (flags.gps) {
    const n = Math.min(p.shown, g.count);
    const r = f.zoom >= 15 ? 3.4 : f.zoom >= 13 ? 2.8 : 2.2;
    ctx.lineWidth = f.zoom >= 13 ? 1 : 0.7;
    ctx.fillStyle = palette.gpsFill;
    ctx.strokeStyle = palette.gpsStroke;
    ctx.globalAlpha = 1;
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
  }
  if (showVehicle && g.count > 0) {
    const x = p.wx * f.scale - f.offX;
    const y = p.wy * f.scale - f.offY;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(((p.heading ?? 0) * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(7.5, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7.5, 8);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = palette.vehicleStroke;
    ctx.stroke();
    ctx.fillStyle = palette.vehicle;
    ctx.fill();
    ctx.restore();
  }
}

const MAX_CHEVRON_ARCS = 4000;
const MIN_CHEVRON_PX = 22;

function chevrons(
  ctx: CanvasRenderingContext2D,
  world: Float64Array,
  count: number,
  limit: number,
  f: Frame,
  lane: number,
  classes: Int8Array | null,
  cls: number,
  color: string,
  halo: string | null,
): void {
  const { scale, offX, offY, w, h } = f;
  let drawn = 0;
  const size = 3.6;
  const path = new Path2D();
  const end = Math.min(count, limit);
  for (let k = 0; k < end && drawn < MAX_CHEVRON_ARCS; k++) {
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
    const tipX = mx + ux * size;
    const tipY = my + uy * size;
    path.moveTo(tipX - ux * size * 1.6 - uy * size, tipY - uy * size * 1.6 + ux * size);
    path.lineTo(tipX, tipY);
    path.lineTo(tipX - ux * size * 1.6 + uy * size, tipY - uy * size * 1.6 - ux * size);
    drawn++;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  if (halo) {
    ctx.strokeStyle = halo;
    ctx.lineWidth = 4.2;
    ctx.stroke(path);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = halo ? 2 : 1.5;
  ctx.stroke(path);
}

/** The smallest of 1, 2, 5 x 10^n that is at least `raw`. */
export function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}
