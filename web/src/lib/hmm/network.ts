/**
 * The toy road network. Units are metres in screen orientation (x right, y down), so what the SVG draws is what the
 * maths sees. It is a small street grid, one diagonal, and a dual carriageway: two one-way roads 26 m apart that run in
 * opposite directions. Every ordinary street is two directed arcs (one per direction) that share both end nodes, which
 * is how the real course data describes a street. It is not a map of anywhere.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Arc {
  id: number;
  u: number;
  v: number;
  /** Geometry used for distance and drawing: the centre line moved 5 m to the left of travel on two-way streets. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Centre-line length in metres; this is what routing adds up. */
  len: number;
  /** The opposite-direction counterpart of this arc, or -1. */
  twin: number;
  /** Direction of travel in radians, atan2(dy, dx) with y down. */
  heading: number;
  twoWay: boolean;
}

export interface Network {
  nodes: Pt[];
  arcs: Arc[];
  out: number[][];
  byEnds: Map<number, number>;
  /** The arcs the toy trip drives, in order. */
  route: number[];
  routeSet: Set<number>;
  /** The dual carriageway, eastbound and westbound pieces. */
  dual: { east: number[]; west: number[] };
  width: number;
  height: number;
}

export const LANE_OFFSET_M = 5;
export const MAX_PIECE_M = 75;

type P2 = [number, number];

function buildNetwork(): Network {
  const nodes: Pt[] = [];
  const ids = new Map<string, number>();
  const arcs: Arc[] = [];
  const nid = (x: number, y: number): number => {
    const k = `${x.toFixed(2)},${y.toFixed(2)}`;
    let i = ids.get(k);
    if (i === undefined) {
      i = nodes.length;
      nodes.push({ x, y });
      ids.set(k, i);
    }
    return i;
  };
  const add = (u: number, v: number, lane: number, twoWay: boolean): number => {
    const a = nodes[u] as Pt;
    const b = nodes[v] as Pt;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    // Left of the direction of travel, with y pointing down, is (dy, -dx) / len.
    const ox = (lane * dy) / len;
    const oy = (-lane * dx) / len;
    arcs.push({ id: arcs.length, u, v, ax: a.x + ox, ay: a.y + oy, bx: b.x + ox, by: b.y + oy, len, twin: -1, heading: Math.atan2(dy, dx), twoWay });
    return arcs.length - 1;
  };
  /** Splits a polyline into pieces of at most MAX_PIECE_M and adds them; returns the forward arcs. */
  const road = (pts: P2[], twoWay: boolean): number[] => {
    const chain: number[] = [nid(...(pts[0] as P2))];
    for (let s = 1; s < pts.length; s++) {
      const [x0, y0] = pts[s - 1] as P2;
      const [x1, y1] = pts[s] as P2;
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / MAX_PIECE_M);
      for (let k = 1; k <= n; k++) chain.push(k === n ? nid(x1, y1) : nid(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n));
    }
    const fwd: number[] = [];
    for (let i = 0; i + 1 < chain.length; i++) {
      const f = add(chain[i] as number, chain[i + 1] as number, twoWay ? LANE_OFFSET_M : 0, twoWay);
      fwd.push(f);
      if (twoWay) {
        const b = add(chain[i + 1] as number, chain[i] as number, LANE_OFFSET_M, true);
        (arcs[f] as Arc).twin = b;
        (arcs[b] as Arc).twin = f;
      }
    }
    return fwd;
  };

  const xs = [0, 150, 300, 450, 600];
  for (const y of [0, 130, 390]) road(xs.map((x): P2 => [x, y]), true);
  road([[0, 260], [150, 260]], true);
  road([[450, 260], [600, 260]], true);
  for (const x of xs) road([[x, 0], [x, 130]], true);
  for (const x of [0, 150, 450, 600]) {
    road([[x, 130], [x, 260]], true);
    road([[x, 260], [x, 390]], true);
  }
  road([[450, 130], [600, 260]], true);
  // Dual carriageway between (150, 260) and (450, 260): eastbound on the north side, westbound on the south side.
  const east = road([[150, 260], [205, 247], [395, 247], [450, 260]], false);
  const west = road([[450, 260], [395, 273], [205, 273], [150, 260]], false);
  east.forEach((e, i) => {
    const w = west[west.length - 1 - i] as number;
    (arcs[e] as Arc).twin = w;
    (arcs[w] as Arc).twin = e;
  });

  const out: number[][] = nodes.map(() => []);
  const byEnds = new Map<number, number>();
  for (const a of arcs) {
    (out[a.u] as number[]).push(a.id);
    byEnds.set(a.u * nodes.length + a.v, a.id);
  }
  const net: Network = { nodes, arcs, out, byEnds, route: [], routeSet: new Set(), dual: { east, west }, width: 600, height: 390 };
  net.route = driveRouteArcs(net);
  net.routeSet = new Set(net.route);
  return net;
}

