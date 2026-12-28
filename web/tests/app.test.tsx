import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { createApi, API } from '../src/lib/api';
import { REPLAY_LABEL, DATA_ATTRIBUTION_LINE, STORY_BUTTON } from '../src/lib/content';
import { GUIDE_STEPS } from '../src/lib/guide';
import { BEATS } from '../src/lib/story';
import { readData, tinyTrip } from './helpers';

// Leaflet needs a real layout engine; the map is covered by the browser check, not by jsdom. The stage is replaced by a recorder.
const stages: { trips: (string | null)[]; flags: unknown[]; split: (number | null)[]; fits: number } = { trips: [], flags: [], split: [], fits: 0 };
// The explainer has its own tests; here only the mounting contract matters: a default export that takes `theme`.
vi.mock('../src/explainer', () => ({ default: ({ theme }: { theme?: string }) => <h2>How it works ({theme})</h2> }));
vi.mock('../src/map/MapStage', () => ({
  MapStage: class {
    setTrip(t: { id: string } | null) {
      stages.trips.push(t?.id ?? null);
    }
    setFlags(f: unknown) {
      stages.flags.push(f);
    }
    setSplit(f: number | null) {
      stages.split.push(f);
    }
    fit() {
      stages.fits++;
    }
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
const calls = (f: unknown) => (f as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
const lastTrip = () => stages.trips[stages.trips.length - 1];

beforeEach(() => {
  window.location.hash = '#/replay'; // the map; the bare address is the Story page, tested in story-page.test.tsx
  stages.trips = [];
  stages.flags = [];
  stages.split = [];
  stages.fits = 0;
  try {
    window.localStorage.clear();
  } catch {
    /* ignore */
  }
});
afterEach(() => vi.restoreAllMocks());

const defaults = (): Record<string, () => Response> => ({
  [API.trips]: () => response({ ...index, mode: 'replay' }),
  [API.trip('00000007')]: () => response(readData('trips/00000007.json')),
});

const tripBtn = (id: string) => screen.findByRole('button', { name: new RegExp(`^Trip ${id}:`) });
const mapRegion = (id: string) => screen.findByRole('region', { name: new RegExp(`^Map of trip ${id}:`) });

describe('Replay view', () => {
  it('opens on the default trip with its heading, the replay label, paused and fully revealed, and no story on its own', async () => {
    render(<App api={createApi(fakeFetch(defaults()))} />);
    expect(screen.getAllByText(REPLAY_LABEL).length).toBeGreaterThan(0); // the line under the header
    expect(await mapRegion('00000007')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Trip 7 on the map' })).toBeInTheDocument();
    await waitFor(() => expect(lastTrip()).toBe('00000007'));
    expect(await tripBtn('00000007')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Replay from the start' })).toBeEnabled(); // nothing autoplays without the flag
    expect(screen.getByRole('slider', { name: /Replay position/ })).toHaveValue('677');
    expect(screen.getByRole('button', { name: STORY_BUTTON })).toBeEnabled();
    expect(screen.queryByRole('region', { name: 'The story' })).toBeNull();
  });

  it('shows a clear error and retries when the API is unreachable', async () => {
    let fail = true;
    const f = fakeFetch({
      ...defaults(),
      [API.trips]: () => {
        if (fail) throw new TypeError('network down');
        return response(index);
      },
    });
    render(<App api={createApi(f)} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The trip list could not be loaded');
    expect(alert).toHaveTextContent('/api/trips');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await mapRegion('00000007')).toBeInTheDocument();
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
    await mapRegion('00000007');
    expect(calls(f)).not.toContain(API.trip('00000052')); // lazy: the background warm-up has not started yet

    await user.click(await tripBtn('00000076')); // stays pending
    await waitFor(() => expect(calls(f)).toContain(API.trip('00000076')));
    expect(screen.getByRole('region', { name: /^Map of trip 00000007:/ })).toBeInTheDocument(); // the previous trip stays on screen
    await user.click(await tripBtn('00000052')); // switching aborts the pending request
    expect(signals[API.trip('00000076')]?.aborted).toBe(true);
    expect(await mapRegion('00000052')).toBeInTheDocument();
    await act(async () => release(response(readData('trips/00000076.json')))); // a late answer must not win
    expect(screen.getByRole('region', { name: /^Map of trip 00000052:/ })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/replay/00000052');

    const before = calls(f).filter((c) => c === API.trip('00000007')).length;
    await user.click(await tripBtn('00000007')); // cached: no new request
    expect(await mapRegion('00000007')).toBeInTheDocument();
    expect(calls(f).filter((c) => c === API.trip('00000007')).length).toBe(before);
  });

  it('shows the training trip without any accuracy figure and without a route to compare', async () => {
    window.location.hash = '#/replay/00000061';
    const f = fakeFetch({ [API.trips]: () => response(index), [API.trip('00000061')]: () => response(readData('trips/00000061.json')) });
    render(<App api={createApi(f)} />);
    expect(await mapRegion('00000061')).toBeInTheDocument();
    expect(await tripBtn('00000061')).toHaveTextContent('training');
    expect(screen.getByRole('region', { name: 'Scoreboard' })).toHaveTextContent('training trip');
    expect(screen.getByRole('button', { name: 'Before / after' })).toBeDisabled();
    const rail = screen.getByRole('region', { name: 'Pipeline stages' });
    expect(within(rail).getByRole('button', { name: /Nearest road/ })).toBeInTheDocument();
  });

  it('still opens the earlier #trip=<id> deep links and rewrites them', async () => {
    window.location.hash = '#trip=00000052';
    const f = fakeFetch({ [API.trips]: () => response(index), [API.trip('00000052')]: () => response(readData('trips/00000052.json')) });
    render(<App api={createApi(f)} />);
    expect(await mapRegion('00000052')).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe('#/replay/00000052'));
  });

  it('survives a trip file it cannot draw', async () => {
    const bad = tinyTrip({ id: '00000007' });
    delete bad.nodes;
    const f = fakeFetch({ [API.trips]: () => response(index), [API.trip('00000007')]: () => response(bad) });
    render(<App api={createApi(f)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  });

  it('lists every trip as a card with its length, points and accuracy', async () => {
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    const strip = screen.getByRole('region', { name: 'Trips' });
    expect(within(strip).getAllByRole('button')).toHaveLength((index.trips as unknown[]).length);
    expect(within(strip).getByRole('button', { name: /^Trip 00000052: .* points, .* accuracy$/ })).toBeInTheDocument();
  });

  it('opens and walks the guide, resumes where it was left, and does not offer it again once skipped', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    await user.click(screen.getByRole('button', { name: /^Guide/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`1 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: GUIDE_STEPS[0]!.title })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText(`2 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(within(dialog).getByText(`4 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(within(dialog).getByText(`3 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Guide/ })); // Escape remembered the step
    expect(within(await screen.findByRole('dialog')).getByText(`3 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('pathsnap.guide.v1') ?? '{}')).toMatchObject({ done: true });
  });

  it('ends the guide on its last step with a Done button', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    await user.click(screen.getByRole('button', { name: /^Guide/ }));
    for (let i = 0; i < GUIDE_STEPS.length - 1; i++) await user.keyboard('{ArrowRight}');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(`${GUIDE_STEPS.length} of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('runs the story from the button, steps it with Next, and leaves it with Escape', async () => {
    const user = userEvent.setup();
    const mm = (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList;
    vi.stubGlobal('matchMedia', mm); // reduced motion: the story waits for Next instead of running on the clock
    window.matchMedia = mm;
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    await user.click(screen.getByRole('button', { name: STORY_BUTTON }));
    const story = await screen.findByRole('region', { name: 'The story' });
    expect(within(story).getByText(BEATS[0]!.caption)).toBeInTheDocument();
    await user.click(within(story).getByRole('button', { name: 'Next' }));
    expect(within(story).getByText(BEATS[1]!.caption)).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(within(story).getByText(BEATS[2]!.caption)).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(within(story).getByText(BEATS[1]!.caption)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'The story' })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('pathsnap.visit.v1') ?? 'null')).not.toBeNull();
  });

  it('turns snap lines off from the keyboard', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    const layers = screen.getByRole('region', { name: 'Layers' });
    const snap = within(layers).getByRole('button', { name: /Snap lines/ });
    expect(snap).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('s');
    expect(snap).toHaveAttribute('aria-pressed', 'false');
  });

  it('drives the replay from the keyboard: arrows step by one fix, Shift by ten, and nothing plays by itself', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    const slider = screen.getByRole('slider', { name: /Replay position/ });
    expect(slider).toHaveValue('677');
    await user.keyboard('{Home}');
    expect(slider).toHaveValue('1');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(slider).toHaveValue('3');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(slider).toHaveValue('13');
    expect(screen.getByRole('region', { name: 'Scoreboard' })).toHaveTextContent('Fixes25/1,354'); // the shown point 13 is the 25th reading: the page draws every other one of 1,354
  });

  it('keeps the moment of the trip when the stage changes, and shows that stage\'s whole-trip figure next to the running one', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch({ ...defaults(), [API.story('00000007')]: () => response(readData('story/00000007.json')) }))} />);
    await mapRegion('00000007');
    const slider = screen.getByRole('slider', { name: /Replay position/ });
    await user.keyboard('{Home}{Shift>}{ArrowRight}{ArrowRight}{/Shift}'); // fix 21 of 677, paused
    expect(slider).toHaveValue('21');
    const rail = screen.getByRole('region', { name: 'Pipeline stages' });
    await user.click(within(rail).getByRole('button', { name: /^Classifier alone/ }));
    expect(slider).toHaveValue('21'); // not sent back to the start
    const board = screen.getByRole('region', { name: 'Scoreboard' });
    expect(board).toHaveTextContent('Classifier alone');
    expect(board).toHaveTextContent('whole trip: 89.4%');
    await user.click(within(rail).getByRole('button', { name: /^\+ HMM/ }));
    expect(slider).toHaveValue('21');
    expect(board).toHaveTextContent('whole trip: 93.9%');
  });

  it('shows the data credit in the footer, once', async () => {
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    expect(screen.getAllByText(DATA_ATTRIBUTION_LINE, { exact: false })).toHaveLength(1);
  });
});

describe('Navigation and theme', () => {
  it('moves between the sections with the hash, marks the current one and loads the other sections lazily', async () => {
    const user = userEvent.setup();
    const f = fakeFetch({ ...defaults(), [API.summary]: () => response(readData('summary.json')), [API.models]: () => response(readData('models.json')) });
    render(<App api={createApi(f)} />);
    await mapRegion('00000007');
    expect(calls(f)).not.toContain(API.models); // the model comparison loads with its section; the replay only reads the small summary for the story
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(nav).getByRole('link', { name: 'Map' })).toHaveAttribute('aria-current', 'page');
    await user.click(within(nav).getByRole('link', { name: 'Compare' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Compare' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Five model families' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Compare' })).toHaveAttribute('aria-current', 'page');
    expect(document.title).toMatch(/^Compare/);
    await user.click(within(nav).getByRole('link', { name: 'Method' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Method' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'How it works' })); // now reached from the Method page
    expect(await screen.findByRole('heading', { name: /^How it works/ })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Method' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Source' })).toHaveAttribute('href', expect.stringContaining('github.com/Saatwik-V/PathSnap-MapMatching'));
  });

  it('opens a trip from the Compare chart', async () => {
    window.location.hash = '#/compare';
    const user = userEvent.setup();
    const f = fakeFetch({ ...defaults(), [API.summary]: () => response(readData('summary.json')), [API.models]: () => response(readData('models.json')), [API.trip('00000052')]: () => response(readData('trips/00000052.json')) });
    render(<App api={createApi(f)} />);
    const rows = await screen.findAllByRole('button', { name: /^Trip 00000052:/ });
    await user.click(rows[0]!);
    expect(await mapRegion('00000052')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/replay/00000052');
  });

  it('keeps the page usable when the model comparison fails', async () => {
    window.location.hash = '#/compare';
    const f = fakeFetch({ [API.summary]: () => response(readData('summary.json')) });
    render(<App api={createApi(f)} />);
    expect(await screen.findByRole('heading', { name: 'Pipeline stages' })).toBeInTheDocument();
    expect(await screen.findByText('The model comparison could not be loaded')).toBeInTheDocument();
  });

  it('switches to the night chart, saves the choice and survives a blocked store', async () => {
    const user = userEvent.setup();
    render(<App api={createApi(fakeFetch(defaults()))} />);
    await mapRegion('00000007');
    const btn = screen.getByRole('button', { name: 'Night chart theme' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await user.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('pathsnap-theme')).toBe('dark');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    await user.click(btn);
    expect(document.documentElement.dataset.theme).toBe('light'); // the switch works even though it cannot be saved
  });

  it('starts from the saved theme', async () => {
    window.localStorage.setItem('pathsnap-theme', 'dark');
    render(<App api={createApi(fakeFetch(defaults()))} />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    await mapRegion('00000007');
  });
});
