import { useMemo } from 'react';
import { thumbPath } from '../lib/thumb';
import type { DecodedTrip } from '../lib/types';

const W = 64;
const H = 44;

/** The shape of a trip, drawn from its own true-route geometry. A dashed frame stands in until the trip has loaded, so nothing moves when it arrives. */
export function Thumb({ trip }: { trip: DecodedTrip | undefined }) {
  const d = useMemo(() => (trip ? thumbPath(trip, W, H) : ''), [trip]);
  return (
    <svg className="thumb" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" focusable="false">
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} className="thumb-frame" data-pending={trip ? undefined : ''} />
      {d && <path d={d} className="thumb-route" />}
    </svg>
  );
}
