import type { ArcClass, DecodedGps, DecodedTrip, Partition, PredRoute, Segments, TripMetrics } from './types';

/** Thrown when a trip file does not match web/SCHEMA.md in a way that makes it undrawable. */
export class DataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function numArray(v: unknown, what: string): number[] {
  if (!Array.isArray(v)) throw new DataError(`${what} is missing or not a list`);
  for (let i = 0; i < v.length; i++) if (!isNum(v[i])) throw new DataError(`${what}[${i}] is not a number`);
  return v as number[];
}

/** Normalised Web Mercator (0..1, y grows southwards), the same projection Leaflet uses for OpenStreetMap tiles. */
export function worldX(lon: number): number {
  return (lon + 180) / 360;
}
export function worldY(lat: number): number {
  const clamped = Math.max(-85.0511287798, Math.min(85.0511287798, lat));
  const s = Math.sin((clamped * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

/**
 * Resolve arcs against the node table. Arc k runs from nodes[arcs[2k]] to nodes[arcs[2k+1]].
 * Arcs that start and end on the same node have no length and are dropped.
 */
export function resolveArcs(arcs: number[], lat: ArrayLike<number>, lon: ArrayLike<number>, what: string): Segments {
  if (arcs.length % 2 !== 0) throw new DataError(`${what} has an odd number of node indices`);
  const n = lat.length;
  const nodeX = new Float64Array(n).fill(Number.NaN);
  const nodeY = new Float64Array(n);
  const total = arcs.length / 2;
  const latlon = new Float64Array(total * 4);
  const world = new Float64Array(total * 4);
  let kept = 0;
  for (let k = 0; k < total; k++) {
    const u = arcs[2 * k] as number;
    const v = arcs[2 * k + 1] as number;
    if (!Number.isInteger(u) || !Number.isInteger(v) || u < 0 || v < 0 || u >= n || v >= n) {
      throw new DataError(`${what}: arc ${k} points at a node that does not exist (${u}, ${v}; ${n} nodes)`);
    }
    if (u === v) continue;
    const o = kept * 4;
    latlon[o] = lat[u] as number;
    latlon[o + 1] = lon[u] as number;
    latlon[o + 2] = lat[v] as number;
    latlon[o + 3] = lon[v] as number;
    if (Number.isNaN(nodeX[u])) {
      nodeX[u] = worldX(lon[u] as number);
      nodeY[u] = worldY(lat[u] as number);
    }
    if (Number.isNaN(nodeX[v])) {
      nodeX[v] = worldX(lon[v] as number);
      nodeY[v] = worldY(lat[v] as number);
    }
    world[o] = nodeX[u] as number;
    world[o + 1] = nodeY[u] as number;
    world[o + 2] = nodeX[v] as number;
    world[o + 3] = nodeY[v] as number;
    kept++;
  }
  return { latlon: latlon.slice(0, kept * 4), world: world.slice(0, kept * 4), count: kept };
}

/** Keep the first arc of each undirected pair: the grey network is drawn without direction, so (u,v) and (v,u) coincide. */
function dedupeUndirected(arcs: number[]): { arcs: number[]; dropped: number } {
  const seen = new Set<number>();
  const out: number[] = [];
  const base = 1 << 22; // node tables stay far below 4 million nodes; the check below keeps the key exact
  let max = 0;
  for (let i = 0; i < arcs.length; i++) if ((arcs[i] as number) > max) max = arcs[i] as number;
  if (max >= base) return { arcs, dropped: 0 };
  for (let i = 0; i + 1 < arcs.length; i += 2) {
    const u = arcs[i] as number;
    const v = arcs[i + 1] as number;
    const key = u < v ? u * base + v : v * base + u;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u, v);
  }
  return { arcs: out, dropped: (arcs.length - out.length) / 2 };
}

/** Only 0, 1 and 2 are valid classes. A missing or wrong-length list means no arc has a usable class (-1). */
export function readArcClasses(raw: unknown, arcCount: number): Int8Array {
  const out = new Int8Array(arcCount).fill(-1);
  if (!Array.isArray(raw) || raw.length !== arcCount) return out;
  for (let i = 0; i < arcCount; i++) {
    const c = raw[i];
    out[i] = c === 0 || c === 1 || c === 2 ? c : -1;
  }
  return out;
}

/** A 0/1 flag list aligned with the shown points, or null when it is absent or the wrong length. */
function flagList(v: unknown, n: number): Uint8Array | null {
  if (!Array.isArray(v) || v.length !== n || n === 0) return null;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = v[i];
    if (x !== 0 && x !== 1) return null;
    out[i] = x;
  }
  return out;
}

function decodeGps(raw: unknown): DecodedGps {
  if (!isRecord(raw)) throw new DataError('gps is missing');
  const lat = numArray(raw.lat, 'gps.lat');
  const lon = numArray(raw.lon, 'gps.lon');
  if (lat.length !== lon.length) throw new DataError('gps.lat and gps.lon differ in length');
  const n = lat.length;
  let time: number[] | null = null;
  let timeSource: DecodedGps['timeSource'] = 'order';
  if (Array.isArray(raw.t) && raw.t.length === n && raw.t.every(isNum)) {
    time = raw.t as number[];
    timeSource = 't';
  } else if (Array.isArray(raw.idx) && raw.idx.length === n && raw.idx.every(isNum)) {
    time = raw.idx as number[];
    timeSource = 'idx';
  }
  const t0 = time && n > 0 ? (time[0] as number) : 0;
  const rel = new Float64Array(n);
  for (let i = 0; i < n; i++) rel[i] = time ? (time[i] as number) - t0 : i;
  // Replay needs a non-decreasing clock. A file that violates it would reveal points out of order.
  for (let i = 1; i < n; i++) if ((rel[i] as number) < (rel[i - 1] as number)) rel[i] = rel[i - 1] as number;
  const wx = new Float64Array(n);
  const wy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    wx[i] = worldX(lon[i] as number);
    wy[i] = worldY(lat[i] as number);
  }
  const speedRaw = raw.speed_mps;
  const speed =
    Array.isArray(speedRaw) && speedRaw.length === n && speedRaw.every((v) => isNum(v) && v >= 0) ? Float64Array.from(speedRaw as number[]) : null;
  const range = raw.n_total_range;
  const nTotalRange =
    Array.isArray(range) && range.length === 2 && isNum(range[0]) && isNum(range[1]) ? ([range[0], range[1]] as [number, number]) : null;
  return {
    count: n,
    lat: Float64Array.from(lat),
    lon: Float64Array.from(lon),
    worldX: wx,
    worldY: wy,
    time: rel,
    speed,
    timeSource,
    span: n > 0 ? (rel[n - 1] as number) : 0,
    step: isNum(raw.step) ? raw.step : null,
    nTotal: isNum(raw.n_total) ? raw.n_total : null,
    nTotalRange,
    nearestOnRoute: flagList(raw.nearest_candidate_on_route, n),
    trueInTop10: flagList(raw.true_road_in_top10, n),
    obs: timeSource === 'idx' ? Float64Array.from(time as number[]) : Array.isArray(raw.idx) && raw.idx.length === n && raw.idx.every(isNum) ? Float64Array.from(raw.idx as number[]) : null,
  };
}

