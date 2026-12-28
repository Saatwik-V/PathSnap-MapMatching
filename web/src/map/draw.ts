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

/** One road lit by the inspector, in normalised Web Mercator. */
export interface MomentRoad {
  w: [number, number, number, number];
  /** metres from the fix, for the label */
  dist: number;
}

/** The inspector overlay: one fix and the roads close to it, ready to draw. */
export interface MomentDraw {
  /** index of the fix */
  fix: number;
  roads: MomentRoad[];
  /** rank (index into roads) the HMM chose, and the classifier's own favourite, when the data says */
  pickHmm: number | null;
  pickClassifier: number | null;
  /** the arc of PathSnap's saved route nearest to the fix, drawn heavier when the roads are plain nearby roads; null otherwise */
  chosen: { arc: number; cls: number } | null;
  /** 0..1 entrance animation */
  t: number;
}

/** Effects layered on the map by the story and the inspector. */
export interface Fx {
  /** draw reverse-direction arcs in the route colour, so a later beat can reveal them */
  maskTwin: boolean;
  /** pulse the reverse-direction arcs */
  emphasizeTwin: boolean;
  moment: MomentDraw | null;
  /** per shown fix 0 right, 1 wrong, 2 wrong on the reverse twin, for the stage on screen (saved flags only), or null. Wrong fixes get a ring. */
  pointFlags: Uint8Array | null;
  /** the story shows only a stretch of the drive: fixes before this index are not drawn */
  fromFix: number;
  /** performance.now(), for pulses */
  now: number;
}

export const NO_FX: Fx = { maskTwin: false, emphasizeTwin: false, moment: null, pointFlags: null, fromFix: 0, now: 0 };

