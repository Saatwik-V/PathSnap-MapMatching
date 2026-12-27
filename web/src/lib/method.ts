/**
 * The pipeline stages for the Method page, with what each does, its settings and the evidence for it. Every figure here is taken from a
 * document in this repository; `source` names it. tests/method.test.ts checks the figures against the replay data files, so a number
 * cannot drift from the data without a test failing.
 */
export type StageId = 'gps' | 'candidates' | 'features' | 'classifier' | 'hmm' | 'repair' | 'route';

export interface Evidence {
  text: string;
  /** the document in the repository the statement comes from */
  source: string;
}

export interface MethodStage {
  id: StageId;
  name: string;
  short: string;
  does: string;
  params: { label: string; value: string }[];
  evidence: Evidence[];
}

export const STAGES: MethodStage[] = [
  {
    id: 'gps',
    name: 'GPS points',
    short: 'lon, lat, time',
    does: 'The input is one trip: a track of GPS fixes (longitude, latitude, time) and the road graph of that region, with nodes and one-way arcs. A two-way street is two arcs.',
    params: [{ label: 'Input', value: 'track, nodes, arcs' }],
    evidence: [
      { text: 'GPS error is tens of metres, roads are dense, and the two directions of one street are two almost identical arcs. That is what makes it hard.', source: 'docs/05-interview-guide.md' },
      { text: 'Each trip has its own graph, with up to 300,000 arcs.', source: 'docs/05-interview-guide.md' },
    ],
  },
  {
    id: 'candidates',
    name: 'Candidate roads',
    short: 'KD-tree, K = 10',
    does: 'For each GPS fix, a KD-tree over the midpoints of all arcs returns the 10 nearest arcs. Those are the only roads that fix can be matched to.',
    params: [
      { label: 'K', value: '10 nearest arcs per fix' },
      { label: 'Index', value: 'KD-tree over arc midpoints' },
    ],
    evidence: [
      { text: 'K = 10 gave a meaningfully higher continuity ceiling than K = 5, so it is used by both the classifier and the decoder.', source: 'results/PHASE2_SUMMARY.md' },
      { text: 'The ceiling: 0.4% to 5.2% of points have no true road among their 10 candidates (mean over trips 2.2%). A very long road can be missed because only its midpoint is indexed.', source: 'docs/06-methodology-audit.md' },
    ],
  },
  {
    id: 'features',
    name: 'Twelve features',
    short: 'distance, heading, speed',
    does: 'Each candidate gets 12 numbers: perpendicular distance, position along the arc, heading error and its cosine, arc length, distance to each end, speed, time gap, candidate rank, and two derived terms.',
    params: [{ label: 'Features', value: '12 (6 geometric, 6 kinematic or derived)' }],
    evidence: [
      { text: 'Heading and speed are what separate a road from its opposite-direction twin, but the classifier still gets it wrong sometimes.', source: 'docs/05-interview-guide.md' },
      { text: 'Going from 6 to 12 features did not help every model in cross-validation, but the tuned model scored 84.99% Top-1 on the student-test trips against 82.69% with 6 features.', source: 'results/PHASE2_SUMMARY.md' },
    ],
  },
  {
    id: 'classifier',
    name: 'Classifier',
    short: 'HistGradientBoosting',
    does: 'A gradient-boosted classifier scores each candidate: how likely is it that this arc is on the true route? The label is set membership, "somewhere on the route", not "the right arc at the right time".',
    params: [
      { label: 'Model', value: 'HistGradientBoosting, tuned with Optuna (30 trials, seed 42)' },
      { label: 'Compared', value: 'five families under trip-grouped cross-validation' },
    ],
    evidence: [
      { text: 'All five families land within 0.04 macro F1. HistGradientBoosting is 0.0044 behind the neural network and trains about 19 times faster, which made a 30-trial search practical.', source: 'docs/results/headline-numbers.md' },
      { text: 'Tuning gave a small gain: cross-validation macro F1 0.7908 to 0.7970, student-test Top-1 84.88% to 84.99%.', source: 'results/PHASE2_SUMMARY.md' },
      { text: 'Isotonic calibration improved log loss but not accuracy and made the model about 60 times larger, so it was not adopted.', source: 'docs/05-interview-guide.md' },
    ],
  },
  {
    id: 'hmm',
    name: 'HMM and Viterbi',
    short: 'sigma 25 m, beta 50 m',
    does: 'The hidden state is the candidate arc. Emission is the classifier probability times a Gaussian in distance. Transition is how close the driven graph distance is to the straight-line distance between the two fixes. Viterbi picks the most probable sequence, working in log space.',
    params: [
      { label: 'sigma', value: '25 m (emission spread)' },
      { label: 'beta', value: '50 m (transition scale)' },
      { label: 'Cutoff', value: '400 m search radius; no path inside it floors the transition at 1e-6' },
    ],
    evidence: [
      { text: 'Pointwise accuracy rises from 86.3% for the classifier alone to 88.9%, better on 10 of 10 trips (+2.5 points on average, bootstrap interval +1.7 to +3.4).', source: 'docs/results/headline-numbers.md' },
      { text: 'sigma and beta were picked from a 4 by 5 grid on the same ten trips. The grid is flat: all 20 settings give 86.9% to 88.9%. So 88.9% is a development result.', source: 'docs/06-methodology-audit.md' },
    ],
  },
  {
    id: 'repair',
    name: 'Connectivity repair',
    short: 'shortest-path bridges',
    does: 'Where two consecutive chosen arcs do not join, the decoder splices in the real shortest path between them, if one exists within the cutoff. Which road each point was matched to does not change.',
    params: [{ label: 'Cutoff', value: '400 m; beyond it the gap is left as it is' }],
    evidence: [
      { text: 'Continuity rises from 90.4% to 99.0%: 1,639 gaps repaired, 64 left because they were beyond 400 m.', source: 'docs/results/headline-numbers.md' },
      { text: 'That 99.0% is connected by construction. A route can be completely connected and wrong, so continuity is never presented as correctness.', source: 'docs/05-interview-guide.md' },
    ],
  },
  {
    id: 'route',
    name: 'Matched route',
    short: 'a connected list of arcs',
    does: 'The output is a list of arc ids forming a connected route. The replay page draws these saved routes. It does not run any of the stages above.',
    params: [{ label: 'Output', value: 'ordered, directed road arcs' }],
    evidence: [
      { text: 'The main remaining error is direction: about 40% of the wrong points sit on the opposite-direction twin of a true road, so the route stays connected while the car appears to drive the wrong way.', source: 'docs/06-methodology-audit.md' },
      { text: 'Accuracy counts a point as right when its road is anywhere on the true route, which is a lenient proxy.', source: 'docs/06-methodology-audit.md' },
    ],
  },
];

