/** Canvas drawing for the Story page. All positions arrive in local metres and are mapped to CSS pixels by `view`. */
import type { Palette } from '../../map/palette';
import { project, type Pt, type Scene, type Seg } from '../../lib/scene';

export type SceneBeat = 'gps' | 'candidates' | 'classifier' | 'hmm' | 'repair';

export interface View {
  w: number;
  h: number;
  to: (p: Pt) => Pt;
  scale: number;
}

/** Fit the stretch into w by h, keeping the aspect ratio; north is up. */
export function fitView(scene: Scene, w: number, h: number): View {
  const { minX, minY, maxX, maxY } = scene.bounds;
  const pad = Math.min(w, h) * 0.12;
  const scale = Math.min((w - 2 * pad) / Math.max(1, maxX - minX), (h - 2 * pad) / Math.max(1, maxY - minY));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { w, h, scale, to: (p) => ({ x: w / 2 + (p.x - cx) * scale, y: h / 2 - (p.y - cy) * scale }) };
}

/** How far a road is drawn to the right of its direction of travel, so the two directions of a street can be told apart. */
export const LANE_PX = 5;

/** The offset (screen pixels) to the right of travel for an arc from a to b, both already in screen coordinates. */
export function rightOf(a: Pt, b: Pt, by = LANE_PX): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: (-dy / len) * by, y: (dx / len) * by };
}

function lane(view: View, s: Seg): [Pt, Pt] {
  const a = view.to(s.a);
  const b = view.to(s.b);
  const o = rightOf(a, b);
  return [
    { x: a.x + o.x, y: a.y + o.y },
    { x: b.x + o.x, y: b.y + o.y },
  ];
}

function line(ctx: CanvasRenderingContext2D, a: Pt, b: Pt): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

export interface DrawState {
  beat: SceneBeat;
  /** where each reading is drawn right now (screen pixels) */
  dots: Pt[];
  /** readings that have arrived, in recorded order */
  arrived: number;
  /** 0..1 through drawing the repair's bridge arcs */
  bridge: number;
  /** which inspected reading the lens is on */
  lens: number;
  /** a reading the visitor stepped to on a stage, ringed so it can be found */
  focus: number | null;
}

