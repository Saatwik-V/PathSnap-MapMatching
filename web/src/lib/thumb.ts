import { worldX, worldY } from './decode';
import type { DecodedTrip } from './types';

/**
 * An SVG path (in a w by h box) of the trip's true route, scaled to fit with the aspect ratio kept. Arcs that do not join the previous
 * one start a new sub-path. Drawn from the trip geometry itself, so it is the real shape of the trip, not an icon.
 */
export function thumbPath(trip: Pick<DecodedTrip, 'truth' | 'gps'>, w: number, h: number, pad = 4): string {
  const segs = trip.truth;
  const pts: number[] = [];
  for (let k = 0; k < segs.count; k++) pts.push(worldX(segs.latlon[4 * k + 1] as number), worldY(segs.latlon[4 * k] as number), worldX(segs.latlon[4 * k + 3] as number), worldY(segs.latlon[4 * k + 2] as number));
  if (pts.length === 0) {
    for (let i = 0; i < trip.gps.count; i++) pts.push(trip.gps.worldX[i] as number, trip.gps.worldY[i] as number);
  }
  if (pts.length < 4) return '';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i] as number);
    maxX = Math.max(maxX, pts[i] as number);
    minY = Math.min(minY, pts[i + 1] as number);
    maxY = Math.max(maxY, pts[i + 1] as number);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-12);
  const scale = Math.min((w - 2 * pad) / span, (h - 2 * pad) / span);
  const ox = (w - (maxX - minX) * scale) / 2;
  const oy = (h - (maxY - minY) * scale) / 2;
  const f = (x: number, y: number) => `${(ox + (x - minX) * scale).toFixed(1)} ${(oy + (y - minY) * scale).toFixed(1)}`;
  let d = '';
  let lastEnd = '';
  const segCount = pts.length / 4;
  const usedArcs = segs.count > 0;
  if (usedArcs) {
    for (let k = 0; k < segCount; k++) {
      const a = f(pts[4 * k] as number, pts[4 * k + 1] as number);
      const b = f(pts[4 * k + 2] as number, pts[4 * k + 3] as number);
      if (a === b) continue;
      d += a === lastEnd ? `L${b}` : `M${a}L${b}`;
      lastEnd = b;
    }
  } else {
    for (let i = 0; i < pts.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${f(pts[i] as number, pts[i + 1] as number)}`;
  }
  return d;
}
