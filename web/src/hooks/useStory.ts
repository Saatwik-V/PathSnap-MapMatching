import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { StoryRunner } from '../lib/storyRunner';
import type { StoryState } from '../lib/story';

/** One story runner for the page. React sees the coarse state; the frame-by-frame view is for the map (`runner.subscribe`). */
export function useStory(reducedMotion: boolean): { runner: StoryRunner; state: StoryState } {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const runner = useMemo(() => new StoryRunner(reducedMotion), []);
  useEffect(() => {
    runner.setReducedMotion(reducedMotion);
  }, [runner, reducedMotion]);
  useEffect(() => () => runner.dispose(), [runner]);
  const state = useSyncExternalStore(runner.subscribeCoarse, runner.getCoarse, runner.getCoarse);
  return { runner, state };
}
