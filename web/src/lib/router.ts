export type Route = { view: 'story' } | { view: 'replay'; trip: string | null } | { view: 'compare' } | { view: 'how' } | { view: 'method' } | { view: 'system' };
export type View = Route['view'];

const ID = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * Hash routes: the bare address (or #/story) is the Story page; #/replay/<trip> is the map; then #/compare, #/how, #/method, #/system.
 * The earlier deep link #trip=<id> still opens that trip on the map. Anything unknown falls back to the map, so a stale or hand-typed
 * link never shows a blank page.
 */
export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  if (h.startsWith('trip=')) {
    const id = safeDecode(h.slice(5));
    return { view: 'replay', trip: id && ID.test(id) ? id : null };
  }
  const parts = h.split('?')[0]!.split('/').filter(Boolean);
  if (h === '' || h === '/') return { view: 'story' };
  switch (parts[0]) {
    case 'story':
      return { view: 'story' };
    case 'compare':
      return { view: 'compare' };
    case 'how':
      return { view: 'how' };
    case 'method':
      return { view: 'method' };
    case 'system':
      return { view: 'system' };
    case 'replay': {
      const id = parts[1] ? safeDecode(parts[1]) : null;
      return { view: 'replay', trip: id && ID.test(id) ? id : null };
    }
    default:
      return { view: 'replay', trip: null };
  }
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

export function formatRoute(r: Route): string {
  switch (r.view) {
    case 'replay':
      return r.trip ? `#/replay/${encodeURIComponent(r.trip)}` : '#/replay';
    default:
      return `#/${r.view}`;
  }
}

export const VIEW_TITLES: Record<View, string> = {
  story: 'Story',
  replay: 'Map',
  compare: 'Compare',
  how: 'How it works',
  method: 'Method',
  system: 'System',
};
