import { useCallback, useEffect, useState } from 'react';
import type { Api } from '../lib/api';
import { isAbort } from '../lib/api';
import { CHECKING, type HealthState } from '../lib/health';

const EVERY_MS = 60_000;

/**
 * The live state of the replay API: checked when the page opens, again every minute while the tab is visible, and on demand.
 * Each check is one small GET to /api/health. `check` returns when the answer is in, so a button can say "Checking" meanwhile.
 */
export function useHealth(api: Api): { state: HealthState; check: () => Promise<void>; busy: boolean } {
  const [state, setState] = useState<HealthState>(CHECKING);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    try {
      setState(await api.checkHealth());
    } catch (e) {
      if (!isAbort(e)) throw e;
    } finally {
      setBusy(false);
    }
  }, [api]);

  useEffect(() => {
    const ctrl = new AbortController();
    const run = () => {
      api.checkHealth(ctrl.signal).then(
        (s) => {
          if (!ctrl.signal.aborted) setState(s);
        },
        () => undefined,
      );
    };
    run();
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') run();
    }, EVERY_MS);
    return () => {
      ctrl.abort();
      window.clearInterval(id);
    };
  }, [api]);

  return { state, check, busy };
}
