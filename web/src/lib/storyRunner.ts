import { IDLE_STORY, storyReducer, type StoryAction, type StoryState } from './story';

/**
 * Runs the story state machine against the clock. Like the replay engine it keeps two views: every animation frame goes to `subscribe`
 * (the map and the replay clock), while React hears from `subscribeCoarse` only when the beat, the pause state or the active flag
 * changes, or about ten times a second for the progress rail. Nothing runs while the story is idle, paused or motion is reduced.
 */
export class StoryRunner {
  private state: StoryState = IDLE_STORY;
  private coarse: StoryState = IDLE_STORY;
  private reduced: boolean;
  private frame = 0;
  private last = 0;
  private lastCoarseAt = 0;
  private fine = new Set<() => void>();
  private coarseSubs = new Set<() => void>();

  constructor(reducedMotion = false) {
    this.reduced = reducedMotion;
  }

  get current(): StoryState {
    return this.state;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.fine.add(fn);
    return () => this.fine.delete(fn);
  };
  subscribeCoarse = (fn: () => void): (() => void) => {
    this.coarseSubs.add(fn);
    return () => this.coarseSubs.delete(fn);
  };
  getCoarse = (): StoryState => this.coarse;

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
    this.sync();
  }

  dispatch(action: StoryAction): void {
    const before = this.state;
    // With reduced motion nothing advances by itself, so a story starts paused on its first beat and moves only on Next.
    const a: StoryAction = action.type === 'start' && this.reduced ? { type: 'start', paused: true } : action;
    this.state = storyReducer(before, a);
    if (this.state === before) return;
    const structural = before.active !== this.state.active || before.beat !== this.state.beat || before.paused !== this.state.paused;
    this.emit(structural);
    this.sync();
  }

  private emit(immediate: boolean): void {
    for (const fn of this.fine) fn();
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (immediate || now - this.lastCoarseAt >= 100) {
      this.lastCoarseAt = now;
      this.coarse = this.state;
      for (const fn of this.coarseSubs) fn();
    }
  }

  /** Start or stop the frame loop to match the state. */
  private sync(): void {
    const want = this.state.active && !this.state.paused && !this.reduced;
    if (want && !this.frame) {
      this.last = performance.now();
      const loop = (now: number) => {
        const dt = Math.min(0.25, (now - this.last) / 1000);
        this.last = now;
        this.frame = 0;
        this.dispatch({ type: 'tick', dt });
        if (this.state.active && !this.state.paused && !this.reduced && !this.frame) this.frame = requestAnimationFrame(loop);
      };
      this.frame = requestAnimationFrame(loop);
    } else if (!want && this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  dispose(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.fine.clear();
    this.coarseSubs.clear();
  }
}
