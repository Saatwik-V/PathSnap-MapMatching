import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeTrip } from '../src/lib/decode';
import { ReplayEngine } from '../src/lib/engine';
import { buildTrail, trailStateAt } from '../src/lib/trail';
import { readData, tinyTrip } from './helpers';

/** A trip that drives due east, then due north, then stops, at 10 m/s with a fix every 10 s. */
function lShaped() {
  const lat0 = 10;
  const lon0 = 20;
  const mx = 100 / (111139 * Math.cos((lat0 * Math.PI) / 180)); // 100 m east in degrees
  const my = 100 / 111139;
  const lat = [lat0, lat0, lat0, lat0 + my, lat0 + my];
  const lon = [lon0, lon0 + mx, lon0 + 2 * mx, lon0 + 2 * mx, lon0 + 2 * mx];
  return decodeTrip(tinyTrip({ gps: { n_total: 5, n_shown: 5, step: 1, idx: [0, 1, 2, 3, 4], lat, lon, t: [1, 11, 21, 31, 41], speed_mps: [10, 10, 10, 10, 0] } }));
}

describe('trail', () => {
  const trip = lShaped();
  const trail = buildTrail(trip.gps);

  it('takes the heading of each leg from successive fixes', () => {
    expect(trail.heading[0]).toBeCloseTo(90, 0); // east
    expect(trail.heading[1]).toBeCloseTo(90, 0);
    expect(trail.heading[2]).toBeCloseTo(0, 0); // north
    expect(trail.heading[3]).toBeCloseTo(0, 0); // the stationary last leg keeps the previous bearing
    expect(trail.heading[4]).toBeCloseTo(0, 0);
  });
  it('accumulates distance driven', () => {
    expect(trail.cum[4]).toBeCloseTo(300, -1);
    expect(trail.cum[1]).toBeCloseTo(100, -1);
  });
  it('puts the vehicle between two fixes in proportion to time, with the speed in step', () => {
    const s = trailStateAt(trip.gps, trail, 15); // 5 s into the 10 s leg between fixes 1 and 2
    expect(s.shown).toBe(2);
    expect(s.index).toBe(1);
    expect(s.frac).toBeCloseTo(0.5);
    expect(s.distance).toBeCloseTo(150, -1);
    expect(s.speed).toBeCloseTo(10);
    expect(s.heading).toBeCloseTo(90, 0);
  });
  it('sits on the first fix at time zero and on the last fix at the end', () => {
    const a = trailStateAt(trip.gps, trail, 0);
    expect(a.shown).toBe(1);
    expect(a.distance).toBe(0);
    const z = trailStateAt(trip.gps, trail, 999);
    expect(z.shown).toBe(5);
    expect(z.index).toBe(4);
    expect(z.distance).toBeCloseTo(trail.cum[4] as number);
    expect(z.speed).toBe(0);
  });
  it('has no speed when the data has none, and no heading for a trail that never moves', () => {
    const noSpeed = decodeTrip(tinyTrip());
    expect(noSpeed.gps.speed).toBeNull();
    expect(trailStateAt(noSpeed.gps, buildTrail(noSpeed.gps), 1).speed).toBeNull();
    const still = decodeTrip(tinyTrip({ gps: { n_total: 2, n_shown: 2, step: 1, idx: [0, 1], lat: [10, 10], lon: [20, 20], t: [1, 2] } }));
    expect(buildTrail(still.gps).heading).toEqual([null, null]);
  });
  it('reads speed_mps from a real trip', () => {
    const real = decodeTrip(readData('trips/00000007.json'));
    expect(real.gps.speed).not.toBeNull();
    expect(real.gps.speed!.length).toBe(real.gps.count);
  });
  it('copes with an empty trail', () => {
    const t = decodeTrip(tinyTrip({ gps: { n_total: 0, n_shown: 0, step: 1, idx: [], lat: [], lon: [], t: [] } }));
    expect(trailStateAt(t.gps, buildTrail(t.gps), 3).shown).toBe(0);
  });
});

describe('ReplayEngine', () => {
  const times = Float64Array.from({ length: 101 }, (_, i) => i); // 101 fixes, one a second: span 100 s, 24 s of wall time at 1x
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('opens fully revealed and paused, and nothing starts by itself', () => {
    const e = new ReplayEngine(times, 100);
    expect(e.shown).toBe(101);
    expect(e.playing).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(e.shown).toBe(101);
  });
  it('plays at the end from the start, reveals fixes over time and stops by itself', () => {
    const e = new ReplayEngine(times, 100);
    e.play();
    expect(e.playing).toBe(true);
    expect(e.shown).toBe(1);
    vi.advanceTimersByTime(12_000);
    expect(e.shown).toBeGreaterThan(45);
    expect(e.shown).toBeLessThan(58);
    vi.advanceTimersByTime(20_000);
    expect(e.shown).toBe(101);
    expect(e.playing).toBe(false);
  });
  it('runs four times as fast at 4x', () => {
    const e = new ReplayEngine(times, 100);
    e.setSpeed(4);
    e.play();
    vi.advanceTimersByTime(6500);
    expect(e.shown).toBe(101);
  });
  it('seeks, steps by fixes, clamps, and pauses', () => {
    const e = new ReplayEngine(times, 100);
    e.play();
    e.seekFix(30);
    expect(e.playing).toBe(false);
    expect(e.shown).toBe(30);
    expect(e.t).toBe(29);
    e.step(1);
    expect(e.shown).toBe(31);
    e.step(-10);
    expect(e.shown).toBe(21);
    e.seekFix(-5);
    expect(e.shown).toBe(1);
    e.seekFix(9999);
    expect(e.shown).toBe(101);
    e.seek(-3);
    expect(e.t).toBe(0);
  });
  it('tells the canvas on every frame and React about ten times a second, and always on a user action', () => {
    const e = new ReplayEngine(times, 100);
    let fine = 0;
    let coarse = 0;
    e.subscribe(() => fine++);
    e.subscribeCoarse(() => coarse++);
    e.play();
    const f0 = fine;
    const c0 = coarse;
    vi.advanceTimersByTime(2000);
    expect(fine - f0).toBeGreaterThan(60); // every frame
    expect(coarse - c0).toBeLessThan(30); // throttled
    expect(coarse - c0).toBeGreaterThan(5);
    const before = coarse;
    e.pause();
    expect(coarse).toBe(before + 1); // a pause is shown at once
    expect(e.getCoarse().playing).toBe(false);
  });
  it('repaints React less often with reduced motion', () => {
    const e = new ReplayEngine(times, 100, true);
    let coarse = 0;
    e.subscribeCoarse(() => coarse++);
    e.play();
    const c0 = coarse;
    vi.advanceTimersByTime(2000);
    expect(coarse - c0).toBeLessThan(12);
  });
  it('does nothing for a trip with no fixes', () => {
    const e = new ReplayEngine(new Float64Array(0), 0);
    e.play();
    expect(e.playing).toBe(false);
    e.seekFix(3);
    expect(e.shown).toBe(0);
  });
});
