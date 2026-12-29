import { useCallback, useEffect, useRef, useState } from 'react';

export interface StageDef {
  id: string;
  label: string;
}

/** Where a stage lives in the address bar. */
export const stageHash = (id: string): string => `#/story/${id}`;

/** The stage a hash names; the bare address and `#/story` name the first one; any other page names none. */
export function stageOfHash(hash: string, stages: readonly StageDef[]): string | null {
  const parts = hash.replace(/^#/, '').split('?')[0]!.split('/').filter(Boolean);
  if (parts.length === 0 || (parts[0] === 'story' && parts.length === 1)) return stages[0]!.id;
  if (parts[0] === 'story' && stages.some((s) => s.id === parts[1])) return parts[1]!;
  return null;
}

/** Somewhere arrow keys and sideways scrolling mean something else. */
const typing = (el: EventTarget | null): boolean => !!(el as Element | null)?.closest?.('input, textarea, select, [contenteditable]');
/** Somewhere a finger is already busy: a field, the drawing it points at, or a control. */
const interactive = (el: EventTarget | null): boolean => typing(el) || !!(el as Element | null)?.closest?.('canvas, .no-swipe');

const scrollsSideways = (el: EventTarget | null): boolean => {
  for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 2) return true;
  }
  return false;
};

/**
 * One section at a time. Each section is a history entry, so the browser's Back, a two-finger swipe on a touchpad and the phone's
 * back gesture step to the previous section; from the first one they leave for the page before this one.
 * Touch: finger right goes back, finger left goes on. Sideways wheel (touchpad): right goes back, left goes on. Arrow keys too.
 */
export function useStages(stages: readonly StageDef[]) {
  const [index, setIndex] = useState(() => Math.max(0, stages.findIndex((s) => s.id === stageOfHash(window.location.hash, stages))));
  const indexRef = useRef(index);
  const trail = useRef<string[]>([]);

  const show = useCallback(
    (id: string, opts: { push?: boolean; first?: boolean } = {}) => {
      const to = stages.findIndex((s) => s.id === id);
      if (to === -1 || (to === indexRef.current && !opts.first)) return;
      indexRef.current = to;
      setIndex(to);
      if (window.location.hash !== stageHash(id)) {
        const replace = opts.first || opts.push === false;
        window.history[replace ? 'replaceState' : 'pushState'](null, '', stageHash(id));
        if (replace && trail.current.length) trail.current[trail.current.length - 1] = id;
        else trail.current.push(id);
      } else if (!trail.current.length) trail.current.push(id);
      window.scrollTo?.(0, 0);
    },
    [stages],
  );

  const go = useCallback(
    (d: number) => {
      const s = stages[indexRef.current + d];
      if (!s) return;
      if (d < 0 && trail.current[trail.current.length - 2] === s.id) window.history.back();
      else show(s.id);
    },
    [stages, show],
  );

  useEffect(() => {
    show(stageOfHash(window.location.hash, stages) ?? stages[0]!.id, { first: true });

    const onNav = () => {
      const id = stageOfHash(window.location.hash, stages);
      if (id === null) return;
      const t = trail.current;
      if (t[t.length - 2] === id) t.pop();
      else if (t[t.length - 1] !== id) t.push(id);
      show(id, { push: false });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || typing(e.target)) return;
      if (e.key === 'ArrowRight') {
        go(1);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft') {
        go(-1);
        e.preventDefault();
      }
    };
    const leave = () => {
      if (window.history.length > 1) window.history.back();
    };

    let sw: { x: number; y: number; t: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      sw = null;
      if (e.touches.length !== 1 || interactive(e.target) || scrollsSideways(e.target)) return;
      sw = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, t: Date.now() };
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!sw) return;
      const c = e.changedTouches[0]!;
      const dx = c.clientX - sw.x;
      const dy = c.clientY - sw.y;
      const quick = Date.now() - sw.t < 800;
      sw = null;
      if (quick && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        if (dx > 0 && indexRef.current === 0) leave();
        else go(dx > 0 ? -1 : 1);
      }
    };

    let wx = 0;
    let wLast = 0;
    let wLock = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) return;
      if (typing(e.target) || scrollsSideways(e.target)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wLast > 220) wx = 0;
      wLast = now;
      if (now < wLock) return;
      wx += e.deltaX;
      if (Math.abs(wx) < 80) return;
      const dir = wx < 0 ? -1 : 1;
      wx = 0;
      wLock = now + 700;
      if (dir < 0 && indexRef.current === 0) leave();
      else go(dir);
    };

    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    window.addEventListener('keydown', onKey);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('wheel', onWheel);
    };
  }, [stages, show, go]);

  return { index, stage: stages[index]!, show, go, prev: stages[index - 1], next: stages[index + 1] };
}
