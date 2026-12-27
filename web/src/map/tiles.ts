import L from 'leaflet';
import type { Theme } from '../lib/theme';

/**
 * The page tones the OpenStreetMap tiles down (and inverts them for the night chart) so the overlay stands out. Doing that with a CSS filter on
 * the tile pane makes the browser re-filter the whole pane every time a canvas above it changes, which halves the replay's frame rate where the
 * compositor is software-only. Here each tile is filtered once, when it loads, by drawing it into a canvas with the same filter. The CSS filter
 * in app.css stays as the fallback for browsers whose canvas has no `filter` property.
 */
export const TILE_FILTERS: Record<Theme, string> = {
  light: 'grayscale(0.85) contrast(0.88) brightness(1.06)',
  dark: 'invert(1) hue-rotate(180deg) grayscale(0.5) brightness(1.2) contrast(0.82)',
};

export function canvasFilterSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const ctx = document.createElement('canvas').getContext('2d');
  return !!ctx && 'filter' in ctx;
}

export class FilteredTileLayer extends L.TileLayer {
  private theme: Theme = 'light';
  private readonly baked: boolean;

  constructor(url: string, options: L.TileLayerOptions) {
    super(url, options);
    this.baked = canvasFilterSupported();
  }

  get bakesFilter(): boolean {
    return this.baked;
  }

  setTheme(theme: Theme): void {
    if (theme === this.theme) return;
    this.theme = theme;
    if (this.baked) this.redraw();
  }

  override createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    if (!this.baked) return super.createTile(coords, done);
    const size = this.getTileSize();
    const canvas = document.createElement('canvas');
    canvas.className = 'leaflet-tile';
    canvas.width = size.x;
    canvas.height = size.y;
    canvas.setAttribute('role', 'presentation');
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.filter = TILE_FILTERS[this.theme];
        ctx.drawImage(img, 0, 0, size.x, size.y);
      }
      done(undefined, canvas);
    };
    img.onerror = () => done(new Error('tile failed to load'), canvas);
    img.src = this.getTileUrl(coords);
    return canvas;
  }
}