/** One route (`pred` or a stage route): arcs plus their classes, kept in step if a zero-length arc is dropped. */
function decodeRoute(raw: Record<string, unknown>, nodeLat: number[], nodeLon: number[], what: string): PredRoute {
  const predArcs = numArray(raw.arcs, `${what}.arcs`);
  // arc_class is aligned with the arcs as listed, so read it before degenerate arcs could be dropped.
  const aligned = readArcClasses(raw.arc_class, predArcs.length / 2);
  const segs = resolveArcs(predArcs, nodeLat, nodeLon, what);
  let classes = aligned;
  if (segs.count !== aligned.length) {
    const kept: number[] = [];
    for (let k = 0; k < aligned.length; k++) if (predArcs[2 * k] !== predArcs[2 * k + 1]) kept.push(aligned[k] as number);
    classes = Int8Array.from(kept);
  }
  const classCounts: Record<ArcClass, number> = { [-1]: 0, 0: 0, 1: 0, 2: 0 };
  for (const c of classes) classCounts[c as ArcClass]++;
  return { ...segs, classes, classCounts };
}

const METRIC_KEYS: (keyof TripMetrics)[] = [
  'n_points',
  'hmm_accuracy',
  'direction_agnostic_accuracy',
  'classifier_only_accuracy',
  'classifier_only_continuity_pct',
  'hmm_continuity_pct_before_repair',
  'hmm_continuity_pct_after_repair',
  'gaps_repaired',
  'gaps_unrepairable',
  'wrong_points',
  'wrong_reverse_twin_share',
  'wrong_reverse_twin_points_approx',
  'no_true_candidate_share',
  'longest_wrong_run',
];

