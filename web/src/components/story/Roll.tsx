import { useEffect, useRef } from 'react';

const MS = 900;
const ease = (p: number) => 1 - Math.pow(1 - p, 3);

/**
 * A percentage that rolls from the last value to the new one, widening as it grows (the font's width axis). The animation writes to the
 * DOM directly so React does not re-render every frame; screen readers get the final value only.
 */
export function Roll({ value, calm, className = '' }: { value: number | null; calm: boolean; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const final = value === null ? '\u2014' : `${value.toFixed(1)}%`;

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const put = (v: number) => {
      shown.current = v;
      node.textContent = `${v.toFixed(1)}%`;
      node.style.fontStretch = `${70 + 0.45 * v}%`;
    };
    if (value === null) {
      node.textContent = '\u2014';
      return;
    }
    if (calm) return put(value);
    const from = shown.current;
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const p = Math.min(1, (now - start) / MS);
      put(from + (value - from) * ease(p));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, calm]);

  return (
    <span className={`roll ${className}`}>
      <span ref={el} aria-hidden="true">
        {final}
      </span>
      <span className="sr-only">{value === null ? 'not in the data' : final}</span>
    </span>
  );
}
