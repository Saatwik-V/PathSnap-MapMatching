import type { GraphIndex } from './graph';
import type { Arc, Network } from './network';

export interface Gap {
  /** Position in the repaired sequence where the bridge starts (index of the arc before the gap). */
  from: number;
  to: number;
  /** The shortest-path arcs spliced in, or null when the gap is beyond the cutoff and is left alone. */
  bridge: number[] | null;
}

export interface Repair {
  /** The input with consecutive repeats dropped. */
  matched: number[];
  sequence: number[];
  gaps: Gap[];
  nRepaired: number;
  nUnrepairable: number;
}

/** Share of consecutive arcs (repeats count as joined) where the next one starts where the last ends: the project's route continuity. */
export function continuityPct(seq: number[], net: Network): number {
  if (seq.length < 2) return 100;
  let ok = 0;
  for (let i = 1; i < seq.length; i++) {
    const a = seq[i - 1] as number;
    const b = seq[i] as number;
    if (a === b || (net.arcs[a] as Arc).v === (net.arcs[b] as Arc).u) ok++;
  }
  return (100 * ok) / (seq.length - 1);
}

/**
 * Connectivity repair, as in repair_route_gaps(): walk the decoded sequence; where the next arc does not start at the
 * node the last one ends at, splice in the shortest-path arcs, but only within the 400 m cutoff. Beyond it the gap is left
 * as it is and counted. The per-fix assignment is never changed.
 */
export function repairRoute(seq: number[], g: GraphIndex): Repair {
  const net = g.net;
  if (seq.length === 0) return { matched: [], sequence: [], gaps: [], nRepaired: 0, nUnrepairable: 0 };
  const matched: number[] = [seq[0] as number];
  const out: number[] = [seq[0] as number];
  const gaps: Gap[] = [];
  let nRepaired = 0;
  let nUnrepairable = 0;
  for (let k = 1; k < seq.length; k++) {
    const a = seq[k - 1] as number;
    const b = seq[k] as number;
    if (a === b) continue;
    matched.push(b);
    if ((net.arcs[a] as Arc).v === (net.arcs[b] as Arc).u) {
      out.push(b);
      continue;
    }
    const bridge = g.bridge(a, b);
    if (bridge === null || bridge.length === 0) {
      out.push(b);
      gaps.push({ from: matched.length - 2, to: matched.length - 1, bridge: null });
      nUnrepairable++;
      continue;
    }
    out.push(...bridge, b);
    gaps.push({ from: matched.length - 2, to: matched.length - 1, bridge });
    nRepaired++;
  }
  return { matched, sequence: out, gaps, nRepaired, nUnrepairable };
}
