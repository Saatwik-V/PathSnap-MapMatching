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
