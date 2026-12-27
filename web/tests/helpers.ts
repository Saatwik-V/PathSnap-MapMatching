import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(__dirname, '../api/data');
export const readData = (rel: string): unknown => JSON.parse(readFileSync(path.join(DATA_DIR, rel), 'utf8'));

/** A tiny valid trip: 4 nodes in a line; truth runs 0->1->2; PathSnap uses 0->1 (class 0), 2->1 (class 1: reverse twin), 2->3 (class 2). */
export function tinyTrip(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    id: '00000099',
    partition: 'student_test',
    counts_towards_accuracy_claims: true,
    has_prediction: true,
    bbox: [10, 20, 10.003, 20.003],
    nodes: { lat: [10, 10.001, 10.002, 10.003], lon: [20, 20.001, 20.002, 20.003] },
    network: { arcs: [0, 1, 1, 0, 1, 2, 2, 1, 2, 3], n_arcs: 5, sampled: false, source_n_arcs: 5 },
    truth: { arcs: [0, 1, 1, 2], n_arcs: 2 },
    pred: { arcs: [0, 1, 2, 1, 2, 3], n_arcs: 3, arc_class: [0, 1, 2] },
    gps: { n_total: 3, n_shown: 3, step: 1, idx: [0, 1, 2], lat: [10, 10.001, 10.002], lon: [20, 20.001, 20.002], t: [1, 2, 4] },
    metrics: { n_points: 3, hmm_accuracy: 0.9, direction_agnostic_accuracy: 0.95 },
    ...over,
  };
}

import { resolveArcs } from '../src/lib/decode';

/** A polyline through the given [lat, lon] points as a Segments value (arc k joins point k to point k+1). */
export function polyline(points: [number, number][]) {
  const arcs: number[] = [];
  for (let k = 0; k + 1 < points.length; k++) arcs.push(k, k + 1);
  return resolveArcs(
    arcs,
    points.map((p) => p[0]),
    points.map((p) => p[1]),
    'test polyline',
  );
}

/** A small deterministic random generator (mulberry32), so property-style tests do not flake. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A level "points" story file (the schema keeps it for trips whose HMM could not be re-run): the full file with the hmm and repair stages, every route and the road geometry taken out. */
export function pointsStoryFile(id: string): Record<string, unknown> {
  const raw = JSON.parse(JSON.stringify(readData(`story/${id}.json`))) as {
    level: string;
    nodes?: unknown;
    stage_order: string[];
    stages: Record<string, Record<string, unknown>>;
    inspector: { cands: Record<string, unknown>[] };
    source?: unknown;
  };
  raw.level = 'points';
  delete raw.nodes;
  delete raw.source;
  raw.stage_order = ['nearest', 'classifier'];
  delete raw.stages.hmm;
  delete raw.stages.repair;
  for (const st of Object.values(raw.stages)) {
    delete st.route;
    delete st.at;
  }
  for (const c of raw.inspector.cands) {
    delete c.u;
    delete c.v;
    delete c.pick_hmm;
  }
  return raw;
}
