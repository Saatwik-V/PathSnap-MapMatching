import { describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReplayApiMiddleware } from '../scripts/replay-api-plugin';
import { COLORS } from '../src/map/palette';

function call(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const mw = createReplayApiMiddleware();
    const res = { statusCode: 0, setHeader() {}, end: (b: string) => resolve({ status: res.statusCode, body: b }) } as unknown as ServerResponse;
    void mw({ url } as IncomingMessage, res, () => resolve({ status: -1, body: 'next' }));
  });
}

describe('dev API plugin', () => {
  it('serves the four public URLs from web/api/data', async () => {
    expect((await call('/api/health')).status).toBe(200);
    const trips = JSON.parse((await call('/api/trips')).body);
    expect(trips.mode).toBe('replay');
    expect(trips.trips).toHaveLength(11);
    expect(JSON.parse((await call('/api/trips/00000052')).body).id).toBe('00000052');
    expect(JSON.parse((await call('/api/summary')).body).student_test.n_trips).toBe(10);
  });
  it('refuses unknown trips and path tricks, and ignores other URLs', async () => {
    expect((await call('/api/trips/99999999')).status).toBe(404);
    expect((await call('/api/trips/..%2Fsummary')).status).toBe(404);
    expect((await call('/api/nope')).status).toBe(404);
    expect((await call('/index.html')).status).toBe(-1);
  });
});

/** WCAG relative luminance and contrast ratio. */
function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('palette contrast', () => {
  // OpenStreetMap's land colour, then the same after the page's grayscale filter, roughly.
  const bases = ['#f2efe9', '#edf0ee'];
  it.each([
    ['onRoute', COLORS.onRoute],
    ['twin', COLORS.twin],
    ['offRoute', COLORS.offRoute],
    ['truthBandSolid', COLORS.truthBandSolid],
    ['twinChevron', COLORS.twinChevron],
  ])('%s keeps 3:1 against the basemap (WCAG 1.4.11)', (_n, color) => {
    for (const base of bases) expect(contrast(color, base)).toBeGreaterThanOrEqual(3);
  });
  it('keeps body text at 4.5:1', () => {
    expect(contrast(COLORS.ink, '#f7f9f8')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(COLORS.inkSoft, '#f7f9f8')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#9c4200', '#f7f9f8')).toBeGreaterThanOrEqual(4.5);
  });
  it('keeps the GPS dots visible by their outline', () => {
    expect(contrast(COLORS.gpsStroke, '#f2efe9')).toBeGreaterThanOrEqual(3);
  });
});
