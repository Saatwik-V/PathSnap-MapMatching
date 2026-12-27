export interface ViterbiResult {
  /** delta[t][j]: log score of the best path that ends in candidate j at fix t. */
  delta: number[][];
  /** psi[t][j]: the candidate at fix t-1 that best path came from (-1 at t = 0). */
  psi: number[][];
  /** The chosen candidate index at every fix. */
  path: number[];
  /** Log of the joint probability of the best path. */
  logProb: number;
}

/**
 * The Viterbi recurrence in log space, as in hmm_viterbi/viterbi.py:
 * delta[0] = log emission; delta[t][j] = max_i (delta[t-1][i] + logTr(t, i, j)) + log emission[t][j]; then backtrack.
 * Ties keep the first candidate, like the project's `>` comparison.
 */
export function viterbi(logEm: number[][], logTr: (t: number, i: number, j: number) => number): ViterbiResult {
  const T = logEm.length;
  if (T === 0) throw new Error('viterbi needs at least one fix');
  const delta: number[][] = [];
  const psi: number[][] = [];
  delta.push([...(logEm[0] as number[])]);
  psi.push((logEm[0] as number[]).map(() => -1));
  for (let t = 1; t < T; t++) {
    const prev = delta[t - 1] as number[];
    const row: number[] = [];
    const back: number[] = [];
    (logEm[t] as number[]).forEach((le, j) => {
      let best = -Infinity;
      let arg = 0;
      prev.forEach((dv, i) => {
        const s = dv + logTr(t, i, j);
        if (s > best) {
          best = s;
          arg = i;
        }
      });
      row.push(best + le);
      back.push(arg);
    });
    delta.push(row);
    psi.push(back);
  }
  const last = delta[T - 1] as number[];
  let end = 0;
  last.forEach((v, j) => {
    if (v > (last[end] as number)) end = j;
  });
  const path = new Array<number>(T);
  path[T - 1] = end;
  for (let t = T - 1; t > 0; t--) path[t - 1] = (psi[t] as number[])[path[t] as number] as number;
  return { delta, psi, path, logProb: last[end] as number };
}