/** Waypoints of the toy trip. The route between them is the shortest directed path, so it uses the eastbound carriageway. */
const WAYPOINTS: P2[] = [[0, 130], [150, 130], [150, 260], [450, 260], [600, 260], [450, 130], [450, 0], [600, 0]];

function driveRouteArcs(net: Network): number[] {
  const route: number[] = [];
  const node = (p: P2) => net.nodes.findIndex((n) => Math.abs(n.x - p[0]) < 0.01 && Math.abs(n.y - p[1]) < 0.01);
  for (let i = 0; i + 1 < WAYPOINTS.length; i++) {
    const src = node(WAYPOINTS[i] as P2);
    const dst = node(WAYPOINTS[i + 1] as P2);
    const dist = new Float64Array(net.nodes.length).fill(Infinity);
    const prev = new Int32Array(net.nodes.length).fill(-1);
    const done = new Uint8Array(net.nodes.length);
    dist[src] = 0;
    for (;;) {
      let best = -1;
      for (let n = 0; n < dist.length; n++) if (!done[n] && (dist[n] as number) < Infinity && (best < 0 || (dist[n] as number) < (dist[best] as number))) best = n;
      if (best < 0 || best === dst) break;
      done[best] = 1;
      for (const id of net.out[best] as number[]) {
        const a = net.arcs[id] as Arc;
        const nd = (dist[best] as number) + a.len;
        if (nd < (dist[a.v] as number)) {
          dist[a.v] = nd;
          prev[a.v] = id;
        }
      }
    }
    const seg: number[] = [];
    for (let n = dst; n !== src; n = (net.arcs[prev[n] as number] as Arc).u) seg.push(prev[n] as number);
    route.push(...seg.reverse());
  }
  return route;
}

export const TOY_NETWORK: Network = buildNetwork();

/** Distance in metres from (px, py) to an arc's drawn geometry, and where along it (0..1) the closest point is. */
export function distanceToArc(a: Arc, px: number, py: number): { d: number; t: number; x: number; y: number } {
  const dx = a.bx - a.ax;
  const dy = a.by - a.ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.ax) * dx + (py - a.ay) * dy) / l2));
  const x = a.ax + t * dx;
  const y = a.ay + t * dy;
  return { d: Math.hypot(px - x, py - y), t, x, y };
}

/** `true` when the arc is on the route, or (with `anyDirection`) when its opposite-direction twin is. */
export function isOnRoute(net: Network, arc: number, anyDirection: boolean): boolean {
  if (net.routeSet.has(arc)) return true;
  if (!anyDirection) return false;
  const t = (net.arcs[arc] as Arc).twin;
  return t >= 0 && net.routeSet.has(t);
}

/** Arrow glyph for an arc's direction of travel (8 compass points), used so twins can be told apart in text. */
export function arrowFor(heading: number): string {
  const arrows = ['\u2192', '\u2198', '\u2193', '\u2199', '\u2190', '\u2196', '\u2191', '\u2197'];
  const i = Math.round((((heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8;
  return arrows[i] as string;
}
