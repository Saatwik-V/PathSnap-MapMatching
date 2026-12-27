import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { API, createApi } from '../src/lib/api';
import { CHECKING, decodeHealth, describeHealth, judge, SLOW_MS, unreachable } from '../src/lib/health';
import { readBuildInfo } from '../src/lib/buildinfo';
import { formatRoute, parseHash } from '../src/lib/router';
import { readData } from './helpers';

vi.mock('../src/map/MapStage', () => ({
  MapStage: class {
    setTrip() {}
    setFlags() {}
    setSplit() {}
    fit() {}
    setTheme() {}
    setRevealWhole() {}
    setInsets() {}
    setReducedMotion() {}
    zoomBy() {}
    bind() {}
    setEffects() {}
    setMoment() {}
    setGhost() {}
    setPointFlags() {}
    setFromFix() {}
    setFollow() {}
    flyToPoint() {}
    focusFix() {}
    panToFix() {}
    pulseSwap() {}
    fixNear() {
      return null;
    }
    map = { getZoom: () => 14 };
    destroy() {}
  },
}));

const GOOD = { status: 'ok', mode: 'replay', trips: 11, data_version: 'abc123def456' };

describe('health decoding and judging', () => {
  it('reads the fields it knows and nulls the rest', () => {
    expect(decodeHealth(GOOD)).toEqual({ status: 'ok', mode: 'replay', trips: 11, dataVersion: 'abc123def456' });
    expect(decodeHealth({ status: 'ok' })).toEqual({ status: 'ok', mode: null, trips: null, dataVersion: null });
    expect(decodeHealth({ status: 'ok', trips: -1, data_version: '' })!.trips).toBeNull();
    expect(decodeHealth(null)).toBeNull();
    expect(decodeHealth([1])).toBeNull();
  });
  it('is live for a fast ok answer, amber for a slow or odd one, red for none', () => {
    const info = decodeHealth(GOOD);
    expect(judge(info, 120, 1).level).toBe('live');
    expect(judge(info, SLOW_MS + 1, 1)).toMatchObject({ level: 'degraded', problem: expect.stringContaining('slow') });
    expect(judge(decodeHealth({ status: 'starting' }), 50, 1)).toMatchObject({ level: 'degraded', problem: expect.stringContaining('starting') });
    expect(judge(null, 50, 1).level).toBe('degraded');
    expect(unreachable('Could not reach /api/health', null, 1).level).toBe('down');
  });
  it('words the tooltip from what the answer holds, leaving out what it lacks', () => {
    expect(describeHealth(judge(decodeHealth(GOOD), 100, 1)).title).toBe('Replay API live, 11 trips, data version abc123def456');
    expect(describeHealth(judge(decodeHealth({ status: 'ok' }), 100, 1)).title).toBe('Replay API live');
    expect(describeHealth(unreachable('Could not reach /api/health', null, 1)).title).toMatch(/not reachable/);
    expect(describeHealth(CHECKING).label).toBe('Checking API');
  });
});

describe('build info', () => {
  it('reports no commit when the build did not run on Vercel, and never invents one', () => {
    const b = readBuildInfo();
    expect(b.commit).toBeNull();
    expect(b.commitUrl).toBeNull();
    expect(b.builtAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('system route', () => {
  it('parses and formats #/system', () => {
    expect(parseHash('#/system')).toEqual({ view: 'system' });
    expect(formatRoute({ view: 'system' })).toBe('#/system');
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const index = readData('index.json');

function fetchWith(health: () => Response | Promise<Response>) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u === API.health) return init?.method === 'HEAD' ? new Response(null, { status: 200 }) : health();
    if (init?.method === 'HEAD') return new Response(null, { status: u === API.models ? 503 : 200 });
    if (u === API.trips) return json({ ...(index as object), mode: 'replay' });
    return json({ detail: 'not found' }, 404);
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => vi.restoreAllMocks());

describe('the header status dot and the System page', () => {
  it('shows a live dot with the plain tooltip once /api/health answers', async () => {
    render(<App api={createApi(fetchWith(() => json(GOOD)))} />);
    const dot = await screen.findByRole('link', { name: /Replay API live, 11 trips, data version abc123def456/ });
    expect(dot).toHaveAttribute('href', '#/system');
    expect(dot).toHaveAttribute('title', 'Replay API live, 11 trips, data version abc123def456');
    expect(within(dot).getByText('API live')).toBeInTheDocument();
  });
  it('turns red with plain wording when the API cannot be reached', async () => {
    render(<App api={createApi(fetchWith(() => Promise.reject(new TypeError('network'))))} />);
    const dot = await screen.findByRole('link', { name: /Replay API not reachable/ });
    expect(dot).toHaveClass('is-down');
    expect(within(dot).getByText('API not reachable')).toBeInTheDocument();
  });
  it('turns amber when the API answers with something other than ok', async () => {
    render(<App api={createApi(fetchWith(() => json({ status: 'degraded', mode: 'replay' })))} />);
    const dot = await screen.findByRole('link', { name: /something looks off/ });
    expect(dot).toHaveClass('is-degraded');
  });
  it('opens the System page from the dot with the live facts, the endpoint table and the honest note', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fetchWith(() => json(GOOD)))} />);
    await user.click(await screen.findByRole('link', { name: /Replay API live/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'System' })).toBeInTheDocument();
    expect(document.title).toMatch(/^System/);
    const live = screen.getByRole('heading', { name: 'Is it running?' }).closest('section')!;
    expect(await within(live).findByText('abc123def456')).toBeInTheDocument();
    expect(within(live).getByText('11')).toBeInTheDocument();
    // the endpoint table: models answers 503 in this fake, the others 200
    await waitFor(() => expect(within(live).getByRole('row', { name: /\/api\/models/ })).toHaveTextContent('503 error'));
    expect(within(live).getByRole('row', { name: /\/api\/trips\b/ })).toHaveTextContent('200 ok');
    expect(screen.getByText(/It does not match anything live/)).toBeInTheDocument();
    expect(screen.getAllByText(/no database/).length).toBeGreaterThan(0);
    expect(within(screen.getByRole('heading', { name: 'Look at it yourself' }).closest('section')!).getByRole('link', { name: 'Source code on GitHub' })).toHaveAttribute('href', expect.stringContaining('github.com/Saatwik-V/PathSnap-MapMatching'));
    expect(screen.getByText(/This build carries no commit or branch/)).toBeInTheDocument();
  });
  it('checks again on request', async () => {
    window.location.hash = '#/system';
    const user = userEvent.setup();
    const f = fetchWith(() => json(GOOD));
    render(<App api={createApi(f)} />);
    const btn = await screen.findByRole('button', { name: 'Check again' });
    const before = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]) === API.health && c[1]?.method !== 'HEAD').length;
    await user.click(btn);
    await waitFor(() => {
      const n = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]) === API.health && c[1]?.method !== 'HEAD').length;
      expect(n).toBe(before + 1);
    });
    expect(await screen.findByRole('button', { name: 'Check again' })).toBeEnabled();
  });
  it('lists System in the navigation', async () => {
    render(<App api={createApi(fetchWith(() => json(GOOD)))} />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    expect(within(nav).getByRole('link', { name: 'System' })).toHaveAttribute('href', '#/system');
  });
});
