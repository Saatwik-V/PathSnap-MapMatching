import { describe, expect, it, vi } from 'vitest';
import { API, createApi } from '../src/lib/api';
import { decodeTrip } from '../src/lib/decode';
import { analyseTrip } from '../src/lib/analysis';
import { liveNumbers } from '../src/lib/scoreboard';
import { STAGE_ORDER, countUp, resolveStage, stageRows, storyNumbers } from '../src/lib/stages';
import { decodeStory } from '../src/lib/storyData';
import { decodeSummary } from '../src/lib/summary';
import { inspectorIndex, momentFacts, nearbyRoads, nearestInspected, pickBusyFix, shownIndexOf, stepInspected } from '../src/lib/moment';
import type { TripIndexEntry } from '../src/lib/types';
import { pointsStoryFile, readData, tinyTrip } from './helpers';

const full = () => {
  const trip = decodeTrip(readData('trips/00000007.json'));
  return { trip, story: decodeStory(readData('story/00000007.json'), trip)! };
};
const points = () => {
  const trip = decodeTrip(readData('trips/00000000.json'));
  return { trip, story: decodeStory(pointsStoryFile('00000000'), trip)! };
};
const entries = (readData('index.json') as { trips: TripIndexEntry[] }).trips;
const entry = (id: string) => entries.find((e) => e.id === id);

describe('decoding a story file', () => {
  it('reads a level "full" file: four stages with routes, flags aligned to the shown points, and inspector geometry', () => {
    const { trip, story } = full();
    expect(story.level).toBe('full');
    expect(Object.keys(story.stages)).toEqual(STAGE_ORDER);
    for (const id of STAGE_ORDER) {
      const st = story.stages[id]!;
      expect(st.code).toHaveLength(trip.gps.count);
      expect(st.running).toHaveLength(trip.gps.count);
      expect(st.route).not.toBeNull();
      expect(st.accuracy).toBeCloseTo(st.nCorrect / story.nTotal, 4);
    }
    expect(story.inspector.fixes.length).toBeGreaterThan(0);
    expect(story.inspector.fixes.some((f) => f.world !== null)).toBe(true);
  });

  it('reads a level "points" file: only nearest and classifier, flags but no routes', () => {
    const { trip, story } = points();
    expect(story.level).toBe('points');
    expect(Object.keys(story.stages).sort()).toEqual(['classifier', 'nearest']);
    expect(story.stages.nearest!.route).toBeNull();
    expect(story.stages.nearest!.code).toHaveLength(trip.gps.count);
    expect(story.inspector.fixes.every((f) => f.world === null)).toBe(true);
  });

  it('keeps the running count monotone and consistent with the stage total', () => {
    const { story } = full();
    const st = story.stages.classifier!;
    for (let i = 1; i < st.running.length; i++) expect(st.running[i]!).toBeGreaterThanOrEqual(st.running[i - 1]!);
    expect(st.running[st.running.length - 1]!).toBeLessThanOrEqual(st.nCorrect);
  });

  it('refuses a file for another trip, one that does not line up with the shown points, and one it cannot read', () => {
    const { trip } = full();
    const raw = readData('story/00000007.json') as { n_shown: number; id: string };
    expect(decodeStory({ ...raw, id: '00000052' }, trip)).toBeNull();
    expect(decodeStory({ ...raw, n_shown: raw.n_shown + 1 }, trip)).toBeNull();
    expect(decodeStory(null, trip)).toBeNull();
    expect(decodeStory({ id: trip.id, level: 'weird', n_total: 1, stages: {} }, trip)).toBeNull();
    expect(decodeStory([], trip)).toBeNull();
    const other = decodeTrip(readData('trips/00000052.json'));
    expect(decodeStory(raw, other)).toBeNull();
  });
});

