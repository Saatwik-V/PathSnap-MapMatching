import type { Accuracy, Decoded, Drive, Fix, Network, Repair, Variant } from '../lib/hmm';

export type StepId = 'start' | 'candidates' | 'transitions' | 'viterbi' | 'repair' | 'twin';

export const STEPS: { id: StepId; short: string; title: string }[] = [
  { id: 'start', short: 'Start', title: 'Start here' },
  { id: 'candidates', short: 'Candidates', title: 'Step 1: Candidates' },
  { id: 'transitions', short: 'Transitions', title: 'Step 2: Transitions' },
  { id: 'viterbi', short: 'Viterbi', title: 'Step 3: Viterbi' },
  { id: 'repair', short: 'Repair', title: 'Step 4: Repair' },
  { id: 'twin', short: 'Direction', title: 'Step 5: The direction twin' },
];

export const VARIANT_LABEL: Record<Variant, string> = {
  points: 'distance between the two points on the roads (textbook)',
  project: "end of one road to start of the next (the project's code)",
  projectDir: "the project's distance plus a direction term (what-if, not in the project)",
};

export interface Params {
  sigma: number;
  gap: number;
  seed: number;
  k: number;
  variant: Variant;
}

export interface Model {
  net: Network;
  drive: Drive;
  params: Params;
  fixes: Fix[];
  dec: Decoded;
  acc: { nearest: Accuracy; hmm: Accuracy };
  repair: Repair;
}

export const WORLD = { x: -58, y: -34, w: 712, h: 486 } as const;
export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}
