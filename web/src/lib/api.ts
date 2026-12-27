import { decodeTrip, DataError } from './decode';
import { decodeSummary } from './summary';
import { decodeHealth, judge, unreachable, type HealthState, type Probe } from './health';
import { decodeModels, type DecodedModels } from './models';
import type { DecodedSummary, DecodedTrip, TripIndex, TripIndexEntry } from './types';

/** The five same-origin URLs the backend serves (and the Vite dev plugin imitates). */
export const API = {
  health: '/api/health',
  trips: '/api/trips',
  trip: (id: string) => `/api/trips/${encodeURIComponent(id)}`,
  summary: '/api/summary',
  models: '/api/models',
} as const;

export class ApiError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

async function getJson(url: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError(`Could not reach ${url}`);
  }
  if (!res.ok) throw new ApiError(`${url} answered ${res.status}`, res.status);
  try {
    return await res.json();
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError(`${url} did not return JSON`, res.status);
  }
}

function readIndex(raw: unknown): TripIndex {
  const list = Array.isArray(raw) ? raw : (raw as { trips?: unknown } | null)?.trips;
  if (!Array.isArray(list)) throw new DataError('trip list is missing');
  const trips: TripIndexEntry[] = [];
  for (const e of list) {
    if (typeof e !== 'object' || e === null) continue;
    const r = e as Record<string, unknown>;
    if (typeof r.id !== 'string') continue;
    if (r.partition !== 'student_test' && r.partition !== 'training') continue;
    trips.push(e as TripIndexEntry);
  }
  const mode = !Array.isArray(raw) && typeof (raw as { mode?: unknown })?.mode === 'string' ? (raw as { mode: string }).mode : undefined;
  return { mode, trips };
}

/** Fetching with an in-memory cache of decoded trips. Switching trips aborts the request still in flight. */
export function createApi(fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const tripCache = new Map<string, DecodedTrip>();
  let indexCache: TripIndex | null = null;
  let summaryCache: DecodedSummary | null = null;
  let modelsCache: DecodedModels | null = null;

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  return {
    cachedTrip: (id: string): DecodedTrip | undefined => tripCache.get(id),
    async getIndex(signal?: AbortSignal): Promise<TripIndex> {
      if (indexCache) return indexCache;
      indexCache = readIndex(await getJson(API.trips, signal, fetchImpl));
      return indexCache;
    },
    async getTrip(id: string, signal?: AbortSignal): Promise<DecodedTrip> {
      const hit = tripCache.get(id);
      if (hit) return hit;
      const trip = decodeTrip(await getJson(API.trip(id), signal, fetchImpl));
      tripCache.set(id, trip);
      return trip;
    },
    async getSummary(signal?: AbortSignal): Promise<DecodedSummary> {
      if (summaryCache) return summaryCache;
      const s = decodeSummary(await getJson(API.summary, signal, fetchImpl));
      if (!s) throw new DataError('summary has an unexpected shape');
      summaryCache = s;
      return s;
    },
    /** One live check of /api/health. Never throws: a failure is the answer ("down"). Not cached; the header repeats it. */
    async checkHealth(signal?: AbortSignal): Promise<HealthState> {
      const t0 = now();
      try {
        const raw = await getJson(API.health, signal, fetchImpl);
        return judge(decodeHealth(raw), now() - t0, Date.now());
      } catch (e) {
        if (isAbort(e)) throw e;
        return unreachable(e instanceof Error ? e.message : 'No answer.', now() - t0, Date.now());
      }
    },
    /** HEAD each public endpoint for the System page's table. Only status and time are read; the bodies are never downloaded. */
    async probe(url: string, signal?: AbortSignal): Promise<Probe> {
      const t0 = now();
      try {
        const res = await fetchImpl(url, { method: 'HEAD', signal });
        return { url, ok: res.ok, status: res.status, ms: now() - t0 };
      } catch (e) {
        if (isAbort(e)) throw e;
        return { url, ok: false, status: null, ms: null };
      }
    },
    async getModels(signal?: AbortSignal): Promise<DecodedModels> {
      if (modelsCache) return modelsCache;
      const m = decodeModels(await getJson(API.models, signal, fetchImpl));
      if (!m) throw new DataError('model comparison has an unexpected shape');
      modelsCache = m;
      return m;
    },
  };
}

export type Api = ReturnType<typeof createApi>;