describe('GET /api/trips/{id}/story', () => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  const routes = (story: () => Response) =>
    vi.fn(async (u: string | URL | Request) => {
      const url = String(u);
      if (url === API.trip('00000007')) return json(readData('trips/00000007.json'));
      if (url === API.story('00000007')) return story();
      return json({}, 404);
    }) as unknown as typeof fetch;

  it('serves the decoded story once its trip is loaded, and caches it', async () => {
    const f = routes(() => json(readData('story/00000007.json')));
    const api = createApi(f);
    expect(await api.getStory('00000007')).toBeNull(); // trip not loaded yet: nothing to align against
    await api.getTrip('00000007');
    const s = await api.getStory('00000007');
    expect(s?.level).toBe('full');
    await api.getStory('00000007');
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]) === API.story('00000007'))).toHaveLength(1);
  });

  it('answers null, not an error, when the endpoint is missing (404) or the file is unusable', async () => {
    const api = createApi(routes(() => json({ detail: 'no story' }, 404)));
    await api.getTrip('00000007');
    expect(await api.getStory('00000007')).toBeNull();
    const bad = createApi(routes(() => json({ id: '00000007', level: 'full', n_total: 5, n_shown: 3, stages: {} })));
    await bad.getTrip('00000007');
    expect(await bad.getStory('00000007')).toBeNull();
  });

  it('lets an abort through so a superseded request is not mistaken for "no story"', async () => {
    const f = vi.fn(async (u: string | URL | Request) => {
      if (String(u) === API.trip('00000007')) return json(readData('trips/00000007.json'));
      throw new DOMException('aborted', 'AbortError');
    }) as unknown as typeof fetch;
    const api = createApi(f);
    await api.getTrip('00000007');
    await expect(api.getStory('00000007')).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the stage rows', () => {
  it('with a story file: story accuracy for every stage, routes only where the story has them', () => {
    const { trip, story } = full();
    const rows = stageRows(trip, story, entry('00000007'));
    expect(rows.map((r) => r.id)).toEqual(STAGE_ORDER);
    expect(rows.every((r) => r.basis === 'story' && r.accuracy !== null && r.hasFlags && r.hasRoute)).toBe(true);
    const acc = rows.map((r) => r.accuracy!);
    expect(acc[0]!).toBeLessThan(acc[1]!); // nearest < classifier
    expect(acc[1]!).toBeLessThan(acc[2]!); // classifier < hmm
    expect(acc[3]).toBe(acc[2]); // repair never changes which road a point is on
  });

  it('on a "points" trip: flags for nearest and classifier only; hmm and repair keep the aggregate, with no flags and no route of their own', () => {
    const { trip, story } = points();
    const rows = stageRows(trip, story, entry('00000000'));
    const [nearest, classifier, hmm, repair] = rows as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
    expect(nearest.hasFlags && classifier.hasFlags).toBe(true);
    expect(nearest.hasRoute || classifier.hasRoute).toBe(false);
    expect(hmm.hasFlags || repair.hasFlags).toBe(false);
    expect(hmm.hasRoute).toBe(false);
    expect(repair.hasRoute).toBe(true); // the final route is the trip's own saved route
    expect(hmm.basis).toBe('metrics');
    expect(hmm.accuracy).toBeCloseTo(entry('00000000')!.hmm_accuracy as number, 3);
  });

  it('with no story file: classifier and HMM from the trip metrics, nearest from the index, never a made-up figure', () => {
    const trip = decodeTrip(readData('trips/00000007.json'));
    const rows = stageRows(trip, null, entry('00000007'));
    expect(rows[1]!.basis).toBe('metrics');
    expect(rows[2]!.basis).toBe('metrics');
    expect(['index', 'shown-points']).toContain(rows[0]!.basis);
    const bare = stageRows(trip, null, undefined);
    expect(bare.every((r) => r.accuracy === null || r.basis !== 'story')).toBe(true);
  });

  it('gives the training trip no figure at all', () => {
    const trip = decodeTrip(readData('trips/00000061.json'));
    const rows = stageRows(trip, null, entry('00000061'));
    expect(rows.every((r) => r.accuracy === null && r.continuity === null && r.basis === 'none')).toBe(true);
  });

  it('shows a trip with no metrics as unknown, never zero or NaN', () => {
    const trip = decodeTrip(tinyTrip({ metrics: {} }));
    for (const r of stageRows(trip, null)) expect(r.accuracy).toBeNull();
  });
});

