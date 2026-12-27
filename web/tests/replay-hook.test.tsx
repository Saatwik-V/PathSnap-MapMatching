import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayBar } from '../src/components/ReplayBar';
import { useReplay } from '../src/hooks/useReplay';
import { decodeTrip } from '../src/lib/decode';
import { tinyTrip } from './helpers';

// 101 points, one per second: span 100 s. At 1x the trip takes 24 s of wall time.
const times = Float64Array.from({ length: 101 }, (_, i) => i);

beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout'] }));
afterEach(() => vi.useRealTimers());

describe('useReplay', () => {
  it('opens fully revealed and paused: nothing starts by itself', () => {
    const { result } = renderHook(() => useReplay(times, 100, 'a', false));
    expect(result.current.shown).toBe(101);
    expect(result.current.playing).toBe(false);
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.shown).toBe(101);
  });
  it('restarts from the first point when played at the end, and reveals points over time', () => {
    const { result } = renderHook(() => useReplay(times, 100, 'a', false));
    act(() => result.current.toggle());
    expect(result.current.playing).toBe(true);
    expect(result.current.shown).toBe(0);
    act(() => vi.advanceTimersByTime(12_000)); // half of 24 s
    expect(result.current.shown).toBeGreaterThan(40);
    expect(result.current.shown).toBeLessThan(60);
    act(() => vi.advanceTimersByTime(20_000));
    expect(result.current.shown).toBe(101);
    expect(result.current.playing).toBe(false);
  });
  it('runs faster at 4x', () => {
    const { result } = renderHook(() => useReplay(times, 100, 'a', false));
    act(() => result.current.setSpeed(4));
    act(() => result.current.toggle());
    act(() => vi.advanceTimersByTime(7000)); // 6 s is enough for the whole trip at 4x
    expect(result.current.shown).toBe(101);
  });
  it('seeking pauses and sets the revealed count', () => {
    const { result } = renderHook(() => useReplay(times, 100, 'a', false));
    act(() => result.current.toggle());
    act(() => result.current.seek(30));
    expect(result.current.playing).toBe(false);
    expect(result.current.shown).toBe(30);
    expect(result.current.elapsed).toBe(29);
    act(() => result.current.seek(-5));
    expect(result.current.shown).toBe(0);
    act(() => result.current.seek(9999));
    expect(result.current.shown).toBe(101);
  });
  it('resets to fully revealed and paused when the trip changes', () => {
    const { result, rerender } = renderHook(({ k }) => useReplay(times, 100, k, false), { initialProps: { k: 'a' } });
    act(() => result.current.seek(10));
    rerender({ k: 'b' });
    expect(result.current.shown).toBe(101);
    expect(result.current.playing).toBe(false);
  });
  it('repaints less often with reduced motion', () => {
    const calls: number[] = [];
    const { result } = renderHook(() => {
      const r = useReplay(times, 100, 'a', true);
      calls.push(r.shown);
      return r;
    });
    act(() => result.current.toggle());
    const before = calls.length;
    act(() => vi.advanceTimersByTime(2000));
    expect(calls.length - before).toBeLessThan(15); // a 60 fps repaint would be over 100 renders
  });
});

describe('ReplayBar', () => {
  it('describes the scrubber for assistive technology and says the route is drawn whole', async () => {
    vi.useRealTimers();
    const trip = decodeTrip(tinyTrip());
    const Harness = () => {
      const replay = useReplay(trip.gps.time, trip.gps.span, trip.id, false);
      return <ReplayBar gps={trip.gps} replay={replay} />;
    };
    render(<Harness />);
    const slider = screen.getByRole('slider', { name: /Replay position/ });
    expect(slider).toHaveAttribute('aria-valuetext', '3 of 3 GPS points shown, 3 s into the trip');
    expect(screen.getByText(/route is drawn whole/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('radio', { name: '4×' }));
    expect(screen.getByRole('radio', { name: '4×' })).toBeChecked();
  });
});
