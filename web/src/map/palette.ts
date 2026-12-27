/**
 * Map colours. The route colours come from the Okabe-Ito colour-blind-safe set; the off-route plum is a darkened
 * reddish purple so it keeps 3:1 against the pale basemap. Classes are also told apart by line style (solid, casing and
 * chevrons, dashes), so colour is never the only cue. See docs/09-frontend.md for the contrast figures.
 */
export const COLORS = {
  paper: '#edf0ee',
  ink: '#17232d',
  inkSoft: '#4a5964',
  network: '#8f9ca4',
  truthBand: 'rgba(0, 114, 178, 0.38)',
  truthBandSolid: '#0072b2',
  truthChevron: '#005a8c',
  onRoute: '#0b3a5e',
  twin: '#d55e00',
  twinChevron: '#a84800',
  offRoute: '#9b3f7b',
  gpsFill: '#f0e442',
  gpsStroke: '#17232d',
  halo: '#ffffff',
} as const;

/** Layer ids shared by the map, the legend and the tests. */
export const LAYER_IDS = ['network', 'gps', 'truth', 'onRoute', 'twin', 'offRoute'] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type LayerFlags = Record<LayerId, boolean>;

export const DEFAULT_LAYERS: LayerFlags = { network: true, gps: true, truth: true, onRoute: true, twin: true, offRoute: true };
