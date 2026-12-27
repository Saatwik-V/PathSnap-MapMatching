import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { createApi, API } from '../src/lib/api';
import { REPLAY_LABEL } from '../src/lib/content';
import { readData, tinyTrip } from './helpers';

// Leaflet needs a real layout engine; the map is covered by the browser check, not by jsdom.
vi.mock('../src/map/MapView', () => ({
  MapView: ({ trip, shown }: { trip: { id: string } | null; shown: number }) => (
    <div data-testid="map" data-trip={trip?.id ?? ''} data-shown={shown} />
  ),
}));

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const index = readData('index.json') as { trips: unknown[] };

function fakeFetch(handlers: Record<string, () => Response | Promise<Response>>) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const h = handlers[u];
    if (!h) return response({ detail: 'not found' }, 404);
    return h();
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => vi.restoreAllMocks());

describe('App', () => {
  it('opens on the default trip with the replay label and a trip selector', async () => {
    const f = fakeFetch({
      [API.trips]: () => response({ ...index, mode: 'replay' }),
      [API.trip('00000007')]: () => response(readData('trips/00000007.json')),
    });
    render(<App api={createApi(f)} />);
    expect(screen.getByText(REPLAY_LABEL)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'));
    expect(screen.getByRole('combobox', { name: 'Trip' })).toHaveValue('00000007');
    expect(screen.getByRole('heading', { name: 'Trip 00000007' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replay' })).toBeEnabled(); // fully revealed and paused: nothing autoplays
    expect(screen.getByTestId('map')).toHaveAttribute('data-shown', '677');
  });

  it('shows a clear error and retries when the API is unreachable', async () => {
    let fail = true;
    const f = fakeFetch({
      [API.trips]: () => {
        if (fail) throw new TypeError('network down');
        return response(index);
      },
      [API.trip('00000007')]: () => response(readData('trips/00000007.json')),
    });
    render(<App api={createApi(f)} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The trip list could not be loaded');
    expect(alert).toHaveTextContent('/api/trips');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('loads a trip only when it is selected, caches it, and aborts the one in flight', async () => {
    const signals: Record<string, AbortSignal | undefined> = {};
    let release: (r: Response) => void = () => {};
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      signals[u] = init?.signal ?? undefined;
      if (u === API.trips) return response(index);
      if (u === API.trip('00000007')) return response(readData('trips/00000007.json'));
      if (u === API.trip('00000052')) return response(readData('trips/00000052.json'));
      if (u === API.trip('00000076')) return new Promise<Response>((res) => (release = res));
      return response({}, 404);
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const user = userEvent.setup();
    render(<App api={createApi(f)} />);
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'));
    const calls = () => (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(calls()).not.toContain(API.trip('00000052')); // lazy: not fetched yet

    const select = screen.getByRole('combobox', { name: 'Trip' });
    await user.selectOptions(select, '00000076'); // stays pending
    await waitFor(() => expect(calls()).toContain(API.trip('00000076')));
    expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'); // previous trip stays on screen
    await user.selectOptions(select, '00000052'); // switching aborts the pending request
    expect(signals[API.trip('00000076')]?.aborted).toBe(true);
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000052'));
    await act(async () => release(response(readData('trips/00000076.json')))); // a late answer must not win
    expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000052');

    const before = calls().filter((c) => c === API.trip('00000007')).length;
    await user.selectOptions(select, '00000007'); // cached: no new request
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'));
    expect(calls().filter((c) => c === API.trip('00000007')).length).toBe(before);
  });

  it('shows the training trip without any accuracy figure', async () => {
    window.location.hash = '#trip=00000061';
    const f = fakeFetch({
      [API.trips]: () => response(index),
      [API.trip('00000061')]: () => response(readData('trips/00000061.json')),
    });
    render(<App api={createApi(f)} />);
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000061'));
    expect(screen.getByText(/no accuracy figure/i)).toBeInTheDocument();
    expect(screen.queryByText('Strict accuracy')).toBeNull();
  });

  it('switches to the summary tab and loads it on demand', async () => {
    const f = fakeFetch({
      [API.trips]: () => response(index),
      [API.trip('00000007')]: () => response(readData('trips/00000007.json')),
      [API.summary]: () => response(readData('summary.json')),
    });
    const user = userEvent.setup();
    render(<App api={createApi(f)} />);
    await waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-trip', '00000007'));
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))).not.toContain(API.summary);
    await user.click(screen.getByRole('tab', { name: 'All ten trips' }));
    expect(await screen.findByRole('heading', { name: /Across 10 student-test trips/ })).toBeInTheDocument();
  });

  it('survives a trip file it cannot draw', async () => {
    const bad = tinyTrip({ id: '00000007' });
    delete bad.nodes;
    const f = fakeFetch({ [API.trips]: () => response(index), [API.trip('00000007')]: () => response(bad) });
    render(<App api={createApi(f)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  });
});
