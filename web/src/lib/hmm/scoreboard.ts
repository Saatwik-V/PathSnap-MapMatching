import { accuracy, decode, type Variant } from './decode';
import { mixSeed } from './prng';
import { makeDrive, makeFixes, nearestArcs, noiseFor, type Drive, type Fix } from './sim';
import { TOY_NETWORK } from './network';

/** Noise levels the scoreboard samples, in metres. */
export const SCORE_SIGMAS: readonly number[] = Array.from({ length: 21 }, (_, i) => i * 5);
export const SCORE_RUNS = 24;

export interface ScorePoint {
  sigma: number;
  /** Mean over the runs, each a fraction 0..1. */
  nearest: Rate;
  points: Rate;
  project: Rate;
  projectDir: Rate;
}
/** `strict`: the matched road must be on the route, direction included. `road`: its opposite-direction twin also counts. */
export interface Rate {
  strict: number;
  road: number;
}

let drive: Drive | null = null;
const noises = new Map<number, Float64Array>();
function seedList(): number[] {
  return Array.from({ length: SCORE_RUNS }, (_, i) => mixSeed(2027, i));
}

export const VARIANTS: readonly Variant[] = ['points', 'project', 'projectDir'];

/** The scoreboard at one noise level: SCORE_RUNS seeded trips, nearest road vs the three decoder variants. */
export function scoreAt(sigma: number, gap: number, k: number): ScorePoint {
  drive ??= makeDrive(TOY_NETWORK);
  const zero = (): Rate => ({ strict: 0, road: 0 });
  const p: ScorePoint = { sigma, nearest: zero(), points: zero(), project: zero(), projectDir: zero() };
  for (const seed of seedList()) {
    let noise = noises.get(seed);
    if (!noise) {
      noise = noiseFor(seed, drive.seconds);
      noises.set(seed, noise);
    }
    const fixes: Fix[] = makeFixes(drive, noise, sigma, gap);
    const cands = fixes.map((f) => nearestArcs(TOY_NETWORK, f.x, f.y, k));
    const add = (r: Rate, arcs: number[]) => {
      const a = accuracy(arcs);
      r.strict += a.onRoute;
      r.road += a.anyDirection;
    };
    add(p.nearest, cands.map((c) => (c[0] as { arc: number }).arc));
    for (const v of VARIANTS) add(p[v], decode(fixes, { k, variant: v }, TOY_NETWORK, cands).hmmArcs);
  }
  for (const r of [p.nearest, p.points, p.project, p.projectDir]) {
    r.strict /= SCORE_RUNS;
    r.road /= SCORE_RUNS;
  }
  return p;
}

const cache = new Map<string, ScorePoint[]>();
const cacheKey = (gap: number, k: number) => `${gap}|${k}`;

export function cachedScores(gap: number, k: number): ScorePoint[] | undefined {
  const c = cache.get(cacheKey(gap, k));
  return c && c.length === SCORE_SIGMAS.length ? c : undefined;
}

/**
 * Computes the whole sweep for one (gap, K) a few noise levels at a time, yielding to the browser between chunks, and
 * caches the result. `onProgress` gets the points so far. Returns a cancel function.
 */
export function computeScores(gap: number, k: number, onProgress: (points: ScorePoint[], done: boolean) => void): () => void {
  const hit = cachedScores(gap, k);
  if (hit) {
    onProgress(hit, true);
    return () => {};
  }
  let cancelled = false;
  const points: ScorePoint[] = [];
  const step = () => {
    if (cancelled) return;
    const end = Math.min(SCORE_SIGMAS.length, points.length + 3);
    while (points.length < end) points.push(scoreAt(SCORE_SIGMAS[points.length] as number, gap, k));
    const done = points.length === SCORE_SIGMAS.length;
    if (done) cache.set(cacheKey(gap, k), points);
    onProgress([...points], done);
    if (!done) setTimeout(step, 0);
  };
  setTimeout(step, 0);
  return () => {
    cancelled = true;
  };
}
