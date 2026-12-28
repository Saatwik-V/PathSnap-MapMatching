import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const TRIPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../api/data/trips');
const STORIES = path.resolve(TRIPS, '../story');
const ID = 'virtual:trip-facts';
export const SHAPE_W = 100;
export const SHAPE_H = 64;

interface TripFile {
  id: string;
  nodes: { lat: number[]; lon: number[] };
  truth: { arcs: number[] };
}

/** The reference route of one trip as an SVG path in a SHAPE_W by SHAPE_H box, north up, a new sub-path at every break. */
export function shapePath(trip: TripFile): string {
  const { lat, lon } = trip.nodes;
  const arcs = trip.truth.arcs;
  if (arcs.length === 0) return '';
  const k = Math.cos(((lat[arcs[0]!] as number) * Math.PI) / 180);
  const x = (n: number) => (lon[n] as number) * k;
  const y = (n: number) => -(lat[n] as number);
  const xs = arcs.map(x);
  const ys = arcs.map(y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX || 1;
  const h = Math.max(...ys) - minY || 1;
  const s = Math.min((SHAPE_W - 6) / w, (SHAPE_H - 6) / h);
  const at = (n: number) => `${((SHAPE_W - w * s) / 2 + (x(n) - minX) * s).toFixed(1)} ${((SHAPE_H - h * s) / 2 + (y(n) - minY) * s).toFixed(1)}`;
  let d = '';
  let end = -1;
  let last = '';
  for (let i = 0; i < arcs.length; i += 2) {
    const a = arcs[i]!;
    const b = arcs[i + 1]!;
    if (a !== end) d += `M${(last = at(a))}`;
    const to = at(b);
    if (to !== last) d += `L${(last = to)}`; // skip points that round to the same place
    end = b;
  }
  return d;
}

/** Wrong readings per stage over all story files, and how many of them sit on the opposite-direction twin. */
function twinTotals(watch: (file: string) => void): Record<string, { wrong: number; twin: number }> {
  const out: Record<string, { wrong: number; twin: number }> = {};
  for (const f of readdirSync(STORIES).filter((n) => n.endsWith('.json'))) {
    const file = path.join(STORIES, f);
    watch(file);
    const story = JSON.parse(readFileSync(file, 'utf8')) as { stages: Record<string, { n_wrong: number; n_wrong_reverse_twin: number }> };
    for (const [id, s] of Object.entries(story.stages)) {
      const t = (out[id] ??= { wrong: 0, twin: 0 });
      t.wrong += s.n_wrong;
      t.twin += s.n_wrong_reverse_twin;
    }
  }
  return out;
}

/**
 * Two things the Story page needs that no single API answer holds, derived from the replay files at build time: each trip's shape (so the
 * tiles need not download every trip) and the wrong-direction counts per stage summed over the ten trips.
 */
export function tripFactsPlugin(): Plugin {
  return {
    name: 'pathsnap-trip-facts',
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load(id) {
      if (id !== `\0${ID}`) return null;
      const shapes: Record<string, string> = {};
      for (const f of readdirSync(TRIPS).filter((n) => n.endsWith('.json'))) {
        const file = path.join(TRIPS, f);
        this.addWatchFile(file);
        const trip = JSON.parse(readFileSync(file, 'utf8')) as TripFile;
        shapes[trip.id] = shapePath(trip);
      }
      const totals = twinTotals((file) => this.addWatchFile(file));
      return `export const shapes = ${JSON.stringify(shapes)};\nexport const twinTotals = ${JSON.stringify(totals)};`;
    },
  };
}
