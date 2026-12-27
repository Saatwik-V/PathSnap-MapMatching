import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { formatRoute, parseHash, type Route } from '../lib/router';

function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}
const snapshot = (): string => window.location.hash;

/** The current hash route, and a way to move. The earlier #trip=<id> links are rewritten to #/replay/<id> without adding a history entry. */
export function useRoute(): [Route, (r: Route, opts?: { replace?: boolean }) => void] {
  const hash = useSyncExternalStore(subscribe, snapshot, () => '');
  const route = parseHash(hash);
  useEffect(() => {
    if (hash.startsWith('#trip=')) {
      const next = formatRoute(parseHash(hash));
      window.history.replaceState(null, '', next);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  }, [hash]);
  const go = useCallback((r: Route, opts?: { replace?: boolean }) => {
    const target = formatRoute(r);
    if (opts?.replace) {
      window.history.replaceState(null, '', target);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else window.location.hash = target;
  }, []);
  return [route, go];
}
