import type { TripIndex, TripIndexEntry } from './types';

export const DEFAULT_TRIP = '00000007';

/** The first screen opens on trip 00000007 (a complete network and a clear direction error), else the first counted trip. */
export function pickInitialTrip(index: TripIndex, fromHash: string | null): string | null {
  if (fromHash && index.trips.some((t) => t.id === fromHash)) return fromHash;
  if (index.trips.some((t) => t.id === DEFAULT_TRIP)) return DEFAULT_TRIP;
  return index.trips.find((t) => t.counts_towards_accuracy_claims)?.id ?? index.trips[0]?.id ?? null;
}

export const isCounted = (t: TripIndexEntry): boolean => t.partition !== 'training' && t.counts_towards_accuracy_claims;
