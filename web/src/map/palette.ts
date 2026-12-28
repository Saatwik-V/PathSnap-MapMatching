/**
 * Map colours, one set per theme. The route colours come from the Okabe-Ito colour-blind-safe set. Classes are also told apart by line
 * style (solid, white or dark casing and chevrons, dashes) and the GPS fixes by their outline, so colour is never the only cue.
 * tests/misc.test.ts computes the contrast of every one of these against the basemap it sits on; docs/09-frontend.md has the table.
 */
export interface Palette {
  paper: string;
  ink: string;
  inkSoft: string;
  network: string;
  truthBand: string;
  truthBandSolid: string;
  truthChevron: string;
  onRoute: string;
  twin: string;
  twinChevron: string;
  offRoute: string;
  gpsFill: string;
  gpsStroke: string;
  /** casing drawn under the twin line and the vehicle: white on the light sheet, the night ground on the dark one */
  halo: string;
  snap: string;
  vehicle: string;
  vehicleStroke: string;
  /** the roads lit by the inspector */
  cand: string;
  /** neatline labels */
  label: string;
  labelHalo: string;
}

export const LIGHT: Palette = {
  paper: '#f4f5f8',
  ink: '#1d1832',
  inkSoft: '#514c6b',
  network: '#9896ab',
  truthBand: 'rgba(0, 114, 178, 0.36)',
  truthBandSolid: '#0072b2',
  truthChevron: '#005a8c',
  onRoute: '#8f0e53',
  twin: '#d55e00',
  twinChevron: '#a84800',
  offRoute: '#4f3f9e',
  gpsFill: '#f2c400',
  gpsStroke: '#1d1832',
  halo: '#ffffff',
  snap: 'rgba(29, 24, 50, 0.55)',
  vehicle: '#1d1832',
  vehicleStroke: '#ffffff',
  cand: '#007fc8',
  label: '#1d1832',
  labelHalo: 'rgba(244,245,248,0.92)',
};

export const DARK: Palette = {
  paper: '#141126',
  ink: '#efedf8',
  inkSoft: '#b4afd0',
  network: '#7a75a0',
  truthBand: 'rgba(86, 180, 233, 0.34)',
  truthBandSolid: '#56b4e9',
  truthChevron: '#9bd3f2',
  onRoute: '#ffd1ea',
  twin: '#ff9330',
  twinChevron: '#ffb870',
  offRoute: '#a99cf5',
  gpsFill: '#f2c400',
  gpsStroke: '#0d0a1c',
  halo: '#0d0a1c',
  snap: 'rgba(242, 196, 0, 0.6)',
  vehicle: '#f2c400',
  vehicleStroke: '#0d0a1c',
  cand: '#6fd3ff',
  label: '#dcd9ee',
  labelHalo: 'rgba(29,25,53,0.9)',
};

export const PALETTES = { light: LIGHT, dark: DARK } as const;

/** The light palette under its original name, which the first version of the page and its tests import. */
export const COLORS = LIGHT;

/** Layer ids shared by the map, the legend and the tests. */
export const LAYER_IDS = ['network', 'gps', 'snap', 'truth', 'onRoute', 'twin', 'offRoute'] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type LayerFlags = Record<LayerId, boolean>;

export const DEFAULT_LAYERS: LayerFlags = { network: true, gps: true, snap: true, truth: true, onRoute: true, twin: true, offRoute: true };