/** The grey roads, and over them the road really driven as one path so its translucent joints do not darken. */
function drawRoads(ctx: CanvasRenderingContext2D, scene: Scene, view: View, c: Palette): void {
  ctx.strokeStyle = c.network;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2;
  for (const s of scene.roads) line(ctx, view.to(s.a), view.to(s.b));
  ctx.globalAlpha = 1;
  ctx.strokeStyle = c.truthBand;
  ctx.lineWidth = 16;
  ctx.beginPath();
  for (const s of scene.truth) {
    const a = view.to(s.a);
    const b = view.to(s.b);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
}

const LENS_ZOOM = 2.6;

/** A magnifier over one saved reading: the same roads, enlarged, with its candidates and the classifier's score on the likeliest three. */
function drawLens(ctx: CanvasRenderingContext2D, scene: Scene, view: View, fix: Scene['fixes'][number], c: Palette): void {
  const centre = view.to(scene.readings[fix.at]!);
  const radius = Math.max(80, Math.min(view.w, view.h) * 0.3);
  const mx = Math.max(radius + 4, Math.min(view.w - radius - 4, centre.x));
  const my = Math.max(radius + 4, Math.min(view.h - radius - 4, centre.y));
  const big: View = {
    ...view,
    scale: view.scale * LENS_ZOOM,
    to: (p) => {
      const q = view.to(p);
      return { x: mx + (q.x - centre.x) * LENS_ZOOM, y: my + (q.y - centre.y) * LENS_ZOOM };
    },
  };
  ctx.save();
  ctx.beginPath();
  ctx.arc(mx, my, radius, 0, Math.PI * 2);
  ctx.fillStyle = c.paper;
  ctx.fill();
  ctx.clip();
  drawRoads(ctx, scene, big, c);
  const ranked = [...fix.candidates].sort((a, b) => b.prob - a.prob);
  for (const k of ranked) {
    const [a, b] = lane(big, k.seg);
    ctx.strokeStyle = c.onRoute;
    ctx.globalAlpha = 0.25 + 0.75 * k.prob;
    ctx.lineWidth = 2 + 6 * k.prob;
    line(ctx, a, b);
    ctx.globalAlpha = 1;
  }
  ranked.slice(0, 3).forEach((k, i) => {
    const [a, b] = lane(big, k.seg);
    const q = project(big.to(scene.readings[fix.at]!), { a, b });
    label(ctx, c, k.prob.toFixed(2), Math.max(mx - radius + 14, Math.min(mx + radius - 44, q.x + 8)), q.y + (i - 1) * 18);
  });
  const dot = big.to(scene.readings[fix.at]!);
  ctx.fillStyle = c.gpsFill;
  ctx.strokeStyle = c.gpsStroke;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = c.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(mx, my, radius, 0, Math.PI * 2);
  ctx.stroke();
}

function label(ctx: CanvasRenderingContext2D, c: Palette, text: string, x: number, y: number): void {
  ctx.font = '700 15px "Overpass Variable", system-ui, sans-serif';
  ctx.lineWidth = 4;
  ctx.strokeStyle = c.paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = c.ink;
  ctx.fillText(text, x, y);
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, view: View, st: DrawState, c: Palette): void {
  ctx.clearRect(0, 0, view.w, view.h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  drawRoads(ctx, scene, view, c);

  const stage = st.beat === 'classifier' || st.beat === 'hmm' || st.beat === 'repair' ? scene.stages[st.beat] : null;
  if (stage) {
    ctx.strokeStyle = c.onRoute;
    ctx.lineWidth = st.beat === 'classifier' ? 3 : 4;
    const bridged = st.beat === 'repair' ? new Set(scene.bridges) : null;
    for (const s of stage.route) {
      const [a, b] = lane(view, s);
      if (bridged?.has(s)) {
        const t = st.bridge;
        ctx.setLineDash([7, 5]);
        line(ctx, a, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        ctx.setLineDash([]);
      } else line(ctx, a, b);
    }
  }

  if (st.beat === 'gps' || st.beat === 'candidates') {
    // The raw track, joined in recorded order.
    ctx.strokeStyle = c.inkSoft;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    st.dots.slice(0, st.arrived).forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else {
    // A tether from where the receiver put each reading to where the stage put it.
    ctx.strokeStyle = c.inkSoft;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    st.dots.forEach((p, i) => line(ctx, view.to(scene.readings[i]!), p));
    ctx.globalAlpha = 1;
  }

  // The readings themselves. Wrong ones get a different shape as well as colour.
  st.dots.slice(0, st.arrived).forEach((p, i) => {
    const code = stage ? (stage.code[i] ?? 0) : 0;
    ctx.fillStyle = code === 0 ? c.gpsFill : c.twin;
    ctx.strokeStyle = c.gpsStroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (code === 0) ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    else {
      ctx.moveTo(p.x, p.y - 7);
      ctx.lineTo(p.x + 7, p.y);
      ctx.lineTo(p.x, p.y + 7);
      ctx.lineTo(p.x - 7, p.y);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  });

  if (st.beat === 'candidates') {
    // Rings mark the readings whose candidates were saved.
    ctx.strokeStyle = c.cand;
    ctx.lineWidth = 2;
    for (const f of scene.fixes) {
      const p = view.to(scene.readings[f.at]!);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  if (st.beat === 'gps' && st.arrived >= scene.readings.length && scene.worst.metres > 0) {
    const p = view.to(scene.readings[scene.worst.at]!);
    const q = view.to(scene.worst.on);
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 2;
    line(ctx, p, q);
    const text = `${Math.round(scene.worst.metres)} m off`;
    ctx.font = '700 15px "Overpass Variable", system-ui, sans-serif';
    const wide = ctx.measureText(text).width;
    label(ctx, c, text, Math.max(8, Math.min(view.w - wide - 8, p.x + 12)), Math.max(20, Math.min(view.h - 8, p.y - 10)));
  }
  if (stage && st.focus !== null) {
    const p = st.dots[st.focus];
    if (p) {
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
      ctx.stroke();
      label(ctx, c, String(st.focus + 1), Math.max(6, Math.min(view.w - 24, p.x + 18)), Math.max(18, p.y - 14));
    }
  }
  const fix = st.beat === 'candidates' ? scene.fixes[st.lens] : undefined;
  if (fix) drawLens(ctx, scene, view, fix, c);
}
