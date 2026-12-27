/**
 * The 45-second story as a pure state machine, so it can be tested without a map. The view turns a state into camera moves, layer
 * choices and a clock position (see `sceneFor`); this file knows nothing about any of that.
 */

export type BeatId = 'dots' | 'roads' | 'route' | 'twin' | 'numbers' | 'drive';

export interface Beat {
  id: BeatId;
  /** at most 14 words */
  caption: string;
  /** seconds the beat runs before it moves on by itself; null for the last beat, which waits */
  seconds: number | null;
}

export const BEATS: readonly Beat[] = [
  { id: 'dots', caption: 'A car drives. GPS says where, but only roughly.', seconds: 8 },
  { id: 'roads', caption: 'Zoom in on one dot: several roads are close enough to be the one.', seconds: 7 },
  { id: 'route', caption: 'PathSnap picks the most believable sequence of roads and draws it.', seconds: 9 },
  { id: 'twin', caption: 'Orange: the right street, but the wrong side. That is 40% of its mistakes.', seconds: 8 },
  { id: 'numbers', caption: 'Each stage fixes something. Averages over 10 test trips.', seconds: 9 },
  { id: 'drive', caption: 'Now you drive. Tap a stage, a trip, or the map.', seconds: null },
] as const;

export const LAST_BEAT = BEATS.length - 1;
export const STORY_SECONDS = BEATS.reduce((s, b) => s + (b.seconds ?? 0), 0);

export interface StoryState {
  /** the story is on screen */
  active: boolean;
  beat: number;
  /** seconds into the current beat */
  elapsed: number;
  paused: boolean;
}

export const IDLE_STORY: StoryState = { active: false, beat: 0, elapsed: 0, paused: false };

export type StoryAction =
  | { type: 'start'; paused?: boolean }
  | { type: 'tick'; dt: number }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'goto'; beat: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'toggle' }
  | { type: 'skip' };

const clampBeat = (b: number) => Math.max(0, Math.min(LAST_BEAT, Math.floor(b)));

export function storyReducer(s: StoryState, a: StoryAction): StoryState {
  switch (a.type) {
    case 'start':
      return { active: true, beat: 0, elapsed: 0, paused: a.paused === true };
    case 'skip':
      return { ...s, active: false, paused: false };
    case 'goto':
      return s.active ? { ...s, beat: clampBeat(a.beat), elapsed: 0 } : s;
    case 'next':
      if (!s.active) return s;
      return s.beat >= LAST_BEAT ? { ...s, active: false } : { ...s, beat: s.beat + 1, elapsed: 0 };
    case 'back':
      if (!s.active) return s;
      // A second or more into a beat, "back" restarts it; at its start it goes to the beat before.
      return s.elapsed > 1 || s.beat === 0 ? { ...s, elapsed: 0 } : { ...s, beat: s.beat - 1, elapsed: 0 };
    case 'pause':
      return s.active ? { ...s, paused: true } : s;
    case 'resume':
      return s.active ? { ...s, paused: false } : s;
    case 'toggle':
      return s.active ? { ...s, paused: !s.paused } : s;
    case 'tick': {
      if (!s.active || s.paused || a.dt <= 0) return s;
      const len = BEATS[s.beat]?.seconds ?? null;
      if (len === null) return s;
      const elapsed = s.elapsed + a.dt;
      if (elapsed < len) return { ...s, elapsed };
      return { ...s, beat: s.beat + 1, elapsed: 0 };
    }
  }
}

/** 0..1 through the current beat (1 for the resting last beat). */
export function beatProgress(s: StoryState): number {
  const len = BEATS[s.beat]?.seconds ?? null;
  return len === null ? 1 : Math.max(0, Math.min(1, s.elapsed / len));
}

/** 0..1 through the whole story, for the progress rail. */
export function storyProgress(s: StoryState): number {
  let done = 0;
  for (let i = 0; i < s.beat; i++) done += BEATS[i]?.seconds ?? 0;
  const here = BEATS[s.beat]?.seconds ?? 0;
  return Math.min(1, (done + Math.min(s.elapsed, here)) / STORY_SECONDS);
}

/** True while the story holds the controls back: every beat but the last. */
export const isLocked = (s: StoryState): boolean => s.active && s.beat < LAST_BEAT;

export function easeInOut(p: number): number {
  const x = Math.max(0, Math.min(1, p));
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/** What each beat asks of the map. The view applies it; it is pure so it can be checked. */
export interface SceneSpec {
  /** where the replay clock sits, as a fraction of the trip (null: leave it to the visitor's own play) */
  clock: number | null;
  /** which layers are forced on or off */
  layers: { network: boolean; gps: boolean; truth: boolean; route: boolean; twin: boolean; snap: boolean };
  /** draw the reverse-direction roads in the route colour, so the mistake can be revealed later */
  maskTwin: boolean;
  /** show the candidate roads around one chosen fix */
  focus: 'none' | 'fix' | 'twin';
  /** the stage rail is on screen and stepping through its rows (0..2), else null */
  stageStep: number | null;
}

export function sceneFor(beat: number, p: number): SceneSpec {
  const all = { network: true, gps: true, truth: false, route: true, twin: true, snap: false };
  switch (BEATS[beat]?.id) {
    case 'dots':
      return { clock: easeInOut(p), layers: { ...all, route: false, twin: false }, maskTwin: false, focus: 'none', stageStep: null };
    case 'roads':
      return { clock: 0.4, layers: { ...all, route: false, twin: false }, maskTwin: false, focus: 'fix', stageStep: null };
    case 'route':
      return { clock: easeInOut(p), layers: { ...all }, maskTwin: true, focus: 'none', stageStep: null };
    case 'twin':
      return { clock: 1, layers: { ...all, truth: true }, maskTwin: false, focus: 'twin', stageStep: null };
    case 'numbers':
      return { clock: 1, layers: { ...all }, maskTwin: false, focus: 'none', stageStep: Math.min(2, Math.floor(p * 3)) };
    default:
      return { clock: null, layers: { ...all, truth: true, snap: true }, maskTwin: false, focus: 'none', stageStep: null };
  }
}
