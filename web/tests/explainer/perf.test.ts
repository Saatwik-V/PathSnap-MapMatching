import { describe, expect, it } from 'vitest';
import { cachedScores, computeScores, scoreAt, SCORE_SIGMAS, type ScorePoint } from '../../src/lib/hmm';

describe('scoreboard speed and cache', () => {
  it('one noise level (24 trips, 4 methods) takes well under half a second', () => {
    const t0 = performance.now();
    scoreAt(30, 4, 6);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('computes progressively, caches, and can be cancelled', async () => {
    const seen: number[] = [];
    const done = await new Promise<ScorePoint[]>((resolve) => {
      computeScores(5, 4, (pts, d) => {
        seen.push(pts.length);
        if (d) resolve(pts);
      });
    });
    expect(done.length).toBe(SCORE_SIGMAS.length);
    expect(seen.length).toBeGreaterThan(2);
    expect(cachedScores(5, 4)).toEqual(done);
    let calls = 0;
    const cancel = computeScores(7, 3, () => calls++);
    cancel();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(0);
    expect(cachedScores(7, 3)).toBeUndefined();
  }, 20000);
});
