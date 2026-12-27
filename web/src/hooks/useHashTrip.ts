import { useCallback, useEffect, useState } from 'react';

const PREFIX = '#trip=';

function read(): string | null {
  const h = typeof window === 'undefined' ? '' : window.location.hash;
  if (!h.startsWith(PREFIX)) return null;
  const id = decodeURIComponent(h.slice(PREFIX.length));
  return /^[A-Za-z0-9_-]{1,32}$/.test(id) ? id : null;
}

/** The selected trip id lives in the URL hash, so a link opens a given trip and Back steps through selections. */
export function useHashTrip(): [string | null, (id: string) => void] {
  const [id, setId] = useState<string | null>(read);
  useEffect(() => {
    const on = () => setId(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const set = useCallback((next: string) => {
    window.location.hash = `${PREFIX.slice(1)}${encodeURIComponent(next)}`;
  }, []);
  return [id, set];
}
