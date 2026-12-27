import { useEffect, useState } from 'react';
import { isAbort } from '../lib/api';

export type Loadable<T> =
  | { status: 'loading'; data: T | null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: T | null; error: Error };

interface Settled<T> {
  key: string | null;
  retry: number;
  data: T | null;
  error: Error | null;
}

/**
 * Runs `load` with an AbortSignal when `key` changes and aborts it when `key` changes again or the component unmounts.
 * While a new key loads, the previous data stays available so the screen does not jump. `peek` answers from an
 * in-memory cache; it still resolves through a promise so state is only ever set from a callback.
 */
export function useAsync<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  peek?: (key: string) => T | undefined,
  retry = 0,
): Loadable<T> {
  const [settled, setSettled] = useState<Settled<T>>({ key: null, retry: 0, data: null, error: null });

  useEffect(() => {
    if (key === null) return;
    const ctrl = new AbortController();
    const cached = peek?.(key);
    const run: Promise<T> = cached !== undefined ? Promise.resolve(cached) : load(ctrl.signal);
    run.then(
      (data) => {
        if (!ctrl.signal.aborted) setSettled({ key, retry, data, error: null });
      },
      (err: unknown) => {
        if (ctrl.signal.aborted || isAbort(err)) return;
        setSettled((s) => ({ key, retry, data: s.data, error: err instanceof Error ? err : new Error(String(err)) }));
      },
    );
    return () => ctrl.abort();
    // `load` and `peek` are stable for the life of the app (they close over one api object).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retry]);

  if (key !== null && settled.key === key && settled.retry === retry) {
    if (settled.error) return { status: 'error', data: settled.data, error: settled.error };
    if (settled.data !== null) return { status: 'ready', data: settled.data, error: null };
  }
  return { status: 'loading', data: settled.data, error: null };
}
