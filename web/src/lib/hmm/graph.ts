import type { Arc, Network } from './network';

/** The project's cutoff: beyond this, two arcs count as disconnected (pathsnap_config.GRAPH_SEARCH_CUTOFF_M). */
export const GRAPH_CUTOFF_M = 400;

interface Search {
  dist: Float64Array;
  prev: Int32Array;
}

/**
 * Bounded shortest paths on the directed toy graph, cached per source node. It mirrors `GraphDistanceIndex` in
 * hmm_viterbi/viterbi.py: one cutoff-limited Dijkstra per distinct arc end node, shared by transitions and repair.
 */
export class GraphIndex {
  private cache = new Map<number, Search>();

  constructor(
    readonly net: Network,
    readonly cutoff: number = GRAPH_CUTOFF_M,
  ) {}

  private from(src: number): Search {
    const hit = this.cache.get(src);
    if (hit) return hit;
    const n = this.net.nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    dist[src] = 0;
    for (;;) {
      let best = -1;
      for (let i = 0; i < n; i++) if (!done[i] && (dist[i] as number) < Infinity && (best < 0 || (dist[i] as number) < (dist[best] as number))) best = i;
      if (best < 0) break;
      done[best] = 1;
      for (const id of this.net.out[best] as number[]) {
        const a = this.net.arcs[id] as Arc;
        const nd = (dist[best] as number) + a.len;
        if (nd <= this.cutoff && nd < (dist[a.v] as number)) {
          dist[a.v] = nd;
          prev[a.v] = id;
        }
      }
    }
    const s = { dist, prev };
    this.cache.set(src, s);
    return s;
  }

  /** Metres from the END of arc `i` to the START of arc `j`; 0 for the same arc; Infinity beyond the cutoff. */
  arcDistance(i: number, j: number): number {
    if (i === j) return 0;
    const a = this.net.arcs[i] as Arc;
    const b = this.net.arcs[j] as Arc;
    return this.from(a.v).dist[b.u] as number;
  }

  /** The arcs that bridge the end of arc `i` to the start of arc `j` (empty when they already touch), or null when out of reach. */
  bridge(i: number, j: number): number[] | null {
    if (i === j) return [];
    const a = this.net.arcs[i] as Arc;
    const b = this.net.arcs[j] as Arc;
    if (a.v === b.u) return [];
    const { dist, prev } = this.from(a.v);
    if (!Number.isFinite(dist[b.u] as number)) return null;
    const path: number[] = [];
    for (let n = b.u; n !== a.v; n = (this.net.arcs[prev[n] as number] as Arc).u) path.push(prev[n] as number);
    return path.reverse();
  }
}