export interface TeamRow {
  who: string;
  did: string;
}

/** What was built by whom, exactly as docs/05-interview-guide.md and the README state it. Nothing is added to it. */
export const TEAM: TeamRow[] = [
  { who: 'Saatwik', did: 'ML architecture, model comparison and tuning, and the HMM and Viterbi decoder.' },
  { who: 'Vikas Jadar', did: 'Dataset audit, candidate generation, the feature pipeline and EDA.' },
  { who: 'Vikas Aihole', did: 'FastAPI backend, two-laptop deployment and report coordination.' },
  { who: 'Uttam', did: 'Streamlit evaluator interface and Folium maps.' },
];

export const LIMITS: string[] = [
  'The accuracy metric is lenient: a point is right when its road is anywhere on the true route, so timing errors are invisible. The 88.9% is an optimistic proxy.',
  'Only ten student-test trips, and the HMM settings were chosen on them. The mean accuracy has a 95% interval of about 85% to 92%, and single trips range from 76% to 97%.',
  'The ten evaluator trips were looked at in a dry run, so they are not a blind test either.',
  'Candidates come from arc midpoints, so a very long road can be missed. The ceiling is set before the classifier sees anything.',
  'One dataset, no test on other cities or sampling rates. Training trips come from many countries; the student-test regions are not documented.',
  'This site replays saved results. It cannot match a new trip, because the course dataset the model needs is not published.',
];

export const FUTURE: string[] = [
  'Direction-aware decoding: a heading- and speed-aware transition term, or a state that includes the direction of travel. This targets the main error. It needs the course dataset to retrain and test, which this repository does not have.',
  'A time-aligned label and metric, with an edit-distance style comparison of arc sequences, so timing counts.',
  'An exact segment index for candidates instead of arc midpoints.',
  'More held-out trips, reported with confidence intervals, and a hold-out kept apart from the choice of sigma and beta.',
];
