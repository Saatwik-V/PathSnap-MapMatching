import type { StageDef } from '../hooks/useStages';

/** The trip the story opens on: its best stretch shows the HMM recovering readings the classifier got wrong. */
export const STORY_TRIP = '00000076';

export const STAGES: readonly StageDef[] = [
  { id: 'dots', label: 'The dots' },
  { id: 'roads', label: 'Nearby roads' },
  { id: 'classifier', label: 'One dot at a time' },
  { id: 'hmm', label: 'The whole trip' },
  { id: 'repair', label: 'Joined up' },
  { id: 'scores', label: 'The scores' },
];
