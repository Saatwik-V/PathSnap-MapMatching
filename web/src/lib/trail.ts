import { bearingDeg, makeProjection, type Projection } from './geo';
import { revealedCount } from './replay';
import type { DecodedGps } from './types';

/** The GPS trail prepared for playback: positions in metres, running distance, and the heading of each leg. */
export interface Trail {
  proj: Projection;
  count: number;
  x: Float64Array;
  y: Float64Array;
  /** distance travelled along the shown fixes, metres, at each fix */
  cum: Float64Array;
  /** compass bearing of the leg from fix i to fix i+1; the last entry repeats the previous one. null when no leg ever moved. */
  heading: (number | null)[];
}

export function buildTrail(gps: DecodedGps): Trail {
  const n = gps.count;
  const proj = makeProjection(n ? (gps.lat[0] as number) : 0, n ? (gps.lon[0] as number) : 0);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const cum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = proj.x(gps.lon[i] as number);
    y[i] = proj.y(gps.lat[i] as number);
    if (i > 0) cum[i] = (cum[i - 1] as number) + Math.hypot((x[i] as number) - (x[i - 1] as number), (y[i] as number) - (y[i - 1] as number));
  }
  // A stationary leg has no bearing: it keeps the previous one. Leading stationary legs take the first bearing that exists.
  const heading: (number | null)[] = [];
  for (let i = 0; i < n - 1; i++) heading.push(bearingDeg(gps.lat[i] as number, gps.lon[i] as number, gps.lat[i + 1] as number, gps.lon[i + 1] as number));
  let carry: number | null = null;
  for (let i = 0; i < heading.length; i++) {
    if (heading[i] === null) heading[i] = carry;
    else carry = heading[i] as number;
  }
  const firstKnown = heading.find((h) => h !== null) ?? null;
  for (let i = 0; i < heading.length && heading[i] === null; i++) heading[i] = firstKnown;
  heading.push(heading.length ? (heading[heading.length - 1] as number | null) : null);
  return { proj, count: n, x, y, cum, heading };
}

export interface TrailState {
  /** fixes whose time has passed (the vehicle has reached them) */
  shown: number;
  /** index of the last fix passed, -1 before the first */
  index: number;
  /** progress 0..1 on the leg from `index` to `index + 1` */
  frac: number;
  /** vehicle position in normalised Web Mercator, like DecodedGps.worldX */
  wx: number;
  wy: number;
  /** compass bearing of the current leg, degrees, or null when the trail never moves */
  heading: number | null;
  /** metres driven along the shown fixes so far (interpolated on the leg) */
  distance: number;
  /** speed_mps interpolated between the fixes, or null when the data has none */
  speed: number | null;
  elapsed: number;
}

/** Where the vehicle is at trip time `t` (seconds from the first shown fix): linear in time between consecutive fixes. */
export function trailStateAt(gps: DecodedGps, trail: Trail, t: number): TrailState {
  const n = gps.count;
  if (n === 0) return { shown: 0, index: -1, frac: 0, wx: 0, wy: 0, heading: null, distance: 0, speed: null, elapsed: t };
  const shown = revealedCount(gps.time, t);
  const index = shown - 1;
  if (index < 0) {
    return { shown: 0, index: -1, frac: 0, wx: gps.worldX[0] as number, wy: gps.worldY[0] as number, heading: trail.heading[0] ?? null, distance: 0, speed: gps.speed ? (gps.speed[0] as number) : null, elapsed: t };
  }
  if (index >= n - 1) {
    const last = n - 1;
    return { shown, index: last, frac: 0, wx: gps.worldX[last] as number, wy: gps.worldY[last] as number, heading: trail.heading[last] ?? null, distance: trail.cum[last] as number, speed: gps.speed ? (gps.speed[last] as number) : null, elapsed: t };
  }
  const t0 = gps.time[index] as number;
  const t1 = gps.time[index + 1] as number;
  const frac = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 0;
  const lerp = (a: number, b: number) => a + (b - a) * frac;
  return {
    shown,
    index,
    frac,
    wx: lerp(gps.worldX[index] as number, gps.worldX[index + 1] as number),
    wy: lerp(gps.worldY[index] as number, gps.worldY[index + 1] as number),
    heading: trail.heading[index] ?? null,
    distance: lerp(trail.cum[index] as number, trail.cum[index + 1] as number),
    speed: gps.speed ? lerp(gps.speed[index] as number, gps.speed[index + 1] as number) : null,
    elapsed: t,
  };
}
