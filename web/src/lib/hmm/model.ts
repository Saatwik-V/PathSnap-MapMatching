/**
 * The three scores of the HMM. emission and transition follow hmm_viterbi/viterbi.py; the direction factor does NOT
 * exist in the project (it is the "direction-aware transition" listed there as the next improvement).
 */

/** Same floor as the project: log() never sees 0, and it is the transition score when no path exists. */
export const MIN_PROB = 1e-6;

/** The project's HMM settings (pathsnap_config.py). */
export const HMM_SIGMA_M = 25;
export const HMM_BETA_M = 50;
/** The project keeps 10 candidates per fix. The toy defaults to fewer so the trellis stays readable. */
export const REAL_K = 10;

/**
 * Toy emission: how well a road fits a fix from distance alone, exp(-d^2 / (2 sigma^2)).
 * The project multiplies this by a classifier probability (P the road is on the route, from 12 features); the toy has no classifier.
 */
export function emissionProb(distM: number, sigma: number = HMM_SIGMA_M): number {
  return Math.max(Math.exp(-(distM * distM) / (2 * sigma * sigma)), MIN_PROB);
}

/**
 * Transition score between a road at one fix and a road at the next: exp(-|route distance - straight-line distance| / beta).
 * `routeM` is measured from the end of the first road to the start of the second (0 when they are the same or touch), and
 * is Infinity when no path exists within the cutoff.
 */
export function transitionProb(routeM: number, straightM: number, beta: number = HMM_BETA_M): number {
  if (!Number.isFinite(routeM)) return MIN_PROB;
  return Math.max(Math.exp(-Math.abs(routeM - straightM) / beta), MIN_PROB);
}

/** How strongly a road pointing against the motion is penalised in the what-if decoder: cos = -1 gives exp(-2 * 2) = 0.018. */
export const DIRECTION_OMEGA = 2;
/** Below this many metres of movement between fixes the direction of motion is just noise, so no penalty is applied. */
export const MIN_MOTION_M = 3;

/** What-if direction term: 1 when the road points along the motion between two fixes, small when it points against it. */
export function directionFactor(arcHeading: number, motionX: number, motionY: number, omega: number = DIRECTION_OMEGA): number {
  const m = Math.hypot(motionX, motionY);
  if (m < MIN_MOTION_M) return 1;
  const cos = (Math.cos(arcHeading) * motionX + Math.sin(arcHeading) * motionY) / m;
  return Math.max(Math.exp(-omega * (1 - cos)), MIN_PROB);
}
