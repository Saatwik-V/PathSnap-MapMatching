import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ReplayEngine, type CoarseState } from '../lib/engine';

const NO_TIMES = new Float64Array(0);

/** One replay clock per trip. It opens fully revealed and paused, and is paused again when the trip changes or the view closes. */
export function useEngine(times: Float64Array | null, span: number, tripKey: string, reducedMotion: boolean): ReplayEngine {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const engine = useMemo(() => new ReplayEngine(times ?? NO_TIMES, span, reducedMotion), [tripKey, times, span]);
  useEffect(() => {
    engine.setReducedMotion(reducedMotion);
  }, [engine, reducedMotion]);
  useEffect(() => () => engine.dispose(), [engine]);
  return engine;
}

/** The engine's coarse state for React: a new value at most ten times a second while playing, at once on any user action. */
export function useEngineState(engine: ReplayEngine): CoarseState {
  return useSyncExternalStore(engine.subscribeCoarse, engine.getCoarse, engine.getCoarse);
}
