/** Small geometry helpers in a local metre frame. Good to a fraction of a percent over a city-sized trip, which is all the page needs. */

export const M_PER_DEG = 111139; // the same constant the PathSnap pipeline uses (docs/06-methodology-audit.md)

export interface Projection {
  lat0: number;
  lon0: number;
  /** metres per degree of longitude at lat0 */
  kx: number;
  x: (lon: number) => number;
  y: (lat: number) => number;
}

/** Equirectangular projection about (lat0, lon0): x east and y north, both in metres. */
export function makeProjection(lat0: number, lon0: number): Projection {
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  return { lat0, lon0, kx, x: (lon) => (lon - lon0) * kx, y: (lat) => (lat - lat0) * M_PER_DEG };
}

/** Compass bearing in degrees (0 north, 90 east), from the first point to the second. Undefined direction (same point) gives null. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number | null {
  const dx = (lon2 - lon1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const dy = lat2 - lat1;
  if (dx === 0 && dy === 0) return null;
  return (((Math.atan2(dx, dy) * 180) / Math.PI) % 360 + 360) % 360;
}

/** Squared distance from (px,py) to segment a-b, and the clamped position t along it (0..1). */
export function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d2: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return { d2: qx * qx + qy * qy, t };
}

export function median(values: ArrayLike<number>, count = values.length): number | null {
  const n = Math.min(count, values.length);
  if (n <= 0) return null;
  const a = Array.from({ length: n }, (_, i) => values[i] as number).sort((p, q) => p - q);
  const mid = n >> 1;
  return n % 2 ? (a[mid] as number) : ((a[mid - 1] as number) + (a[mid] as number)) / 2;
}

export function maxOf(values: ArrayLike<number>, count = values.length): number | null {
  const n = Math.min(count, values.length);
  if (n <= 0) return null;
  let m = -Infinity;
  for (let i = 0; i < n; i++) if ((values[i] as number) > m) m = values[i] as number;
  return m;
}