describe('resolving one stage for the map', () => {
  it('uses the stage route and flags when the story has them', () => {
    const { trip, story } = full();
    const v = resolveStage(trip, story, 'hmm');
    expect(v.ownRoute).toBe(true);
    expect(v.route).toBe(story.stages.hmm!.route);
    expect(v.code).toBe(story.stages.hmm!.code);
    expect(v.running).not.toBeNull();
    expect(v.noRoute).toBe(false);
  });
  it('shows the final route faded (not its own) for a stage with no route, and hides the route for the nearest road', () => {
    const { trip, story } = points();
    const c = resolveStage(trip, story, 'classifier');
    expect(c.ownRoute).toBe(false);
    expect(c.route).toBe(trip.pred);
    expect(c.code).not.toBeNull();
    expect(resolveStage(trip, story, 'nearest').noRoute).toBe(true);
    const h = resolveStage(trip, story, 'hmm');
    expect(h.code).toBeNull(); // no flags: the scoreboard falls back to the aggregate
    expect(h.ownRoute).toBe(false);
  });
  it('without any story, takes the nearest-road flags from the trip file when it has them', () => {
    const trip = decodeTrip(readData('trips/00000007.json'));
    const v = resolveStage(trip, null, 'nearest');
    expect(v.code === null || v.code.length === trip.gps.count).toBe(true);
    expect(v.running).toBeNull();
    expect(resolveStage(trip, null, 'classifier').code).toBeNull();
  });
});

describe('the numbers the story counts up', () => {
  it('come from the summary and stay null when it lacks them', () => {
    const n = storyNumbers(decodeSummary(readData('summary.json')));
    expect(n.nearest).toBeCloseTo(51.8, 1);
    expect(n.classifier).toBeCloseTo(86.3, 1);
    expect(n.hmm).toBeCloseTo(88.9, 1);
    expect(n.repairContinuity).toBeCloseTo(99.0, 1);
    expect(storyNumbers(null)).toEqual({ nearest: null, classifier: null, hmm: null, repairContinuity: null, joinedBefore: null });
  });
  it('count up smoothly and clamp', () => {
    expect(countUp(10, 20, 0)).toBe(10);
    expect(countUp(10, 20, 1)).toBe(20);
    expect(countUp(10, 20, 2)).toBe(20);
    expect(countUp(10, 20, -1)).toBe(10);
    expect(countUp(10, 20, 0.5)).toBeGreaterThan(15); // eased out: fast first
  });
});

describe('the live scoreboard numbers', () => {
  const at = (shown: number, t = 0) => ({ shown, t });
  it('without flags: no right or wrong counts at all, only distance, readings and the arc-level wrong-side count', () => {
    const trip = decodeTrip(readData('trips/00000007.json'));
    const a = analyseTrip(trip);
    const l = liveNumbers(trip, a, at(300, trip.gps.span ?? 0), false);
    expect([l.right, l.wrong, l.wrongTwin, l.rightShare]).toEqual([null, null, null, null]);
    expect(l.fixes).toBeGreaterThan(0);
    expect(l.fixTotal).toBe(1354);
    expect(l.twinArcs).not.toBeNull();
  });

  it('with the story flags: right so far counts over every observation passed and ends at the stage total', () => {
    const { trip, story } = full();
    const a = analyseTrip(trip);
    const st = story.stages.classifier!;
    const end = liveNumbers(trip, a, at(trip.gps.count, trip.gps.span ?? 0), true, st.code, st.running);
    expect(end.right).toBe(st.running[trip.gps.count - 1]);
    expect(end.right! + end.wrong!).toBe(end.fixes);
    expect(end.rightShare!).toBeGreaterThan(0.8);
    expect(end.rightShare!).toBeLessThan(0.95);
    const early = liveNumbers(trip, a, at(10), false, st.code, st.running);
    expect(early.fixes).toBeLessThan(end.fixes);
    expect(early.right! + early.wrong!).toBe(early.fixes);
  });

  it('with flags only (the nearest-road fallback), counts over the shown fixes passed', () => {
    const { trip } = points();
    const a = analyseTrip(trip);
    const code = Uint8Array.from({ length: trip.gps.count }, (_, i) => (i % 4 === 0 ? 1 : 0));
    const l = liveNumbers(trip, a, at(8), false, code, null);
    expect(l.wrong).toBe(2);
    expect(l.right).toBe(6);
    expect(l.rightShare).toBeCloseTo(0.75, 5);
  });

  it('is zero before the first fix and never NaN', () => {
    const { trip, story } = full();
    const a = analyseTrip(trip);
    const l = liveNumbers(trip, a, at(0), false, story.stages.nearest!.code, story.stages.nearest!.running);
    expect(l.fixes).toBe(0);
    expect(Number.isNaN(l.distance)).toBe(false);
    expect(l.rightShare === null || Number.isFinite(l.rightShare)).toBe(true);
  });
});

