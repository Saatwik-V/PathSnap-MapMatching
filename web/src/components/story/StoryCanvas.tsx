import { useEffect, useRef, type PointerEvent } from 'react';
import { PALETTES } from '../../map/palette';
import { springStep, type Pt, type Scene } from '../../lib/scene';
import type { Theme } from '../../lib/theme';
import { drawScene, fitView, rightOf, type DrawState, type SceneBeat, type View } from './drawScene';

interface Props {
  scene: Scene;
  beat: SceneBeat;
  lens: number;
  onLens: (i: number) => void;
  /** a reading stepped to on the stage beats, ringed; null for none */
  focus?: number | null;
  /** a wrong reading was tapped on a stage beat */
  onFocus?: (i: number) => void;
  /** changes each time the visitor asks to watch the readings arrive again */
  replay?: number;
  theme: Theme;
  /** no motion: every beat is drawn finished */
  calm: boolean;
  label: string;
}

const ARRIVE_MS = 2200;
const BRIDGE_MS = 1100;

/** Where reading i belongs on screen for a beat. */
function targets(scene: Scene, view: View, beat: SceneBeat): Pt[] {
  if (beat === 'gps' || beat === 'candidates') return scene.readings.map(view.to);
  const stage = scene.stages[beat];
  return stage.snapped.map((p, i) => {
    const s = stage.chosen[i]!;
    const off = rightOf(view.to(s.a), view.to(s.b));
    const q = view.to(p);
    return { x: q.x + off.x, y: q.y + off.y };
  });
}

/**
 * One canvas for the whole story. The animation loop runs only while something is moving (readings arriving, springs settling, bridges
 * drawing) and then stops, so a resting page costs nothing.
 */
export function StoryCanvas({ scene, beat, lens, onLens, focus = null, onFocus, replay = 0, theme, calm, label }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Dot motion lives across beats, so a spring starts from where the dot is.
  const motion = useRef<{ scene: Scene | null; w: number; h: number; dots: Pt[]; speed: Pt[]; arrivedAt: number | null }>({ scene: null, w: 0, h: 0, dots: [], speed: [], arrivedAt: null });
  const view = useRef<View | null>(null);
  const lastReplay = useRef(replay);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let frame = 0;
    let started: number | null = null;
    let last = 0;

    const run = () => {
      cancelAnimationFrame(frame);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w < 2 || h < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
      if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const v = fitView(scene, w, h);
      view.current = v;
      const goal = targets(scene, v, beat);
      const m = motion.current;
      if (m.scene !== scene || m.w !== w || m.h !== h) {
        const fresh = m.scene !== scene;
        motion.current = { scene, w, h, dots: goal.map((p) => ({ ...p })), speed: goal.map(() => ({ x: 0, y: 0 })), arrivedAt: fresh ? null : m.arrivedAt };
      }
      if (lastReplay.current !== replay) {
        lastReplay.current = replay;
        motion.current.arrivedAt = null;
      }
      const s = motion.current;
      const step = (now: number) => {
        started ??= now;
        const dt = Math.min(1 / 30, last ? (now - last) / 1000 : 1 / 60);
        last = now;
        let moving = false;
        let arrived = goal.length;
        if (!calm && beat === 'gps') {
          s.arrivedAt ??= now;
          arrived = Math.min(goal.length, 1 + Math.floor(((now - s.arrivedAt) / ARRIVE_MS) * goal.length));
          moving = arrived < goal.length;
        }
        s.dots.forEach((p, i) => {
          if (calm) {
            p.x = goal[i]!.x;
            p.y = goal[i]!.y;
          } else if (!springStep(p, s.speed[i]!, goal[i]!, dt)) moving = true;
        });
        const bridge = calm ? 1 : Math.min(1, (now - started) / BRIDGE_MS);
        if (beat === 'repair' && bridge < 1) moving = true;
        const state: DrawState = { beat, dots: s.dots, arrived, bridge, lens, focus };
        drawScene(ctx, scene, v, state, PALETTES[theme]);
        if (moving) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };

    run();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run);
    ro?.observe(canvas);
    void document.fonts?.ready.then(run);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
    };
  }, [scene, beat, lens, focus, replay, theme, calm]);

  // The lens follows the pointer to the nearest reading whose candidates were saved.
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const v = view.current;
    if (!v) return;
    if (beat === 'classifier' || beat === 'hmm' || beat === 'repair') {
      // A tap on a wrong reading ringed it; only a press counts, so moving the pointer across the drawing changes nothing.
      if (e.type !== 'pointerdown' || !onFocus) return;
      const box = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      let near = -1;
      let nearD = 28;
      scene.stages[beat].code.forEach((code, i) => {
        if (code === 0) return;
        const p = motion.current.dots[i];
        const d = p ? Math.hypot(p.x - x, p.y - y) : Infinity;
        if (d < nearD) [near, nearD] = [i, d];
      });
      if (near >= 0) onFocus(near);
      return;
    }
    if (beat !== 'candidates') return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    let best = lens;
    let bestD = Infinity;
    scene.fixes.forEach((f, i) => {
      const p = v.to(scene.readings[f.at]!);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) [best, bestD] = [i, d];
    });
    if (best !== lens) onLens(best);
  };

  return <canvas ref={ref} className="scene-canvas" role="img" aria-label={label} data-beat={beat} onPointerMove={point} onPointerDown={point} />;
}
