import { useCallback, useReducer } from 'react';
import { GUIDE_CLOSED, GUIDE_STEPS, guideReducer, type GuideState } from '../lib/guide';
import { readGuide, writeGuide } from '../lib/storage';

/**
 * The coach tour. Leaving it by Skip or by finishing marks it done for good; leaving it any other way (Escape, the close button) keeps the
 * step, so "Guide" can offer to pick up where the visitor left off.
 */
export function useGuide() {
  const [state, dispatch] = useReducer(guideReducer, GUIDE_CLOSED as GuideState);
  const open = useCallback((at?: number) => dispatch({ type: 'open', at }), []);
  const next = useCallback(() => {
    if (state.open && state.at >= GUIDE_STEPS.length - 1) writeGuide({ done: true, at: 0 });
    dispatch({ type: 'next' });
  }, [state]);
  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const skip = useCallback(() => {
    writeGuide({ done: true, at: 0 });
    dispatch({ type: 'close' });
  }, []);
  const pause = useCallback(() => {
    if (state.open) writeGuide({ done: false, at: state.at });
    dispatch({ type: 'close' });
  }, [state]);
  /** where to start when the visitor presses Guide: the saved step if they left midway, else the beginning */
  const resumeAt = useCallback((): number => {
    const g = readGuide();
    return !g.done && g.at > 0 && g.at < GUIDE_STEPS.length ? g.at : 0;
  }, []);
  return { state, open, next, back, skip, pause, resumeAt };
}
