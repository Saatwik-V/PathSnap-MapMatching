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
  snap: 'rgba(23, 35, 45, 0.55)',
  vehicle: '#17232d',
  vehicleStroke: '#ffffff',
  cand: '#007fc8',
  label: '#17232d',
  labelHalo: 'rgba(237,240,238,0.92)',
};

export const DARK: Palette = {
  paper: '#0c1822',
  ink: '#e6eef2',
  inkSoft: '#a3b6c1',
  network: '#6d8696',
  truthBand: 'rgba(86, 180, 233, 0.34)',
  truthBandSolid: '#56b4e9',
  truthChevron: '#9bd3f2',
  onRoute: '#e3f2fb',
  twin: '#ff9330',
  twinChevron: '#ffb870',
  offRoute: '#e69cc8',
  gpsFill: '#f0e442',
  gpsStroke: '#07111a',
  halo: '#07111a',
  snap: 'rgba(240, 228, 66, 0.6)',
  vehicle: '#f0e442',
  vehicleStroke: '#07111a',
  cand: '#6fd3ff',
  label: '#cfdde5',
  labelHalo: 'rgba(12,24,34,0.9)',
};

export const PALETTES = { light: LIGHT, dark: DARK } as const;

/** The light palette under its original name, which the first version of the page and its tests import. */
export const COLORS = LIGHT;

/** Layer ids shared by the map, the legend and the tests. */
export const LAYER_IDS = ['network', 'gps', 'snap', 'truth', 'onRoute', 'twin', 'offRoute'] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type LayerFlags = Record<LayerId, boolean>;

export const DEFAULT_LAYERS: LayerFlags = { network: true, gps: true, snap: true, truth: true, onRoute: true, twin: true, offRoute: true };