describe('the moment inspector helpers', () => {
  it('finds nearby roads sorted by distance, within the radius, and caches nothing wrong between fixes', () => {
    const { trip } = full();
    const a = analyseTrip(trip);
    const r = nearbyRoads(trip, a, 100);
    expect(r.length).toBeGreaterThan(0);
    for (let i = 1; i < r.length; i++) expect(r[i]!.dist).toBeGreaterThanOrEqual(r[i - 1]!.dist);
    expect(r.every((x) => x.dist <= 120)).toBe(true);
    expect(nearbyRoads(trip, a, 100)).toEqual(r);
  });

  it('picks a busy fix inside the trip, where several roads are close', () => {
    const { trip } = full();
    const a = analyseTrip(trip);
    const f = pickBusyFix(trip, a);
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(trip.gps.count);
    expect(nearbyRoads(trip, a, f, 10, 45).length).toBeGreaterThanOrEqual(2);
  });

  it('maps observation indices to shown fixes, with and without saved indices', () => {
    const { trip } = full();
    expect(shownIndexOf(trip, 0)).toBe(0);
    expect(shownIndexOf(trip, 1353)).toBe(trip.gps.count - 1);
    expect(shownIndexOf(trip, 100)).toBe(50);
    const noObs = { ...trip, gps: { ...trip.gps, obs: null } };
    expect(shownIndexOf(noObs, 100)).toBe(50);
  });

  it('steps between inspected fixes and clamps at both ends', () => {
    const shown = [5, 20, 40];
    expect(nearestInspected(shown, 22)).toBe(20);
    expect(nearestInspected([], 22)).toBe(22);
    expect(stepInspected(shown, 20, 1)).toBe(40);
    expect(stepInspected(shown, 20, -1)).toBe(5);
    expect(stepInspected(shown, 5, -1)).toBe(5);
    expect(stepInspected(shown, 40, 1)).toBe(40);
    expect(stepInspected([], 7, 1)).toBe(8);
  });

  it('uses the model\u2019s own candidates only when the file has road geometry for them', () => {
    const f = full();
    const a = analyseTrip(f.trip);
    const { shown } = inspectorIndex(f.trip, f.story);
    const withGeometry = momentFacts(f.trip, a, shown[0]!, f.story, null)!;
    expect(withGeometry.cands).not.toBeNull();
    expect(withGeometry.cands!.prob.length).toBeGreaterThan(1);
    const p = points();
    const pa = analyseTrip(p.trip);
    const ps = inspectorIndex(p.trip, p.story).shown;
    const without = momentFacts(p.trip, pa, ps[0] ?? 3, p.story, null)!;
    expect(without.cands).toBeNull(); // candidate scores without geometry cannot be put on the map, so the card says "nearby roads"
    expect(without.nearby.length).toBeGreaterThanOrEqual(0);
    expect(momentFacts(p.trip, pa, -1, p.story, null)).toBeNull();
    expect(momentFacts(p.trip, pa, p.trip.gps.count, p.story, null)).toBeNull();
  });

  it('carries the stage verdict for the fix, or null when no flags were saved', () => {
    const f = full();
    const a = analyseTrip(f.trip);
    expect(momentFacts(f.trip, a, 10, f.story, f.story.stages.nearest!.code)!.stageCode).toBe(f.story.stages.nearest!.code[10]);
    expect(momentFacts(f.trip, a, 10, f.story, null)!.stageCode).toBeNull();
  });
});