export interface Scene {
  trip: DecodedTrip;
  analysis: TripAnalysis;
  flags: LayerFlags;
  palette: Palette;
  fx?: Fx;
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
  /** the clock is running, so new fixes ping */
  playing?: boolean;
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
    const fx = s.fx ?? NO_FX;
    // Arcs without a usable class (-1) are drawn like on-route arcs.
    if (flags.onRoute) {
      pass(0, palette.onRoute, 2.5, null, false);
      pass(-1, palette.onRoute, 2.5, null, false);
      if (fx.maskTwin) pass(1, palette.onRoute, 2.5, null, false);
    }
    if (flags.offRoute) pass(2, palette.offRoute, 2.75, [6, 3.5], false);
    if (flags.twin && !fx.maskTwin) {
      if (fx.emphasizeTwin) {
        const glow = 0.28 + 0.2 * Math.sin(fx.now / 260);
        ctx.setLineDash([]);
        ctx.strokeStyle = palette.twin;
        ctx.globalAlpha = Math.max(0.08, glow);
        ctx.lineWidth = 14;
        ctx.beginPath();
        strokeRange(ctx, pred.world, 0, lim.arc, f, lane, pred.classes, 1, lim.frac);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      pass(1, palette.twin, fx.emphasizeTwin ? 5 : 3.5, null, true);
      // A short burst on each wrong-side road the drive has just passed. They stay drawn in orange afterwards.
      if (!p.whole) pops(ctx, pred.world, pred.classes, lim.arc, f, lane, palette.twin);
    }
    if (flags.truth) chevrons(ctx, trip.truth.world, trip.truth.count, trip.truth.count, f, lane, null, -1, palette.truthChevron, null);
    if (flags.twin && !fx.maskTwin) chevrons(ctx, pred.world, pred.count, lim.arc, f, lane, pred.classes, 1, palette.twinChevron, palette.halo);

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
    // At whole-trip zooms a thousand outlined dots merge into a black line that hides the route, so there they are small and bare.
    const overview = f.zoom < 12.5;
    const r = f.zoom >= 16 ? 4.2 : f.zoom >= 15 ? 3.6 : f.zoom >= 13 ? 2.8 : overview ? 1.2 : 2.2;
    ctx.lineWidth = f.zoom >= 13 ? 1 : 0.7;
    ctx.fillStyle = palette.gpsFill;
    ctx.strokeStyle = palette.gpsStroke;
    ctx.globalAlpha = overview ? 0.5 : 1;
    ctx.beginPath();
    for (let i = s.fx?.fromFix ?? 0; i < n; i++) {
      const x = (g.worldX[i] as number) * f.scale - f.offX;
      const y = (g.worldY[i] as number) * f.scale - f.offY;
      if (x < -6 || y < -6 || x > f.w + 6 || y > f.h + 6) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    if (!overview) ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const pf = s.fx?.pointFlags ?? null;
  if (flags.gps && pf) {
    // Only when the data carries per-fix flags for the stage on screen: a ring on each fix that stage got wrong.
    const n = Math.min(p.shown, g.count, pf.length);
    const r = f.zoom >= 15 ? 6.5 : 5;
    ctx.lineWidth = 2;
    for (const [wanted, color] of [[1, palette.offRoute], [2, palette.twin]] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let i = s.fx?.fromFix ?? 0; i < n; i++) {
        if (pf[i] !== wanted) continue;
        const x = (g.worldX[i] as number) * f.scale - f.offX;
        const y = (g.worldY[i] as number) * f.scale - f.offY;
        if (x < -8 || y < -8 || x > f.w + 8 || y > f.h + 8) continue;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
  }
  if (flags.gps && p.playing && p.shown > 0) {
    // New fixes ping outwards and fade, so the eye can see the readings arrive.
    const n = Math.min(p.shown, g.count);
    ctx.strokeStyle = palette.gpsFill;
    ctx.lineWidth = 1.5;
    for (let a = 0; a < 9 && n - 1 - a >= 0; a++) {
      const i = n - 1 - a;
      const x = (g.worldX[i] as number) * f.scale - f.offX;
      const y = (g.worldY[i] as number) * f.scale - f.offY;
      ctx.globalAlpha = 0.85 * (1 - a / 9);
      ctx.beginPath();
      ctx.arc(x, y, 4 + a * 2.4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (showVehicle && g.count > 0 && p.shown > 1) {
    // A short comet tail behind the vehicle.
    const n = Math.min(p.shown, g.count);
    const tail = Math.min(n - 1, 16);
    ctx.lineCap = 'round';
    ctx.strokeStyle = palette.vehicle;
    ctx.lineWidth = 3;
    for (let j = 0; j < tail; j++) {
      const i = n - 1 - j;
      ctx.globalAlpha = 0.55 * (1 - j / tail);
      ctx.beginPath();
      ctx.moveTo((g.worldX[i] as number) * f.scale - f.offX, (g.worldY[i] as number) * f.scale - f.offY);
      ctx.lineTo((g.worldX[i - 1] as number) * f.scale - f.offX, (g.worldY[i - 1] as number) * f.scale - f.offY);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (s.fx?.moment) drawMoment(ctx, f, s, s.fx.moment);
  if (showVehicle && g.count > 0 && !s.fx?.moment) {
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

/** Expanding rings on the reverse-direction arcs that the reveal has only just passed. */
function pops(ctx: CanvasRenderingContext2D, world: Float64Array, classes: Int8Array, limit: number, f: Frame, lane: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (let k = Math.max(0, limit - 7); k < limit; k++) {
    if (classes[k] !== 1) continue;
    const age = (limit - 1 - k) / 7;
    const o = k * 4;
    let x = (((world[o] as number) + (world[o + 2] as number)) / 2) * f.scale - f.offX;
    let y = (((world[o + 1] as number) + (world[o + 3] as number)) / 2) * f.scale - f.offY;
    const dx = ((world[o + 2] as number) - (world[o] as number)) * f.scale;
    const dy = ((world[o + 3] as number) - (world[o + 1] as number)) * f.scale;
    const len = Math.hypot(dx, dy);
    if (len > 0.01) {
      x += (-dy / len) * lane;
      y += (dx / len) * lane;
    }
    if (x < -30 || y < -30 || x > f.w + 30 || y > f.h + 30) continue;
    ctx.globalAlpha = 0.9 * (1 - age);
    ctx.beginPath();
    ctx.arc(x, y, 7 + age * 26, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** The inspector: the roads lit and numbered by distance, spokes from the fix to each, and the chosen road drawn heavier. */
function drawMoment(ctx: CanvasRenderingContext2D, f: Frame, s: Scene, m: MomentDraw): void {
  const { trip, palette } = s;
  const g = trip.gps;
  const fx = (g.worldX[m.fix] as number) * f.scale - f.offX;
  const fy = (g.worldY[m.fix] as number) * f.scale - f.offY;
  const ease = (v: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, v)), 3);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  const feet: { x: number; y: number }[] = [];
  m.roads.forEach((r, i) => {
    const x1 = r.w[0] * f.scale - f.offX;
    const y1 = r.w[1] * f.scale - f.offY;
    const x2 = r.w[2] * f.scale - f.offX;
    const y2 = r.w[3] * f.scale - f.offY;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((fx - x1) * dx + (fy - y1) * dy) / len2)) : 0;
    feet.push({ x: x1 + u * dx, y: y1 + u * dy });
    const p = ease(m.t * 1.8 - i * 0.09);
    if (p <= 0) return;
    const hmm = i === m.pickHmm;
    ctx.globalAlpha = (i === 0 || hmm ? 1 : Math.max(0.45, 0.8 - i * 0.04)) * p;
    ctx.strokeStyle = palette.halo;
    ctx.lineWidth = hmm ? 10 : 7;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + dx * p, y1 + dy * p);
    ctx.stroke();
    ctx.strokeStyle = hmm ? palette.onRoute : palette.cand;
    ctx.lineWidth = hmm ? 6 : 4;
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
  m.roads.forEach((_r, i) => {
    const p = ease(m.t * 1.8 - i * 0.09);
    if (p <= 0) return;
    const q = feet[i] as { x: number; y: number };
    ctx.strokeStyle = palette.cand;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.globalAlpha = 0.9 * p;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + (q.x - fx) * p, fy + (q.y - fy) * p);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = p;
    ctx.beginPath();
    ctx.arc(q.x, q.y, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = i === m.pickHmm ? palette.onRoute : palette.halo;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = i === m.pickHmm ? palette.halo : palette.ink;
    ctx.font = '700 10px "Overpass Variable", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), q.x, q.y + 0.5);
  });
  ctx.globalAlpha = 1;
  if (m.chosen && m.t > 0.55 && trip.pred) {
    const o = m.chosen.arc * 4;
    const pred = trip.pred;
    const x1 = (pred.world[o] as number) * f.scale - f.offX;
    const y1 = (pred.world[o + 1] as number) * f.scale - f.offY;
    const x2 = (pred.world[o + 2] as number) * f.scale - f.offX;
    const y2 = (pred.world[o + 3] as number) * f.scale - f.offY;
    const lane = laneOffset(f.zoom);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ox = (-dy / len) * lane;
    const oy = (dx / len) * lane;
    ctx.globalAlpha = Math.min(1, (m.t - 0.55) * 4);
    ctx.strokeStyle = palette.halo;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(x1 + ox, y1 + oy);
    ctx.lineTo(x2 + ox, y2 + oy);
    ctx.stroke();
    ctx.strokeStyle = m.chosen.cls === 1 ? palette.twin : palette.onRoute;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // The fix itself: a ring that breathes.
  const pulse = 14 + 3 * Math.sin((s.fx?.now ?? 0) / 220);
  ctx.strokeStyle = palette.halo;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(fx, fy, pulse, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = palette.gpsFill;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = palette.gpsFill;
  ctx.beginPath();
  ctx.arc(fx, fy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}
