import { advance, elapsedForCount, revealedCount, type Speed } from './replay';

/** What React sees: updated at most ten times a second while playing, and at once on any user action. */
export interface CoarseState {
  t: number;
  shown: number;
  playing: boolean;
  speed: Speed;
}

const COARSE_MS = 100;

/**
 * The replay clock as a small store. The canvas subscribes to every frame; React subscribes to a coarse copy, so a 60 fps
 * replay does not re-render the page. Time is trip seconds from the first shown fix. The engine never starts by itself.
 */
export class ReplayEngine {
  readonly times: Float64Array;
  readonly span: number;
  readonly count: number;
  private reduced: boolean;
  private time: number;
  private isPlaying = false;
  private rate: Speed = 1;
  private frame = 0;
  private fine = new Set<() => void>();
  private coarseSubs = new Set<() => void>();
  private coarse: CoarseState;
  private lastCoarse = 0;

  constructor(times: Float64Array, span: number, reducedMotion = false) {
    this.times = times;
    this.span = span;
    this.count = times.length;
    this.reduced = reducedMotion;
    this.time = span; // opens fully revealed
    this.coarse = this.makeCoarse();
  }

  get t(): number {
    return this.time;
  }
  get playing(): boolean {
    return this.isPlaying;
  }
  get speed(): Speed {
    return this.rate;
  }
  get shown(): number {
    return revealedCount(this.times, this.time);
  }
  get atEnd(): boolean {
    return this.time >= this.span;
  }

  private makeCoarse(): CoarseState {
    return { t: this.time, shown: this.shown, playing: this.isPlaying, speed: this.rate };
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
  }

  /** Subscribe to every change, including every animation frame. */
  subscribe = (fn: () => void): (() => void) => {
    this.fine.add(fn);
    return () => this.fine.delete(fn);
  };

  /** For React's useSyncExternalStore. */
  subscribeCoarse = (fn: () => void): (() => void) => {
    this.coarseSubs.add(fn);
    return () => this.coarseSubs.delete(fn);
  };
  getCoarse = (): CoarseState => this.coarse;

  private emit(immediate: boolean): void {
    for (const fn of this.fine) fn();
    const now = performance.now();
    if (immediate || !this.isPlaying || now - this.lastCoarse >= (this.reduced ? 250 : COARSE_MS)) {
      this.lastCoarse = now;
      this.coarse = this.makeCoarse();
      for (const fn of this.coarseSubs) fn();
    }
  }

  play(): void {
    if (this.isPlaying || this.count === 0) return;
    if (this.time >= this.span) this.time = 0; // playing at the end restarts
    this.isPlaying = true;
    let last = performance.now();
    const tick = (now: number) => {
      const step = advance(this.time, now - last, this.rate, this.span);
      last = now;
      this.time = step.elapsed;
      if (step.done) {
        this.isPlaying = false;
        this.frame = 0;
        this.emit(true);
        return;
      }
      this.emit(false);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
    this.emit(true);
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.emit(true);
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  /** Jump to trip time t (clamped). Pauses. */
  seek(t: number): void {
    const was = this.isPlaying;
    if (was) {
      this.isPlaying = false;
      cancelAnimationFrame(this.frame);
    }
    this.time = Math.max(0, Math.min(this.span, t));
    this.emit(true);
  }

  /** Jump so that exactly n fixes have been passed (1..count). Pauses. */
  seekFix(n: number): void {
    if (this.count === 0) return;
    const k = Math.max(1, Math.min(this.count, Math.round(n)));
    this.seek(elapsedForCount(this.times, k));
  }

  /** Move by whole fixes. Pauses. */
  step(delta: number): void {
    // revealedCount counts every fix sharing a time, so stepping forward from n lands on the time of fix n + delta.
    this.seekFix(this.shown + delta);
  }

  setSpeed(s: Speed): void {
    this.rate = s;
    this.emit(true);
  }

  dispose(): void {
    this.isPlaying = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}
