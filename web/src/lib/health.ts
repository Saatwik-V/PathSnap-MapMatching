/** What /api/health says, and how the page turns it into a status. Everything here is read from the live answer; nothing is assumed. */

export type HealthLevel = 'checking' | 'live' | 'degraded' | 'down';

export interface HealthInfo {
  status: string | null;
  mode: string | null;
  trips: number | null;
  dataVersion: string | null;
}

export interface HealthState {
  level: HealthLevel;
  info: HealthInfo | null;
  /** round-trip time of the last check, in milliseconds */
  ms: number | null;
  /** when the last check finished (epoch ms) */
  checkedAt: number | null;
  /** plain wording for why it is not live, or null */
  problem: string | null;
}

export const CHECKING: HealthState = { level: 'checking', info: null, ms: null, checkedAt: null, problem: null };

/** An answer slower than this is shown as amber: the API is up but a visitor would notice the wait. */
export const SLOW_MS = 2500;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function decodeHealth(raw: unknown): HealthInfo | null {
  if (!isRecord(raw)) return null;
  const n = raw.trips;
  return {
    status: typeof raw.status === 'string' ? raw.status : null,
    mode: typeof raw.mode === 'string' ? raw.mode : null,
    trips: typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null,
    dataVersion: typeof raw.data_version === 'string' && raw.data_version.length > 0 ? raw.data_version : null,
  };
}

/** A good answer is live; a slow one or one that does not say "ok" is amber; no answer is red. */
export function judge(info: HealthInfo | null, ms: number, checkedAt: number): HealthState {
  if (info === null) return { level: 'degraded', info, ms, checkedAt, problem: 'It answered, but not with the health report the page expects.' };
  if (info.status !== 'ok') return { level: 'degraded', info, ms, checkedAt, problem: `It answered but reports its status as "${info.status ?? 'missing'}".` };
  if (ms > SLOW_MS) return { level: 'degraded', info, ms, checkedAt, problem: `It answered in ${(ms / 1000).toFixed(1)} s, which is slow.` };
  return { level: 'live', info, ms, checkedAt, problem: null };
}

export function unreachable(message: string, ms: number | null, checkedAt: number): HealthState {
  return { level: 'down', info: null, ms, checkedAt, problem: message };
}

/** The wording of the header dot: a short label that is always visible, and a longer one for the tooltip and screen readers. */
export function describeHealth(s: HealthState): { label: string; title: string } {
  switch (s.level) {
    case 'checking':
      return { label: 'Checking API', title: 'Checking whether the replay API answers.' };
    case 'live': {
      const parts = ['Replay API live'];
      if (s.info?.trips != null) parts.push(`${s.info.trips} trips`);
      if (s.info?.dataVersion) parts.push(`data version ${s.info.dataVersion}`);
      return { label: 'API live', title: parts.join(', ') };
    }
    case 'degraded':
      return { label: 'API slow or odd', title: `Replay API answered, but something looks off. ${s.problem ?? ''}`.trim() };
    default:
      return { label: 'API not reachable', title: `Replay API not reachable. ${s.problem ?? ''} The saved replay data cannot be loaded until it answers.`.replace(/\s+/g, ' ').trim() };
  }
}

/** One endpoint of the check table on the System page. */
export interface Probe {
  url: string;
  ok: boolean;
  status: number | null;
  ms: number | null;
}
