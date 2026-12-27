import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import type { Network } from '../lib/hmm';
import type { View } from './model';

export const at = <T,>(a: readonly T[], i: number): T => a[i] as T;
export const pct = (v: number): string => `${Math.round(v * 100)}%`;
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Reduced-motion flag (the app's own hook, re-exported so the explainer has one import for UI helpers). */
export const useReducedMotion = usePrefersReducedMotion;

/** SVG path data for a set of arcs, each drawn as its own segment. */
export const arcsPath = (net: Network, ids: readonly number[]): string =>
  ids
    .map((i) => {
      const a = at(net.arcs, i);
      return `M${a.ax.toFixed(1)} ${a.ay.toFixed(1)}L${a.bx.toFixed(1)} ${a.by.toFixed(1)}`;
    })
    .join('');

/** Measures an element's width in CSS pixels (a default is used where there is no layout, as in tests). */
export function useWidth(fallback: number): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(el.getBoundingClientRect().width || fallback);
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, w];
}

/** Eases the map's view box toward `target` (instant under reduced motion). */
export function useTween(target: View, reduced: boolean): View {
  const [v, setV] = useState(target);
  const cur = useRef(target);
  useEffect(() => {
    if (reduced) return;
    const a = cur.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / 280));
      const e = 1 - (1 - t) ** 3;
      const nv = { x: a.x + (target.x - a.x) * e, y: a.y + (target.y - a.y) * e, w: a.w + (target.w - a.w) * e, h: a.h + (target.h - a.h) * e };
      cur.current = nv;
      setV(nv);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target.x, target.y, target.w, target.h, reduced]);
  return reduced ? target : v;
}

/** Calls `tick` every `ms` while `on`. */
export function useInterval(on: boolean, ms: number, tick: () => void): void {
  const cb = useRef(tick);
  useEffect(() => {
    cb.current = tick;
  });
  useEffect(() => {
    if (!on) return;
    const h = window.setInterval(() => cb.current(), ms);
    return () => window.clearInterval(h);
  }, [on, ms]);
}

/** Debounced value for the aria-live region, so a dragged slider does not read out every pixel. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(h);
  }, [value, ms]);
  return v;
}
