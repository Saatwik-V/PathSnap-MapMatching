import { fmtCount } from './format';
import type { DecodedTrip } from './types';
import { LAYER_IDS, type LayerId } from '../map/palette';

export interface LegendItem {
  id: LayerId;
  label: string;
  detail: string;
  disabled: boolean;
}

export function layerItems(trip: DecodedTrip | null): LegendItem[] {
  const pred = trip?.pred ?? null;
  const none = 'none for this trip';
  return LAYER_IDS.map((id): LegendItem => {
    switch (id) {
      case 'network':
        return {
          id,
          label: trip?.network.sampled ? 'Road network (sampled)' : 'Road network',
          detail: trip ? `${fmtCount(trip.network.count)} roads` : '',
          disabled: !trip,
        };
      case 'gps':
        return { id, label: 'GPS points', detail: trip ? `${fmtCount(trip.gps.count)} shown` : '', disabled: !trip };
      case 'snap':
        return {
          id,
          label: 'Snap lines',
          detail: pred ? 'each reading to the nearest point on the route' : none,
          disabled: !pred || !trip,
        };
      case 'truth':
        return { id, label: 'True route', detail: trip ? `${fmtCount(trip.truth.count)} arcs` : '', disabled: !trip };
      case 'onRoute':
        return {
          id,
          label: 'PathSnap, on the true route',
          detail: pred ? `${fmtCount(pred.classCounts[0] + pred.classCounts[-1])} arcs` : none,
          disabled: !pred,
        };
      case 'twin':
        return { id, label: 'PathSnap, reverse twin', detail: pred ? `${fmtCount(pred.classCounts[1])} arcs, wrong direction` : none, disabled: !pred };
      case 'offRoute':
        return { id, label: 'PathSnap, off the route', detail: pred ? `${fmtCount(pred.classCounts[2])} arcs` : none, disabled: !pred };
    }
  });
}

