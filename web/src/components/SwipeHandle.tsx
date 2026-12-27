import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

interface Props {
  /** fraction of the map width, 0..1 */
  value: number;
  /** called on every move so the canvas can follow at once */
  onLive: (frac: number) => void;
  onCommit: (frac: number) => void;
}

const clamp = (v: number) => Math.max(0.04, Math.min(0.96, v));

/** The before-and-after divider. Left of it is the raw GPS only; right of it is the saved PathSnap route and the reference band. A real slider for the keyboard. */
export function SwipeHandle({ value, onLive, onCommit }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const [frac, setFrac] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  if (seenValue !== value) {
    setSeenValue(value);
    setFrac(value);
  }

  const fromEvent = useCallback((clientX: number) => {
    const box = ref.current?.parentElement?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    return clamp((clientX - box.left) / box.width);
  }, []);

  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const f = fromEvent(e.clientX);
    if (f === null) return;
    setFrac(f);
    onLive(f);
  };
  const end = (e: PointerEvent) => {
    if (!drag.current) return;
    drag.current = false;
    const f = fromEvent(e.clientX);
    if (f !== null) onCommit(f);
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : e.key === 'Home' ? -1 : e.key === 'End' ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const f = clamp(Math.abs(d) === 1 ? (d < 0 ? 0.04 : 0.96) : frac + d);
    setFrac(f);
    onLive(f);
    onCommit(f);
  };
  useEffect(() => {
    onLive(value);
  }, [onLive, value]);

  return (
    <div
      ref={ref}
      className="swipe"
      style={{ left: `${frac * 100}%` }}
      role="slider"
      tabIndex={0}
      aria-label="Before and after divider"
      aria-orientation="horizontal"
      aria-valuemin={4}
      aria-valuemax={96}
      aria-valuenow={Math.round(frac * 100)}
      aria-valuetext={`${Math.round(frac * 100)} percent of the map is raw GPS only`}
      onPointerDown={(e) => {
        drag.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKey}
    >
      <span className="swipe-tag swipe-tag-l">Raw GPS only</span>
      <span className="swipe-tag swipe-tag-r">With PathSnap route</span>
      <span className="swipe-grip" aria-hidden="true">
        <svg viewBox="0 0 20 12" width="20" height="12" focusable="false">
          <path d="M6 2 2 6l4 4M14 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </span>
    </div>
  );
}
