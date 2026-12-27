import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEATS, IDLE_STORY, LAST_BEAT, STORY_SECONDS, beatProgress, isLocked, sceneFor, storyProgress, storyReducer, type StoryState } from '../src/lib/story';
import { StoryRunner } from '../src/lib/storyRunner';
import { decodeSummary } from '../src/lib/summary';
import { readData } from './helpers';

const start = (s: StoryState = IDLE_STORY) => storyReducer(s, { type: 'start' });

describe('story beats', () => {
  it('has about six beats, each caption at most 14 words, and one resting beat at the end', () => {
    expect(BEATS.length).toBe(6);
    for (const b of BEATS) expect(b.caption.split(/\s+/).length).toBeLessThanOrEqual(14);
    expect(BEATS.slice(0, -1).every((b) => typeof b.seconds === 'number' && b.seconds > 0)).toBe(true);
    expect(BEATS[LAST_BEAT]!.seconds).toBeNull();
    expect(STORY_SECONDS).toBeGreaterThanOrEqual(40);
    expect(STORY_SECONDS).toBeLessThanOrEqual(50); // "the 45-second story"
  });

  it('states a twin share that matches the saved pooled figure, and the stage averages the numbers beat counts up', () => {
    const summary = readData('summary.json');
    const m = /"pooled_share_of_wrong_points_on_twin":\s*(0\.\d+)/.exec(JSON.stringify(summary));
    expect(m).not.toBeNull();
    const stated = Number(/(\d+\.\d)%/.exec(BEATS.find((b) => b.id === 'twin')!.caption)![1]);
    expect(Number((Number(m![1]) * 100).toFixed(1))).toBe(stated); // 0.4012 pooled over the ten trips: 40.1%
    const s = decodeSummary(summary)!;
    expect(s.pipeline.classifierAccuracyPct).toBeCloseTo(86.3, 1);
    expect(s.pipeline.hmmAccuracyPct).toBeCloseTo(88.9, 1);
    expect(s.pipeline.repairContinuityPct).toBeCloseTo(99.0, 1);
  });
});

describe('story reducer', () => {
  it('starts on the first beat, running, and ticks forward by time', () => {
    const s = start();
    expect(s).toEqual({ active: true, beat: 0, elapsed: 0, paused: false });
    expect(storyReducer(s, { type: 'tick', dt: 2 }).elapsed).toBe(2);
    expect(isLocked(s)).toBe(true);
  });

  it('moves to the next beat when a beat runs out, and rests on the last beat', () => {
    let s = start();
    s = storyReducer(s, { type: 'tick', dt: BEATS[0]!.seconds! + 0.01 });
    expect(s.beat).toBe(1);
    expect(s.elapsed).toBe(0);
    s = storyReducer(s, { type: 'goto', beat: LAST_BEAT });
    expect(isLocked(s)).toBe(false); // the controls unlock on the last beat
    expect(storyReducer(s, { type: 'tick', dt: 99 })).toBe(s);
    expect(beatProgress(s)).toBe(1);
  });

  it('does not tick while paused, and toggles', () => {
    let s = start();
    s = storyReducer(s, { type: 'pause' });
    expect(storyReducer(s, { type: 'tick', dt: 5 })).toBe(s);
    s = storyReducer(s, { type: 'toggle' });
    expect(s.paused).toBe(false);
    s = storyReducer(s, { type: 'toggle' });
    expect(s.paused).toBe(true);
    expect(storyReducer(s, { type: 'resume' }).paused).toBe(false);
  });

  it('next, back and goto stay inside the story; back restarts a beat before it leaves it', () => {
    let s = start();
    s = storyReducer(s, { type: 'next' });
    expect(s.beat).toBe(1);
    s = storyReducer(s, { type: 'tick', dt: 3 });
    s = storyReducer(s, { type: 'back' }); // 3 s in: restart this beat
    expect(s).toMatchObject({ beat: 1, elapsed: 0 });
    s = storyReducer(s, { type: 'back' }); // at its start: the one before
    expect(s.beat).toBe(0);
    expect(storyReducer(s, { type: 'back' }).beat).toBe(0);
    expect(storyReducer(s, { type: 'goto', beat: 99 }).beat).toBe(LAST_BEAT);
    expect(storyReducer(s, { type: 'goto', beat: -3 }).beat).toBe(0);
  });

  it('ends on Next from the last beat and on skip at any time, and ignores input when idle', () => {
    expect(storyReducer(storyReducer(start(), { type: 'goto', beat: LAST_BEAT }), { type: 'next' }).active).toBe(false);
    expect(storyReducer(storyReducer(start(), { type: 'next' }), { type: 'skip' }).active).toBe(false);
    for (const type of ['next', 'back', 'pause', 'resume', 'toggle'] as const) expect(storyReducer(IDLE_STORY, { type })).toBe(IDLE_STORY);
    expect(storyReducer(IDLE_STORY, { type: 'tick', dt: 1 })).toBe(IDLE_STORY);
    expect(isLocked(IDLE_STORY)).toBe(false);
  });

  it('reports progress through the whole story from 0 to 1', () => {
    expect(storyProgress(start())).toBe(0);
    const last = storyReducer(start(), { type: 'goto', beat: LAST_BEAT });
    expect(storyProgress(last)).toBeCloseTo(1, 5);
    const mid = storyReducer(start(), { type: 'goto', beat: 2 });
    expect(storyProgress(mid)).toBeGreaterThan(0.3);
    expect(storyProgress(mid)).toBeLessThan(0.7);
  });
});

