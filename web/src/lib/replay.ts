/** The replay clock. Pure functions, so they can be tested without a browser. Time is trip seconds from the first shown point. */

/** How many seconds of wall time the whole trip takes at 1x. */
export const BASE_PLAYBACK_SECONDS = 24;
export const SPEEDS = [0.5, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

/** Number of points whose time is <= elapsed. `times` must be non-decreasing. Binary search, O(log n). */
export function revealedCount(times: ArrayLike<number>, elapsed: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] as number) <= elapsed) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Trip seconds that correspond to showing `count` points (the time of the last revealed point; 0 when none). */
export function elapsedForCount(times: ArrayLike<number>, count: number): number {
  if (count <= 0 || times.length === 0) return 0;
  return times[Math.min(count, times.length) - 1] as number;
}

/** Move the clock forward by dtMs of wall time. At speed 1 the whole span takes BASE_PLAYBACK_SECONDS. */
export function advance(elapsed: number, dtMs: number, speed: number, span: number): { elapsed: number; done: boolean } {
  if (span <= 0) return { elapsed: 0, done: true };
  const rate = (span / BASE_PLAYBACK_SECONDS) * speed; // trip seconds per wall second
  const next = elapsed + (Math.max(0, dtMs) / 1000) * rate;
  return next >= span ? { elapsed: span, done: true } : { elapsed: next, done: false };
}

export function speedLabel(speed: number): string {
  return `${speed}\u00d7`;
}
