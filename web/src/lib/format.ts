/** Number formatting. The data mixes units on purpose (see web/SCHEMA.md): accuracies and shares are fractions 0..1,
 *  fields ending `_pct` are already percentages 0..100. Each formatter below handles exactly one of those. */

export const ABSENT = '\u2014'; // em dash, shown for a value the data does not have

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A fraction in 0..1 shown as a percentage: 0.9733 -> "97.3%". Anything outside 0..1 is treated as absent. */
export function fmtFraction(v: number | null | undefined, digits = 1): string {
  if (!isNum(v) || v < 0 || v > 1) return ABSENT;
  return `${(v * 100).toFixed(digits)}%`;
}

/** A value already in percent (0..100): 99.0058 -> "99.0%". Anything outside 0..100 is treated as absent. */
export function fmtPercentValue(v: number | null | undefined, digits = 1): string {
  if (!isNum(v) || v < 0 || v > 100) return ABSENT;
  return `${v.toFixed(digits)}%`;
}

/** A count with thousands separators: 2393 -> "2,393". */
/** A [lat, lon] pair as "56.17\u00b0N 54.61\u00b0E". The data names no places, so a trip is placed by its coordinates alone. */
export function fmtCoord(c: readonly [number, number] | null | undefined): string {
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return ABSENT;
  const [lat, lon] = c;
  return `${Math.abs(lat).toFixed(2)}\u00b0${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(2)}\u00b0${lon < 0 ? 'W' : 'E'}`;
}

export function fmtCount(v: number | null | undefined): string {
  if (!isNum(v) || v < 0 || !Number.isInteger(Math.round(v))) return ABSENT;
  return Math.round(v).toLocaleString('en-US');
}

/** Seconds as "45 s" or "22 min 33 s". */
export function fmtSeconds(v: number | null | undefined): string {
  if (!isNum(v) || v < 0) return ABSENT;
  const s = Math.round(v);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) return `${m} min ${rest} s`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

export type Unit = 'fraction' | 'percent' | 'count';

/** Which unit a metrics field name carries, by the SCHEMA.md naming rule. */
export function unitOf(field: string): Unit {
  if (field.includes('_pct')) return 'percent';
  if (field.endsWith('_accuracy') || field.endsWith('_share')) return 'fraction';
  return 'count';
}

export function fmtMetric(field: string, v: number | null | undefined): string {
  switch (unitOf(field)) {
    case 'fraction':
      return fmtFraction(v);
    case 'percent':
      return fmtPercentValue(v);
    default:
      return fmtCount(v);
  }
}

/** "every 2nd" / "every 5th" for a sampling step. */
export function ordinalEvery(step: number | null | undefined): string {
  if (!isNum(step) || step <= 1) return 'every point';
  const mod100 = step % 100;
  const mod10 = step % 10;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th';
  return `every ${step}${suffix} point`;
}

/** Metres as "820 m" below a kilometre, else "3.21 km". */
export function fmtDistance(m: number | null | undefined): string {
  if (!isNum(m) || m < 0) return ABSENT;
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
}

/** Metres per second as km/h: 10 -> "36 km/h". */
export function fmtSpeed(mps: number | null | undefined): string {
  if (!isNum(mps) || mps < 0) return ABSENT;
  return `${Math.round(mps * 3.6)} km/h`;
}

/** Metres to one decimal for snap distances: 6.24 -> "6.2 m". */
export function fmtMetres(m: number | null | undefined): string {
  if (!isNum(m) || m < 0) return ABSENT;
  return `${m.toFixed(1)} m`;
}
