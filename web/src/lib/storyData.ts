import { resolveArcs, worldX, worldY } from './decode';
import type { ArcClass, DecodedStage, DecodedStory, DecodedTrip, InspectorCands, PredRoute, Segments, StageId } from './types';

/**
 * Decoding of `GET /api/trips/{id}/story` (web/SCHEMA.md, "Story data"). The file is optional for every trip, and at level "points" it has
 * no routes and no hmm or repair stage. Anything that does not line up with the trip's shown points makes the whole file unusable (null),
 * so the page falls back to the aggregate figures instead of drawing something misaligned.
 */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const STAGES: StageId[] = ['nearest', 'classifier', 'hmm', 'repair'];

function nums(v: unknown, n?: number): number[] | null {
  if (!Array.isArray(v) || (n !== undefined && v.length !== n)) return null;
  for (const x of v) if (!isNum(x)) return null;
  return v as number[];
}

const key = (a: number, b: number, c: number, d: number) => `${a.toFixed(6)},${b.toFixed(6)},${c.toFixed(6)},${d.toFixed(6)}`;

/** Class of each route arc against the reference route, by coordinates (the story file has its own node table). 0 on it, 1 reverse twin, 2 neither. */
export function classifyAgainst(route: Segments, truth: Segments): Int8Array {
  const fwd = new Set<string>();
  for (let k = 0; k < truth.count; k++) {
    const o = 4 * k;
    fwd.add(key(truth.latlon[o] as number, truth.latlon[o + 1] as number, truth.latlon[o + 2] as number, truth.latlon[o + 3] as number));
  }
  const out = new Int8Array(route.count);
  for (let k = 0; k < route.count; k++) {
    const o = 4 * k;
    const a = route.latlon[o] as number;
    const b = route.latlon[o + 1] as number;
    const c = route.latlon[o + 2] as number;
    const d = route.latlon[o + 3] as number;
    out[k] = fwd.has(key(a, b, c, d)) ? 0 : fwd.has(key(c, d, a, b)) ? 1 : 2;
  }
  return out;
}

function routeOf(arcs: unknown, lat: number[], lon: number[], truth: Segments): PredRoute | null {
  const a = nums(arcs);
  if (!a || a.length % 2 !== 0 || a.length === 0) return null;
  try {
    const segs = resolveArcs(a, lat, lon, 'story route');
    const classes = classifyAgainst(segs, truth);
    const classCounts: Record<ArcClass, number> = { [-1]: 0, 0: 0, 1: 0, 2: 0 };
    for (const c of classes) classCounts[c as ArcClass]++;
    return { ...segs, classes, classCounts };
  } catch {
    return null;
  }
}

