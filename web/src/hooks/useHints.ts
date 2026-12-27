import { useCallback, useState } from 'react';
import { readHints, writeHints } from '../lib/storage';

export type HintId = 'stages' | 'trips' | 'map' | 'split' | 'layers';

/** Which controls the visitor has already used. A control that has not been used wears a pulsing dot. */
export function useHints(): { used: ReadonlySet<string>; markUsed: (id: HintId) => void } {
  const [used, setUsed] = useState<ReadonlySet<string>>(() => new Set(readHints()));
  const markUsed = useCallback((id: HintId) => {
    setUsed((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev).add(id);
      writeHints([...next]);
      return next;
    });
  }, []);
  return { used, markUsed };
}
