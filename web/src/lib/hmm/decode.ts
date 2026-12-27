import { GraphIndex } from './graph';
import { directionFactor, emissionProb, HMM_BETA_M, HMM_SIGMA_M, MIN_PROB, transitionProb } from './model';
import { isOnRoute, TOY_NETWORK, type Arc, type Network } from './network';
import { nearestArcs, type Candidate, type Fix } from './sim';
import { viterbi } from './viterbi';

/**
 * Which route distance the transition uses.
 *  points      : between the two points on the roads (the textbook measure, and the toy's default).
 *  project     : from the END of one road to the START of the next, 0 for the same road, as in hmm_viterbi/viterbi.py.
 *  projectDir  : the project's, times a what-if direction factor. Not in the project.
 */
export type Variant = 'points' | 'project' | 'projectDir';

export interface DecodeOptions {
  k: number;
  sigma?: number;
  beta?: number;
  variant?: Variant;
}

export interface Transition {
  routeM: number;
  straightM: number;
  base: number;
  direction: number;
  prob: number;
}

export interface Decoded {
  fixes: Fix[];
  cands: Candidate[][];
  emission: number[][];
  delta: number[][];
  psi: number[][];
  /** Chosen candidate index per fix. */
  path: number[];
  logProb: number;
  /** Arc chosen per fix by the HMM, and by the nearest-road baseline. */
  hmmArcs: number[];
  nearestArcs: number[];
  /** Straight-line distance between fix t-1 and fix t (0 for t = 0). */
  straight: number[];
  options: Required<DecodeOptions>;
  /** Transition score from candidate i at fix t-1 to candidate j at fix t. */
  transition: (t: number, i: number, j: number) => Transition;
}

const indexes = new WeakMap<Network, GraphIndex>();
export function graphIndexFor(net: Network): GraphIndex {
  let g = indexes.get(net);
  if (!g) {
    g = new GraphIndex(net);
    indexes.set(net, g);
  }
  return g;
}

/** Candidates, emission, transitions and Viterbi for one noisy trip, plus the nearest-road baseline. */
export function decode(fixes: Fix[], opts: DecodeOptions, net: Network = TOY_NETWORK, known?: Candidate[][]): Decoded {
  const o: Required<DecodeOptions> = { sigma: HMM_SIGMA_M, beta: HMM_BETA_M, variant: 'points', ...opts };
  const g = graphIndexFor(net);
  const cands = known ?? fixes.map((f) => nearestArcs(net, f.x, f.y, o.k));
  const emission = cands.map((cs) => cs.map((c) => emissionProb(c.dist, o.sigma)));
  const straight = fixes.map((f, t) => (t === 0 ? 0 : Math.hypot(f.x - (fixes[t - 1] as Fix).x, f.y - (fixes[t - 1] as Fix).y)));
  const transition = (t: number, i: number, j: number): Transition => {
    const a = (cands[t - 1] as Candidate[])[i] as Candidate;
    const b = (cands[t] as Candidate[])[j] as Candidate;
    let routeM = g.arcDistance(a.arc, b.arc);
    if (o.variant === 'points') {
      const A = net.arcs[a.arc] as Arc;
      const B = net.arcs[b.arc] as Arc;
      routeM = a.arc === b.arc ? Math.abs(b.t - a.t) * A.len : routeM + (1 - a.t) * A.len + b.t * B.len;
    }
    const straightM = straight[t] as number;
    const base = transitionProb(routeM, straightM, o.beta);
    const f = fixes[t] as Fix;
    const p = fixes[t - 1] as Fix;
    const direction = o.variant === 'projectDir' ? directionFactor((net.arcs[b.arc] as Arc).heading, f.x - p.x, f.y - p.y) : 1;
    return { routeM, straightM, base, direction, prob: Math.max(base * direction, MIN_PROB) };
  };
  const logEm = emission.map((row) => row.map(Math.log));
  const r = viterbi(logEm, (t, i, j) => Math.log(transition(t, i, j).prob));
  return {
    fixes,
    cands,
    emission,
    delta: r.delta,
    psi: r.psi,
    path: r.path,
    logProb: r.logProb,
    hmmArcs: r.path.map((j, t) => ((cands[t] as Candidate[])[j] as Candidate).arc),
    nearestArcs: cands.map((cs) => (cs[0] as Candidate).arc),
    straight,
    options: o,
    transition,
  };
}

export interface Accuracy {
  /** Share of fixes whose matched road is on the true route (the project's own definition, direction counts). */
  onRoute: number;
  /** Same, but the opposite-direction twin of a route road also counts (the project's "ignoring direction"). */
  anyDirection: number;
}

export function accuracy(arcs: number[], net: Network = TOY_NETWORK): Accuracy {
  let a = 0;
  let b = 0;
  for (const id of arcs) {
    if (isOnRoute(net, id, false)) a++;
    if (isOnRoute(net, id, true)) b++;
  }
  const n = Math.max(1, arcs.length);
  return { onRoute: a / n, anyDirection: b / n };
}

/** Fixes where the matched road is the opposite-direction twin of a route road (the error the project's report analyses). */
export function twinErrors(arcs: number[], net: Network = TOY_NETWORK): number[] {
  const out: number[] = [];
  arcs.forEach((id, t) => {
    if (!isOnRoute(net, id, false) && isOnRoute(net, id, true)) out.push(t);
  });
  return out;
}