export function decodeStory(raw: unknown, trip: DecodedTrip): DecodedStory | null {
  if (!isRec(raw) || raw.id !== trip.id) return null;
  const level = raw.level === 'full' || raw.level === 'points' ? raw.level : null;
  if (!level || !isNum(raw.n_total) || !isRec(raw.stages)) return null;
  const n = trip.gps.count;
  if (isNum(raw.n_shown) && raw.n_shown !== n) return null;

  let nodeLat: number[] | null = null;
  let nodeLon: number[] | null = null;
  if (isRec(raw.nodes)) {
    nodeLat = nums(raw.nodes.lat);
    nodeLon = nums(raw.nodes.lon);
    if (!nodeLat || !nodeLon || nodeLat.length !== nodeLon.length) {
      nodeLat = null;
      nodeLon = null;
    }
  }

  const stages: DecodedStory['stages'] = {};
  for (const id of STAGES) {
    const s = raw.stages[id];
    if (!isRec(s)) continue;
    const code = nums(s.code, n);
    const running = nums(s.running_correct, n);
    if (!code || !running || !isNum(s.accuracy) || !isNum(s.n_correct) || !isNum(s.n_wrong)) continue;
    const route = nodeLat && nodeLon && isRec(s.route) ? routeOf(s.route.arcs, nodeLat, nodeLon, trip.truth) : null;
    const at = route && nums(s.at, n) ? Int32Array.from(nums(s.at, n) as number[]) : null;
    stages[id] = {
      id,
      label: typeof s.label === 'string' ? s.label : id,
      nCorrect: s.n_correct,
      nWrong: s.n_wrong,
      nWrongTwin: isNum(s.n_wrong_reverse_twin) ? s.n_wrong_reverse_twin : 0,
      accuracy: s.accuracy,
      continuityPct: isNum(s.continuity_pct) ? s.continuity_pct : null,
      code: Uint8Array.from(code),
      running: Int32Array.from(running),
      route,
      at,
    } satisfies DecodedStage;
  }
  if (Object.keys(stages).length === 0) return null;

  const stageOrder = Array.isArray(raw.stage_order) ? (raw.stage_order.filter((x): x is StageId => STAGES.includes(x as StageId)) as StageId[]) : STAGES.filter((id) => stages[id]);

  const fixes: InspectorCands[] = [];
  const insp = raw.inspector;
  let k = 10;
  let sigmaM = 25;
  let betaM = 50;
  let formula = '';
  if (isRec(insp)) {
    k = isNum(insp.k) ? insp.k : 10;
    sigmaM = isNum(insp.sigma_m) ? insp.sigma_m : 25;
    betaM = isNum(insp.beta_m) ? insp.beta_m : 50;
    formula = typeof insp.emission_formula === 'string' ? insp.emission_formula : '';
    const obs = nums(insp.fixes);
    const cands = Array.isArray(insp.cands) ? insp.cands : null;
    if (obs && cands && obs.length === cands.length) {
      for (let i = 0; i < obs.length; i++) {
        const c = cands[i];
        if (!isRec(c)) continue;
        const prob = nums(c.prob);
        const dist = nums(c.dist_m);
        if (!prob || !dist || prob.length !== dist.length) continue;
        const m = prob.length;
        const emission = nums(c.emission, m) ?? prob.map(() => 0);
        const onRoute = nums(c.on_route, m) ?? prob.map(() => 0);
        const reverse = nums(c.reverse_of_route, m) ?? prob.map(() => 0);
        let latlon: Float64Array | null = null;
        let world: Float64Array | null = null;
        const u = nums(c.u, m);
        const v = nums(c.v, m);
        if (u && v && nodeLat && nodeLon) {
          latlon = new Float64Array(m * 4);
          world = new Float64Array(m * 4);
          let ok = true;
          for (let j = 0; j < m && ok; j++) {
            const a = u[j] as number;
            const b = v[j] as number;
            if (!(a >= 0 && b >= 0 && a < nodeLat.length && b < nodeLat.length)) ok = false;
            else {
              latlon.set([nodeLat[a] as number, nodeLon[a] as number, nodeLat[b] as number, nodeLon[b] as number], j * 4);
              world.set([worldX(nodeLon[a] as number), worldY(nodeLat[a] as number), worldX(nodeLon[b] as number), worldY(nodeLat[b] as number)], j * 4);
            }
          }
          if (!ok) {
            latlon = null;
            world = null;
          }
        }
        fixes.push({
          obs: obs[i] as number,
          prob,
          emission,
          dist,
          onRoute,
          reverse,
          pickClassifier: isNum(c.pick_classifier) ? c.pick_classifier : 0,
          pickHmm: isNum(c.pick_hmm) ? c.pick_hmm : null,
          latlon,
          world,
        });
      }
    }
  }
  return {
    id: trip.id,
    level,
    nTotal: raw.n_total,
    nShown: n,
    scoring: typeof raw.scoring === 'string' ? raw.scoring : '',
    stages,
    stageOrder,
    inspector: { k, sigmaM, betaM, emissionFormula: formula, fixes },
  };
}
