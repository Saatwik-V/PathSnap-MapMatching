import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { twinTotals, shapes } from 'virtual:trip-facts';
import App from '../src/App';
import { API, createApi } from '../src/lib/api';
import { CAVEAT_CONNECTED, CAVEAT_DEV, CAVEAT_LENIENT, HEADLINE, REPLAY_LABEL } from '../src/lib/content';
import { decodeTrip } from '../src/lib/decode';
import { buildScene, pickStretch, project, springStep, STRETCH_LENGTH } from '../src/lib/scene';
import { decodeStory } from '../src/lib/storyData';
import { rightOf } from '../src/components/story/drawScene';
import { stageOfHash } from '../src/hooks/useStages';
import { STAGES } from '../src/lib/storySections';
import { readData } from './helpers';

const trip = decodeTrip(readData('trips/00000076.json'));
const story = decodeStory(readData('story/00000076.json'), trip)!;

describe('the stretch the story is drawn on', () => {
  const start = pickStretch(trip, story);
  const scene = buildScene(trip, story, start)!;
  const wrong = (codes: number[]) => codes.filter((c) => c !== 0).length;

  it('is one where the HMM recovers readings the classifier got wrong, small enough to see the noise', () => {
    expect(scene.readings).toHaveLength(STRETCH_LENGTH);
    expect(wrong(scene.stages.classifier.code)).toBeGreaterThan(wrong(scene.stages.hmm.code));
    expect(scene.stages.repair.code).toEqual(scene.stages.hmm.code); // repair never changes a reading's road
    expect(scene.worst.metres).toBeGreaterThan(10);
    expect(scene.fixes.length).toBeGreaterThan(0);
  });
  it('takes every road from the saved files: flags match the story, snapped points lie on the chosen road', () => {
    const code = story.stages.hmm!.code;
    expect(scene.stages.hmm.code).toEqual(Array.from(code.slice(start, start + STRETCH_LENGTH)));
    scene.stages.hmm.snapped.forEach((p, i) => {
      const q = project(p, scene.stages.hmm.chosen[i]!);
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(1e-6);
    });
  });
  it('gives nothing for a trip without stage routes', () => {
    expect(buildScene(trip, { ...story, stages: {} }, 0)).toBeNull();
  });
});

describe('drawing helpers', () => {
  it('offsets an arc to the right of travel, so twins sit on opposite sides', () => {
    const east = rightOf({ x: 0, y: 0 }, { x: 10, y: 0 }, 5); // screen y grows downwards, so right of east is down
    const west = rightOf({ x: 10, y: 0 }, { x: 0, y: 0 }, 5);
    expect(east.y).toBeCloseTo(5);
    expect(west.y).toBeCloseTo(-5);
  });
  it('a spring settles on its target and reports it', () => {
    const p = { x: 0, y: 0 };
    const v = { x: 0, y: 0 };
    let steps = 0;
    while (!springStep(p, v, { x: 100, y: -40 }, 1 / 60) && steps < 600) steps++;
    expect(steps).toBeLessThan(120); // under two seconds at 60 frames a second
    expect(p).toEqual({ x: 100, y: -40 });
  });
});

