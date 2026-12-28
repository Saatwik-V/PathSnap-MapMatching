import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Roll } from '../components/story/Roll';
import { ScoreBoard } from '../components/story/ScoreBoard';
import { StoryCanvas } from '../components/story/StoryCanvas';
import type { SceneBeat } from '../components/story/drawScene';
import { ErrorNotice } from '../components/Status';
import { useAsync } from '../hooks/useAsync';
import type { Api } from '../lib/api';
import { DOCS_URL, HEADLINE, REPO_URL } from '../lib/content';
import { fmtCount, fmtFraction, fmtPercentValue } from '../lib/format';
import { describeHealth, type HealthState } from '../lib/health';
import { buildScene, pickStretch } from '../lib/scene';
import type { Theme } from '../lib/theme';
import { pickInitialTrip } from '../lib/trips';

/** The trip the story is told on: its best stretch shows the HMM recovering readings the classifier got wrong. */
export const STORY_TRIP = '00000076';

export default function StoryView({ api, theme, calm, health }: { api: Api; theme: Theme; calm: boolean; health: HealthState }) {
  const [retry, setRetry] = useState(0);
  const [beat, setBeat] = useState<SceneBeat>('gps');
  const [lensPick, setLens] = useState<number | null>(null);
  const steps = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);

  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const summary = useAsync('summary', (s) => api.getSummary(s), undefined, retry);
  const id = index.data ? pickInitialTrip(index.data, STORY_TRIP) : null;
  const loaded = useAsync(
    id,
    async (s) => {
      const trip = await api.getTrip(id as string, s);
      return { trip, story: await api.getStory(trip.id, s) };
    },
    undefined,
    retry,
  );
  const trip = loaded.data?.trip ?? null;
  const story = loaded.data?.story ?? null;
  const entry = index.data?.trips.find((t) => t.id === trip?.id);
  const start = useMemo(() => (trip && story ? pickStretch(trip, story) : 0), [trip, story]);
  const scene = useMemo(() => (trip && story ? buildScene(trip, story, start) : null), [trip, story, start]);

  // Until the visitor moves the lens, it sits on the saved reading with the most roads close by.
  const busiest = useMemo(() => {
    let best = 0;
    let most = -1;
    scene?.fixes.forEach((f, i) => {
      const n = f.candidates.filter((c) => c.dist < 40).length;
      if (n > most) [best, most] = [i, n];
    });
    return best;
  }, [scene]);
  const lens = lensPick ?? busiest;

  // Native scrolling; this only reads which step crosses the band where the eye is (lower on a phone, under the drawing).
  useEffect(() => {
    const host = steps.current;
    if (!host || typeof IntersectionObserver === 'undefined') return;
    const narrow = window.matchMedia?.('(max-width: 859px)').matches;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setBeat((e.target as HTMLElement).dataset.beat as SceneBeat);
      },
      { rootMargin: narrow ? '-68% 0px -30% 0px' : '-50% 0px -48% 0px' },
    );
    for (const el of host.querySelectorAll('[data-beat]')) io.observe(el);
    return () => io.disconnect();
  }, []);

  const n = scene?.readings.length ?? 0;
  const km = entry?.truth_km?.toFixed(1);
  const stage = (s: 'classifier' | 'hmm' | 'repair') => story?.stages[s];
  const wrongHere = (s: 'classifier' | 'hmm') => scene?.stages[s].code.filter((c) => c !== 0).length;
  const pctOf = (v: number | undefined) => (typeof v === 'number' ? v * 100 : null);
  const readout: Record<SceneBeat, { value: number | null; text: string } | null> = {
    gps: null,
    candidates: { value: pctOf(story?.stages.nearest?.accuracy), text: 'right if each reading takes the nearest road' },
    classifier: { value: pctOf(stage('classifier')?.accuracy), text: 'right with the classifier alone' },
    hmm: { value: pctOf(stage('hmm')?.accuracy), text: 'right with the HMM' },
    repair: { value: pctOf(stage('repair')?.accuracy), text: 'right after repair: unchanged' },
  };
  const now = readout[beat];
  const fix = scene?.fixes[lens];

  const step = (b: SceneBeat, children: ReactNode) => (
    <article className="step" data-beat={b} data-active={beat === b || undefined}>
      <div className="step-in">{children}</div>
    </article>
  );

  return (
    <div className="story-page">
      <div className="scrolly">
        <div className="scrolly-figure" ref={figure}>
          <figure>
            <div className="scene-box">
              {scene ? (
                <StoryCanvas
                  scene={scene}
                  beat={beat}
                  lens={lens}
                  onLens={setLens}
                  theme={theme}
                  calm={calm}
                  label={`A stretch of trip ${Number(trip!.id)}: ${n} GPS readings, the road really driven and, step by step, the roads each stage chose for them.`}
                />
              ) : (
                <p className="scene-wait" role="status">
                  {loaded.status === 'error' || index.status === 'error' ? 'The trip could not be loaded.' : loaded.data ? 'This trip has no saved stages to draw.' : 'Loading a real trip'}
                </p>
              )}
            </div>
            <p className="readout" aria-live="polite">
              {now ? (
                <>
                  <Roll value={now.value} calm={calm} className="readout-num" />
                  <span>
                    of the whole trip&rsquo;s {fmtCount(story?.nTotal)} readings {now.text}
                  </span>
                </>
              ) : (
                <span className="readout-key">
                  <i className="key-gps" /> GPS reading <i className="key-truth" /> road really driven
                </span>
              )}
            </p>
            <figcaption>
              {trip && `Trip ${Number(trip.id)}${km ? `, ${km} km` : ''}: ${n} readings from number ${fmtCount((trip.gps.obs?.[start] ?? start) + 1)}. Picked because the HMM recovers more here than anywhere else on this trip. Chosen roads are drawn on their driving side.`}
              {trip?.network.sampled ? ' Grey lines are only the roads considered near the ringed dots.' : ''}
            </figcaption>
          </figure>
        </div>

        <div
          className="scrolly-steps"
          ref={steps}
          onFocus={(e) => {
            // On a phone the drawing is pinned over the top of the page: keep a focused control from sitting underneath it.
            if (!window.matchMedia?.('(max-width: 859px)').matches) return;
            const covered = figure.current!.getBoundingClientRect().bottom - e.target.getBoundingClientRect().top;
            if (covered > 0) window.scrollBy(0, -covered - 16);
          }}
        >
          {step(
            'gps',
            <>
              <h1>{HEADLINE}</h1>
              <p>
                These dots are what a receiver reported on a real drive. PathSnap works out which roads the car was on, using the whole trip rather than one dot at a time.
              </p>
              <p className="scroll-cue">Scroll to watch it happen, or go straight to the <a href="#/replay">map</a>.</p>
              {index.status === 'error' && !index.data && <ErrorNotice title="The trip list could not be loaded" detail={index.error.message} onRetry={() => setRetry((r) => r + 1)} />}
            </>,
          )}
          {step(
            'candidates',
            <>
              <h2>Several roads fit each dot</h2>
              <p>PathSnap takes the 10 closest road pieces and scores each one on distance, heading and speed. Ringed dots have their scores saved: point at one.</p>
              {scene && fix && (
                <>
                  <table className="scene-cands">
                    <caption>
                      Reading {lens + 1} of {scene.fixes.length} ringed
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Distance</th>
                        <th scope="col">Classifier score</th>
                        <th scope="col">Truth</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...fix.candidates]
                        .sort((a, b) => b.prob - a.prob)
                        .slice(0, 4)
                        .map((c, i) => (
                          <tr key={i}>
                            <td>{Math.round(c.dist)} m</td>
                            <td>{c.prob.toFixed(2)}</td>
                            <td>{c.onRoute ? 'driven' : c.reverse ? 'wrong direction' : 'not driven'}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  <p className="step-buttons">
                    <button type="button" onClick={() => setLens((lens + scene.fixes.length - 1) % scene.fixes.length)}>
                      Previous dot
                    </button>
                    <button type="button" onClick={() => setLens((lens + 1) % scene.fixes.length)}>
                      Next dot
                    </button>
                  </p>
                </>
              )}
            </>,
          )}
          {step(
            'classifier',
            <>
              <h2>A classifier picks, one dot at a time</h2>
              <p>Each dot snaps to the road the trained model likes best, with no memory of the dot before. Orange diamonds are wrong picks.</p>
              {scene && <p className="tally">{wrongHere('classifier')} of {n} wrong in this stretch</p>}
            </>,
          )}
          {step(
            'hmm',
            <>
              <h2>Then the whole trip has to agree</h2>
              <p>A Hidden Markov Model, decoded with Viterbi, favours picks the car could drive between. Lone mistakes get pulled back into line.</p>
              {scene && <p className="tally">{wrongHere('hmm')} of {n} wrong in this stretch</p>}
              <p className="fine">
                It cannot fix everything: across all ten trips, {fmtFraction(summary.data?.pooledTwinShare)} of the remaining mistakes are the right street in the wrong direction.
              </p>
            </>,
          )}
          {step(
            'repair',
            <>
              <h2>Gaps get joined</h2>
              <p>Where two chosen roads do not touch, a shortest path bridges them (dashed). It never moves a dot, so accuracy stays put.</p>
              {scene && <p className="tally">{scene.bridges.length} bridging road pieces in this stretch</p>}
              <p className="fine">
                Whole trip, route joined up: {fmtPercentValue(stage('hmm')?.continuityPct)} before, {fmtPercentValue(stage('repair')?.continuityPct)} after. Joined is not the same as correct.
              </p>
              <p>
                <a href="#proof" onClick={(e) => (e.preventDefault(), document.getElementById('proof')?.scrollIntoView())}>
                  See the scores for every trip
                </a>
              </p>
            </>,
          )}
        </div>
      </div>

      {index.data && <ScoreBoard trips={index.data.trips} summary={summary.data} calm={calm} />}

      <section className="under" aria-labelledby="under-h">
        <h2 id="under-h">Look underneath</h2>
        <div className="under-grid">
          <div>
            <h3>Run it yourself</h3>
            <pre tabIndex={0} aria-label="Commands">
              <code>{`git clone ${REPO_URL}\ncd PathSnap-MapMatching\nmake setup\nmake check\nmake reproduce-small`}</code>
            </pre>
            <p className="fine">
              <code>make reproduce-small</code> re-derives the classifier figures from committed files. The raw course dataset is not in the repository.
            </p>
          </div>
          <ul className="under-links">
            <li>
              <a href="#/compare">Compare</a>
              <span>every stage trip by trip, and five model families</span>
            </li>
            <li>
              <a href="#/method">Method</a>
              <span>settings, evidence, limits, and a toy you can break</span>
            </li>
            <li>
              <a href="#/system">System</a>
              <span>{describeHealth(health).title}</span>
            </li>
            <li>
              <a href={REPO_URL}>Source</a>
              <span>code, tests and CI</span>
            </li>
            <li>
              <a href={`${DOCS_URL}`}>Documents</a>
              <span>including the methodology audit</span>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
