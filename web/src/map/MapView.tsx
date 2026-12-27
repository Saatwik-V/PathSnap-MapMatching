import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { DecodedTrip } from '../lib/types';
import { fmtCount } from '../lib/format';
import { OSM_COPYRIGHT_URL } from '../lib/content';
import type { LayerFlags } from './palette';
import { TripOverlay } from './TripOverlay';

interface Props {
  trip: DecodedTrip | null;
  flags: LayerFlags;
  shown: number;
  busy: boolean;
}

// The repo's Content-Security-Policy (web/vercel.json) allows https://*.tile.openstreetmap.org, so the tile URL uses the a, b, c subdomains.
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

export function MapView({ trip, flags, shown, busy }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlay = useRef<TripOverlay | null>(null);
  const [tilesDown, setTilesDown] = useState(false);

  // Create the map once.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const map = L.map(el, {
      zoomControl: false,
      zoomAnimation: false, // the canvas overlay cannot follow an animated zoom, and this also keeps motion minimal
      fadeAnimation: false,
      markerZoomAnimation: false,
      inertia: false,
      zoomSnap: 0.5,
      preferCanvas: true,
      attributionControl: true,
    }).setView([30, 10], 3);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" rel="noopener">Leaflet</a>');
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

    let loaded = 0;
    let failed = 0;
    const tiles = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      subdomains: 'abc',
      attribution: `&copy; <a href="${OSM_COPYRIGHT_URL}" rel="noopener">OpenStreetMap</a> contributors`,
    }).addTo(map);
    tiles.on('tileload', () => {
      loaded++;
      setTilesDown(false);
    });
    tiles.on('tileerror', () => {
      failed++;
      if (loaded === 0 && failed >= 3) setTilesDown(true);
    });

    const layer = new TripOverlay();
    layer.addTo(map);
    mapRef.current = map;
    overlay.current = layer;
    if (import.meta.env.DEV) (window as unknown as { __pathsnapMap?: L.Map }).__pathsnapMap = map; // for screenshots in dev only

    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      overlay.current = null;
    };
  }, []);

  // New trip: hand the decoded geometry to the overlay and frame it.
  useEffect(() => {
    const map = mapRef.current;
    const layer = overlay.current;
    if (!map || !layer) return;
    layer.setTrip(trip, flags);
    if (trip) {
      const [s, w, n, e] = trip.focus;
      // On wide screens the legend floats over the lower left of the map: keep the trip out from under it.
      const legend = host.current?.closest('.stage')?.querySelector<HTMLElement>('.legend');
      const floating = legend && window.getComputedStyle(legend).position === 'absolute';
      const bottom = 36 + (floating ? legend.offsetHeight + 8 : 0);
      map.fitBounds(
        [
          [s, w],
          [n, e],
        ],
        { paddingTopLeft: [36, 36], paddingBottomRight: [36, bottom], animate: false },
      );
    }
    // Only a different trip should re-frame the map; toggles and replay steps have their own effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip]);

  useEffect(() => {
    overlay.current?.setFlags(flags);
  }, [flags]);

  useEffect(() => {
    if (trip) overlay.current?.setReplay(shown, trip.gps.count);
  }, [shown, trip]);

  const label = trip
    ? `Map of trip ${trip.id}: ${fmtCount(trip.gps.count)} GPS points, ${fmtCount(trip.truth.count)} reference arcs${
        trip.pred ? `, ${fmtCount(trip.pred.count)} PathSnap arcs` : ', no PathSnap route'
      }. Arrow keys pan the map, plus and minus zoom.`
    : 'Trip map. Arrow keys pan the map, plus and minus zoom.';

  return (
    <div className="map-frame" data-busy={busy || undefined}>
      <div ref={host} className="map" role="region" aria-label={label} />
      <svg className="north" viewBox="0 0 24 34" width="22" height="31" aria-hidden="true" focusable="false">
        <path d="M12 2 L19 28 L12 23 L5 28 Z" fill="#17232d" />
        <path d="M12 2 L12 23 L5 28 Z" fill="#edf0ee" stroke="#17232d" strokeWidth="1" />
        <text x="12" y="34" textAnchor="middle" fontSize="8" fontWeight="700" fill="#17232d">
          N
        </text>
      </svg>
      {tilesDown && (
        <p className="map-note" role="status">
          Basemap tiles could not load. The GPS points and routes are still drawn in the right place.
        </p>
      )}
      {busy && (
        <p className="map-busy" role="status">
          Loading trip
        </p>
      )}
    </div>
  );
}