describe('facts derived at build time', () => {
  it('adds up to the published counts', () => {
    const summary = readData('summary.json') as { student_test: { pooled_over_points: { wrong_points: number } } };
    expect(twinTotals.hmm!.wrong).toBe(summary.student_test.pooled_over_points.wrong_points);
    expect(twinTotals.hmm!.twin / twinTotals.hmm!.wrong).toBeCloseTo(0.4012, 3);
    expect(Object.values(shapes).every((d) => d.startsWith('M'))).toBe(true);
    expect(Object.keys(shapes)).toHaveLength(11);
  });
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const answers: Record<string, unknown> = {
  [API.trips]: readData('index.json'),
  [API.summary]: readData('summary.json'),
  [API.trip('00000076')]: readData('trips/00000076.json'),
  [API.story('00000076')]: readData('story/00000076.json'),
};
const fakeApi = () => createApi(vi.fn(async (u: string | URL | Request) => (String(u) in answers ? json(answers[String(u)]) : json({ detail: 'not found' }, 404))) as unknown as typeof fetch);

beforeEach(() => {
  window.location.hash = '';
});

describe('the Story page', () => {
  it('opens on the first section with the headline, the replay label and a drawing of a real stretch', async () => {
    render(<App api={fakeApi()} />);
    expect(screen.getByRole('heading', { level: 1, name: HEADLINE })).toBeInTheDocument();
    expect(screen.getByText(REPLAY_LABEL)).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /A stretch of trip 76/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The dots' })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('1 of 6')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/story/dots');
    expect(screen.getByRole('link', { name: 'Open this trip on the map' })).toHaveAttribute('href', '#/replay/00000076');
  });
  it('walks the sections with Next, Back, the tabs and the arrow keys, one browser history entry each', async () => {
    const user = userEvent.setup();
    render(<App api={fakeApi()} />);
    await screen.findByRole('img', { name: /A stretch of trip 76/ });
    await user.click(screen.getByRole('button', { name: 'Next: Nearby roads' }));
    expect(window.location.hash).toBe('#/story/roads');
    expect(screen.getByRole('heading', { name: 'Several roads fit each dot' })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(window.location.hash).toBe('#/story/classifier');
    expect(screen.getByRole('heading', { name: /A classifier picks/ })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Joined up' }));
    expect(window.location.hash).toBe('#/story/repair');
    expect(screen.getByText(/bridging road pieces in this stretch/)).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('link', { name: 'The whole trip' })).toHaveAttribute('aria-current', 'step');
    await user.click(screen.getByRole('button', { name: 'Back: One dot at a time' }));
    expect(screen.getByRole('link', { name: 'One dot at a time' })).toHaveAttribute('aria-current', 'step');
  });
  it('steps through the wrong picks of a stage and says what each one is', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/story/classifier';
    render(<App api={fakeApi()} />);
    await screen.findByRole('img', { name: /A stretch of trip 76/ });
    await user.click(screen.getByRole('button', { name: 'Find a wrong pick' }));
    expect(screen.getByText(/^Reading \d+ of 24: the classifier chose/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ HMM' }));
    expect(screen.getByRole('button', { name: '+ HMM' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('shows the saved figures of the picked trip on the scores section and changes with the tile', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/story/scores';
    render(<App api={fakeApi()} />);
    const board = await screen.findByRole('group', { name: 'Trip 7' });
    for (const c of [CAVEAT_LENIENT, CAVEAT_DEV, CAVEAT_CONNECTED]) expect(screen.getByText(c)).toBeInTheDocument();
    for (const v of ['49.8%', '89.4%', '93.9%']) expect(within(board).getAllByText(v, { selector: '.sr-only' }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /13\.5 km, trip 76$/ }));
    expect(screen.getByRole('group', { name: 'Trip 76' })).toHaveTextContent('1,486 readings');
    expect(screen.getByRole('link', { name: 'Open this trip on the map' })).toHaveAttribute('href', '#/replay/00000076');
    await user.click(screen.getByRole('button', { name: 'Walk trip 76 through the stages' }));
    expect(window.location.hash).toBe('#/story/dots');
    expect(await screen.findByRole('img', { name: /A stretch of trip 76/ })).toBeInTheDocument();
  });
  it('says so, with a way to retry, when the API is down', async () => {
    render(<App api={createApi(vi.fn(async () => Promise.reject(new TypeError('down'))) as unknown as typeof fetch)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The trip list could not be loaded');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('where a section lives in the address', () => {
  const stages = STAGES;
  it('names the first section for the bare address and #/story, the section for #/story/<id>, and none for another page', () => {
    expect(stageOfHash('', stages)).toBe('dots');
    expect(stageOfHash('#/', stages)).toBe('dots');
    expect(stageOfHash('#/story', stages)).toBe('dots');
    expect(stageOfHash('#/story/hmm', stages)).toBe('hmm');
    expect(stageOfHash('#/story/nonsense', stages)).toBeNull();
    expect(stageOfHash('#/replay/00000007', stages)).toBeNull();
  });
});