/** Copy only known numeric metrics. Anything absent or non-numeric stays absent. */
export function readMetrics(raw: unknown): TripMetrics {
  const out: TripMetrics = {};
  if (!isRecord(raw)) return out;
  for (const key of METRIC_KEYS) {
    const v = raw[key];
    if (isNum(v)) out[key] = v;
  }
  return out;
}

/** [minLat, minLon, maxLat, maxLon] over points and arc ends. Returns null when there is nothing to bound. */
export function boundsOf(
  gps: { lat: ArrayLike<number>; lon: ArrayLike<number> },
  ...segs: (Segments | null)[]
): [number, number, number, number] | null {
  let s = Infinity;
  let w = Infinity;
  let n = -Infinity;
  let e = -Infinity;
  const add = (lat: number, lon: number) => {
    if (lat < s) s = lat;
    if (lat > n) n = lat;
    if (lon < w) w = lon;
    if (lon > e) e = lon;
  };
  for (let i = 0; i < gps.lat.length; i++) add(gps.lat[i] as number, gps.lon[i] as number);
  for (const g of segs) {
    if (!g) continue;
    for (let k = 0; k < g.count; k++) {
      add(g.latlon[4 * k] as number, g.latlon[4 * k + 1] as number);
      add(g.latlon[4 * k + 2] as number, g.latlon[4 * k + 3] as number);
    }
  }
  return Number.isFinite(s) ? [s, w, n, e] : null;
}

const PARTITIONS: Partition[] = ['student_test', 'training', 'evaluator'];

/** Validate a trip file and turn it into drawable arrays. Run once per trip; the result is cached by the caller. */
export function decodeTrip(raw: unknown): DecodedTrip {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  if (!isRecord(raw)) throw new DataError('trip file is not an object');
  if (typeof raw.id !== 'string') throw new DataError('trip id is missing');
  const partition = PARTITIONS.includes(raw.partition as Partition) ? (raw.partition as Partition) : null;
  if (!partition) throw new DataError('trip partition is missing or unknown');

  const nodes = raw.nodes;
  if (!isRecord(nodes)) throw new DataError('nodes table is missing');
  const nodeLat = numArray(nodes.lat, 'nodes.lat');
  const nodeLon = numArray(nodes.lon, 'nodes.lon');
  if (nodeLat.length !== nodeLon.length) throw new DataError('nodes.lat and nodes.lon differ in length');

  const network = raw.network;
  if (!isRecord(network)) throw new DataError('network is missing');
  const truth = raw.truth;
  if (!isRecord(truth)) throw new DataError('truth is missing');

  const deduped = dedupeUndirected(numArray(network.arcs, 'network.arcs'));
  const netSegs = resolveArcs(deduped.arcs, nodeLat, nodeLon, 'network');
  const truthSegs = resolveArcs(numArray(truth.arcs, 'truth.arcs'), nodeLat, nodeLon, 'truth');

  let pred: DecodedTrip['pred'] = null;
  if (isRecord(raw.pred) && raw.has_prediction !== false) pred = decodeRoute(raw.pred, nodeLat, nodeLon, 'pred');

  const bboxRaw = raw.bbox;
  const bbox =
    Array.isArray(bboxRaw) && bboxRaw.length === 4 && bboxRaw.every(isNum)
      ? (bboxRaw as [number, number, number, number])
      : ([Math.min(...nodeLat), Math.min(...nodeLon), Math.max(...nodeLat), Math.max(...nodeLon)] as [number, number, number, number]);

  const gps = decodeGps(raw.gps);
  const decoded: DecodedTrip = {
    id: raw.id,
    partition,
    countsTowardsAccuracy: raw.counts_towards_accuracy_claims === true,
    hasPrediction: pred !== null,
    bbox,
    focus: boundsOf(gps, truthSegs, pred) ?? bbox,
    network: {
      ...netSegs,
      sampled: network.sampled === true,
      sourceArcs: isNum(network.source_n_arcs) ? network.source_n_arcs : null,
      duplicatesDropped: deduped.dropped,
    },
    truth: truthSegs,
    pred,
    gps,
    metrics: readMetrics(raw.metrics),
  };
  if (typeof performance !== 'undefined' && typeof performance.measure === 'function') {
    try {
      performance.measure('pathsnap:decode', { start: t0, end: performance.now() });
    } catch {
      /* measuring is best effort */
    }
  }
  return decoded;
}