describe('what each beat asks of the map', () => {
  it('shows only raw GPS first, then the candidate roads, then the route with the twin hidden, then the twin', () => {
    const dots = sceneFor(0, 0.5);
    expect(dots.layers.route).toBe(false);
    expect(dots.layers.twin).toBe(false);
    expect(dots.focus).toBe('none');
    expect(sceneFor(1, 0.5).focus).toBe('fix');
    const route = sceneFor(2, 0.5);
    expect(route.layers.route).toBe(true);
    expect(route.maskTwin).toBe(true); // the mistake is saved for the next beat
    const twin = sceneFor(3, 0.5);
    expect(twin.maskTwin).toBe(false);
    expect(twin.focus).toBe('twin');
    expect(twin.layers.truth).toBe(true);
  });

  it('moves the clock forward in the driving beats and leaves it to the visitor in the last', () => {
    expect(sceneFor(0, 0).clock).toBe(0);
    expect(sceneFor(0, 1).clock).toBe(1);
    expect(sceneFor(2, 0.5).clock).toBeGreaterThan(0.4);
    expect(sceneFor(LAST_BEAT, 0).clock).toBeNull();
    expect(sceneFor(LAST_BEAT, 0).stageStep).toBeNull();
  });

  it('steps through the three stage rows during the numbers beat', () => {
    expect(sceneFor(4, 0).stageStep).toBe(0);
    expect(sceneFor(4, 0.5).stageStep).toBe(2);
    expect(sceneFor(4, 0.99).stageStep).toBe(3);
    expect(sceneFor(4, 1).stageStep).toBe(3);
  });
});

describe('the story runner', () => {
  afterEach(() => vi.useRealTimers());

  it('notifies fine subscribers on every change and coarse ones on structural changes at once', () => {
    const r = new StoryRunner(true);
    const fine = vi.fn();
    const coarse = vi.fn();
    r.subscribe(fine);
    r.subscribeCoarse(coarse);
    r.dispatch({ type: 'start' });
    expect(fine).toHaveBeenCalledTimes(1);
    expect(coarse).toHaveBeenCalledTimes(1);
    expect(r.getCoarse().active).toBe(true);
    r.dispatch({ type: 'next' });
    expect(r.getCoarse().beat).toBe(1);
    r.dispatch({ type: 'skip' });
    expect(r.getCoarse().active).toBe(false);
    r.dispose();
  });

  it('with reduced motion starts paused and moves only on Next', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const r = new StoryRunner(true);
    r.dispatch({ type: 'start' });
    expect(r.current.paused).toBe(true);
    expect(raf).not.toHaveBeenCalled(); // no frame loop at all
    r.dispatch({ type: 'next' });
    expect(r.current.beat).toBe(1);
    r.dispose();
    raf.mockRestore();
  });

  it('runs a frame loop on the clock while playing and stops it on pause and on dispose', () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => (frames.push(cb), frames.length));
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    let t = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const r = new StoryRunner(false);
    r.dispatch({ type: 'start' });
    expect(raf).toHaveBeenCalledTimes(1);
    t += 2000;
    frames.shift()!(t);
    expect(r.current.elapsed).toBeCloseTo(0.25, 2); // one frame never advances more than a quarter second, so a hidden tab does not skip the story
    r.dispatch({ type: 'pause' });
    expect(cancel).toHaveBeenCalled();
    r.dispose();
    vi.restoreAllMocks();
  });
});
