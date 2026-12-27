import { useCallback, useEffect, useRef, useState } from 'react';
import { advance, elapsedForCount, revealedCount, type Speed } from '../lib/replay';

export interface ReplayControls {
  /** Number of GPS points currently revealed (0..count). */
  shown: number;
  playing: boolean;
  speed: Speed;
  setSpeed: (s: Speed) => void;
  /** Toggle playback. Pressing play at the end restarts from the first point. */
  toggle: () => void;
  /** Jump to a number of revealed points (the scrubber). Pauses playback. */
  seek: (count: number) => void;
  /** Elapsed trip seconds for the revealed points. */
  elapsed: number;
}

/**
 * Drives the replay clock with requestAnimationFrame. React state changes only when the number of revealed points
 * changes, not on every frame. With reduced motion, the clock still runs on request but repaints at 4 steps a second.
 * Nothing starts by itself: a new trip always opens fully revealed and paused.
 */
export function useReplay(times: Float64Array, span: number, tripKey: string, reducedMotion: boolean): ReplayControls {
  const total = times.length;
  const [shown, setShown] = useState(total);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const clock = useRef({ elapsed: span, shown: total });
  const frame = useRef(0);

  // New trip: fully revealed, paused. Adjusting state during render keeps this in step with the new data.
  const [seenKey, setSeenKey] = useState(tripKey);
  if (seenKey !== tripKey) {
    setSeenKey(tripKey);
    setShown(total);
    setPlaying(false);
  }
  useEffect(() => {
    clock.current = { elapsed: span, shown: total };
  }, [tripKey, span, total]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let lastPaint = last;
    const minGap = reducedMotion ? 250 : 0;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const step = advance(clock.current.elapsed, dt, speed, span);
      clock.current.elapsed = step.elapsed;
      const n = revealedCount(times, step.elapsed);
      if (n !== clock.current.shown && (now - lastPaint >= minGap || step.done)) {
        clock.current.shown = n;
        lastPaint = now;
        setShown(n);
      }
      if (step.done) {
        setShown(total);
        setPlaying(false);
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, speed, span, times, total, reducedMotion]);

  const toggle = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (clock.current.shown >= total) {
      clock.current = { elapsed: 0, shown: 0 };
      setShown(0);
    }
    setPlaying(true);
  }, [playing, total]);

  const seek = useCallback(
    (count: number) => {
      const n = Math.max(0, Math.min(total, Math.round(count)));
      clock.current = { elapsed: elapsedForCount(times, n), shown: n };
      setPlaying(false);
      setShown(n);
    },
    [times, total],
  );

  return { shown, playing, speed, setSpeed, toggle, seek, elapsed: elapsedForCount(times, shown) };
}
