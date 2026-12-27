import { describe, expect, it } from 'vitest';
import { advance, BASE_PLAYBACK_SECONDS, elapsedForCount, revealedCount } from '../src/lib/replay';

const times = Float64Array.from([0, 1, 3, 3, 7, 10]);

describe('revealedCount', () => {
  it('counts the points whose time has passed', () => {
    expect(revealedCount(times, -1)).toBe(0);
    expect(revealedCount(times, 0)).toBe(1);
    expect(revealedCount(times, 2.9)).toBe(2);
    expect(revealedCount(times, 3)).toBe(4); // both points at t = 3
    expect(revealedCount(times, 10)).toBe(6);
    expect(revealedCount(times, 99)).toBe(6);
  });
  it('handles an empty trip', () => {
    expect(revealedCount(new Float64Array(0), 5)).toBe(0);
  });
});

describe('elapsedForCount', () => {
  it('is the time of the last revealed point', () => {
    expect(elapsedForCount(times, 0)).toBe(0);
    expect(elapsedForCount(times, 3)).toBe(3);
    expect(elapsedForCount(times, 6)).toBe(10);
    expect(elapsedForCount(times, 60)).toBe(10);
  });
});

describe('advance', () => {
  const span = 240; // so 1x runs at 10 trip-seconds per wall-second
  it('runs the whole trip in BASE_PLAYBACK_SECONDS at 1x', () => {
    expect(BASE_PLAYBACK_SECONDS).toBe(24);
    expect(advance(0, 1000, 1, span).elapsed).toBeCloseTo(10);
  });
  it('scales with speed', () => {
    expect(advance(0, 1000, 4, span).elapsed).toBeCloseTo(40);
    expect(advance(0, 1000, 0.5, span).elapsed).toBeCloseTo(5);
  });
  it('stops at the end and says so', () => {
    expect(advance(235, 5000, 1, span)).toEqual({ elapsed: 240, done: true });
    expect(advance(0, 100, 1, span).done).toBe(false);
  });
  it('never runs backwards and copes with a zero-length trip', () => {
    expect(advance(5, -100, 1, span).elapsed).toBe(5);
    expect(advance(0, 100, 1, 0)).toEqual({ elapsed: 0, done: true });
  });
});
