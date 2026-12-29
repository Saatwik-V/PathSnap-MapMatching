import { useEffect, useMemo, useRef, useState } from 'react';
import { Roll } from '../components/story/Roll';
import { ScoreBoard } from '../components/story/ScoreBoard';
import { StoryCanvas } from '../components/story/StoryCanvas';
import type { SceneBeat } from '../components/story/drawScene';
import { ErrorNotice } from '../components/Status';
import { useAsync } from '../hooks/useAsync';
import { stageHash, useStages } from '../hooks/useStages';
import type { Api } from '../lib/api';
import { DOCS_URL, HEADLINE, REPO_URL } from '../lib/content';
import { fmtCount, fmtFraction, fmtPercentValue } from '../lib/format';
import { describeHealth, type HealthState } from '../lib/health';
import { formatRoute } from '../lib/router';
import { buildScene, pickStretch, type Scene } from '../lib/scene';
import type { Theme } from '../lib/theme';
import { STAGES, STORY_TRIP } from '../lib/storySections';
import { pickInitialTrip } from '../lib/trips';

const BEAT_OF: Record<string, SceneBeat> = { dots: 'gps', roads: 'candidates', classifier: 'classifier', hmm: 'hmm', repair: 'repair' };
const VERDICT = ['', 'a road that was not driven', 'the right street, the wrong direction'];

export default function StoryView({ api, theme, calm, health }: { api: Api; theme: Theme; calm: boolean; health: HealthState }) {
  const [retry, setRetry] = useState(0);
  const [tripPick, setTripPick] = useState(STORY_TRIP);
  const [lensPick, setLens] = useState<number | null>(null);
  const [replay, setReplay] = useState(0);
  // What the figure shows on the three stage screens can be switched by hand; it goes back to the screen's own when the screen changes.
  const [look, setLook] = useState<{ stage: string; beat: SceneBeat } | null>(null);
  const [focusPick, setFocus] = useState<{ key: string; at: number } | null>(null);
  const { index: at, stage, go, show, prev, next } = useStages(STAGES);
  const tabs = useRef<HTMLElement>(null);
  // On a phone the tab row scrolls sideways; keep the current section's tab in view.
  useEffect(() => {
    const row = tabs.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="step"]');
    if (row && tab) row.scrollTo?.({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, behavior: 'auto' });
  }, [at]);

  const index = useAsync('index', (s) => api.getIndex(s), undefined, retry);
  const summary = useAsync('summary', (s) => api.getSummary(s), undefined, retry);
  const walkable = useMemo(() => (index.data?.trips ?? []).filter((t) => t.story?.level === 'full' && t.counts_towards_accuracy_claims), [index.data]);
  const id = index.data ? pickInitialTrip(index.data, walkable.some((t) => t.id === tripPick) ? tripPick : null) : null;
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
  const scene: Scene | null = useMemo(() => (trip && story ? buildScene(trip, story, start) : null), [trip, story, start]);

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
  const lens = lensPick !== null && scene && lensPick < scene.fixes.length ? lensPick : busiest;

  const onScores = stage.id === 'scores';
  const beat: SceneBeat = look && look.stage === stage.id ? look.beat : (BEAT_OF[stage.id] ?? 'repair');
  const stageBeat = beat === 'classifier' || beat === 'hmm' || beat === 'repair' ? beat : null;
  const wrongIdx = useMemo(() => (scene && stageBeat ? scene.stages[stageBeat].code.map((c, i) => (c === 0 ? -1 : i)).filter((i) => i >= 0) : []), [scene, stageBeat]);
  const focusKey = `${trip?.id}:${stageBeat}`;
  const focus = focusPick?.key === focusKey && wrongIdx.includes(focusPick.at) ? focusPick.at : null;
  const stepFocus = (d: number) => {
    if (wrongIdx.length === 0) return;
    const pos = focus === null ? (d > 0 ? -1 : 0) : wrongIdx.indexOf(focus);
    setFocus({ key: focusKey, at: wrongIdx[(pos + d + wrongIdx.length) % wrongIdx.length]! });
  };

  const n = scene?.readings.length ?? 0;
  const km = entry?.truth_km?.toFixed(1);
  const st = (s: 'classifier' | 'hmm' | 'repair') => story?.stages[s];
  const wrongHere = (s: 'classifier' | 'hmm') => scene?.stages[s].code.filter((c) => c !== 0).length;
  const pctOf = (v: number | undefined) => (typeof v === 'number' ? v * 100 : null);
  const readout: Record<SceneBeat, { value: number | null; text: string } | null> = {
    gps: null,
    candidates: { value: pctOf(story?.stages.nearest?.accuracy), text: 'right if each reading takes the nearest road' },
    classifier: { value: pctOf(st('classifier')?.accuracy), text: 'right with the classifier alone' },
    hmm: { value: pctOf(st('hmm')?.accuracy), text: 'right with the HMM' },
    repair: { value: pctOf(st('repair')?.accuracy), text: 'right after repair: unchanged' },
  };
  const now = readout[beat];
  const fix = scene?.fixes[lens];
  const failed = index.status === 'error' && !index.data;
  const walk = (tripId: string) => {
    setTripPick(tripId);
    setLens(null);
    setLook(null);
    show('dots');
  };

  const focusNote =
    scene && stageBeat && focus !== null
      ? `Reading ${focus + 1} of ${n}: ${stageBeat === 'classifier' ? 'the classifier chose' : 'the HMM chose'} ${VERDICT[scene.stages[stageBeat].code[focus]!] ?? 'a wrong road'}.`
      : null;

  const figure = (
    <figure className="st-fig">
      <div className="scene-box">
        {scene ? (
          <StoryCanvas
            scene={scene}
            beat={beat}
            lens={lens}
            onLens={setLens}
            focus={focus}
            onFocus={(i) => setFocus({ key: focusKey, at: i })}
            replay={replay}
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
      {['classifier', 'hmm', 'repair'].includes(stage.id) && (
        <div className="seg no-swipe" role="group" aria-label="What the drawing shows">
          {(['classifier', 'hmm', 'repair'] as const).map((b) => (
            <button key={b} type="button" aria-pressed={beat === b} onClick={() => setLook({ stage: stage.id, beat: b })}>
              {b === 'classifier' ? 'Classifier alone' : b === 'hmm' ? '+ HMM' : '+ Repair'}
            </button>
          ))}
        </div>
      )}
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
  );

  const text = (() => {
    switch (stage.id) {
      case 'dots':
        return (
          <>
            <h1>{HEADLINE}</h1>
            <p>These dots are what a receiver reported on a real drive. PathSnap works out which roads the car was on, using the whole trip rather than one dot at a time.</p>
            <div className="st-controls no-swipe">
              <label>
                <span>Trip to follow</span>
                <select value={id ?? ''} onChange={(e) => walk(e.target.value)} disabled={walkable.length === 0}>
                  {walkable.map((t) => (
                    <option key={t.id} value={t.id}>
                      Trip {Number(t.id)}
                      {t.truth_km !== undefined ? `, ${t.truth_km.toFixed(1)} km` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="st-btn" onClick={() => setReplay((r) => r + 1)} disabled={!scene}>
                Watch the readings arrive again
              </button>
            </div>
            <p className="fine">
              Every picture here is drawn from a saved run on one of the ten held-out trips. Next, point at a dot and see which roads were close enough to be the one.{' '}
              <a href={formatRoute({ view: 'replay', trip: id })}>Open this trip on the map</a>
            </p>
            {index.status === 'error' && !index.data && <ErrorNotice title="The trip list could not be loaded" detail={index.error.message} onRetry={() => setRetry((r) => r + 1)} />}
          </>
        );
      case 'roads':
        return (
          <>
            <h2>Several roads fit each dot</h2>
            <p>PathSnap takes the 10 closest road pieces and scores each one on distance, heading and speed. Ringed dots have their scores saved: point at one, or tap it.</p>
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
                <p className="st-controls no-swipe">
                  <button type="button" className="st-btn" onClick={() => setLens((lens + scene.fixes.length - 1) % scene.fixes.length)}>
                    Previous dot
                  </button>
                  <button type="button" className="st-btn" onClick={() => setLens((lens + 1) % scene.fixes.length)}>
                    Next dot
                  </button>
                </p>
              </>
            )}
          </>
        );
      case 'classifier':
      case 'hmm': {
        const first = stage.id === 'classifier';
        return (
          <>
            <h2>{first ? 'A classifier picks, one dot at a time' : 'Then the whole trip has to agree'}</h2>
            <p>
              {first
                ? 'Each dot snaps to the road the trained model likes best, with no memory of the dot before. Orange diamonds are wrong picks.'
                : 'A Hidden Markov Model, decoded with Viterbi, favours picks the car could drive between. Lone mistakes get pulled back into line.'}
            </p>
            {scene && (
              <p className="tally">
                {wrongHere(first ? 'classifier' : 'hmm')} of {n} wrong in this stretch
                {!first && <> (classifier alone: {wrongHere('classifier')})</>}
              </p>
            )}
            <div className="st-controls no-swipe">
              <button type="button" className="st-btn" onClick={() => stepFocus(1)} disabled={wrongIdx.length === 0}>
                {wrongIdx.length === 0 ? 'No wrong picks shown' : focus === null ? 'Find a wrong pick' : 'Next wrong pick'}
              </button>
              {focus !== null && (
                <button type="button" className="st-btn" onClick={() => stepFocus(-1)}>
                  Previous
                </button>
              )}
            </div>
            <p className="fine" role="status">
              {focusNote ?? 'Use the buttons above the drawing to flip between stages and watch the dots move. Tapping a diamond finds it too.'}
            </p>
            {!first && (
              <p className="fine">
                It cannot fix everything: across all ten trips, {fmtFraction(summary.data?.pooledTwinShare)} of the remaining mistakes are the right street in the wrong direction.{' '}
                <a href="#/how">Break a toy version of the HMM yourself</a>
              </p>
            )}
          </>
        );
      }
      case 'repair':
        return (
          <>
            <h2>Gaps get joined</h2>
            <p>Where two chosen roads do not touch, a shortest path bridges them (dashed). It never moves a dot, so accuracy stays put.</p>
            {scene && <p className="tally">{scene.bridges.length} bridging road pieces in this stretch</p>}
            <p className="fine">
              Whole trip, route joined up: {fmtPercentValue(st('hmm')?.continuityPct)} before, {fmtPercentValue(st('repair')?.continuityPct)} after. Joined is not the same as correct.
            </p>
            <p className="st-controls no-swipe">
              <button type="button" className="st-btn" onClick={() => setLook({ stage: stage.id, beat: 'hmm' })} disabled={beat === 'hmm'}>
                Show without repair
              </button>
              <button type="button" className="st-btn" onClick={() => setLook({ stage: stage.id, beat: 'repair' })} disabled={beat === 'repair'}>
                Show the bridges
              </button>
            </p>
          </>
        );
      default:
        return null;
    }
  })();

  return (
    <div className="story-page" data-stage={stage.id}>
      <nav className="st-tabs no-swipe" aria-label="Story sections" ref={tabs}>
        {STAGES.map((s, i) => (
          <a
            key={s.id}
            className="st-tab"
            href={stageHash(s.id)}
            aria-current={i === at ? 'step' : undefined}
            onClick={(e) => {
              e.preventDefault();
              show(s.id);
            }}
          >
            {s.label}
          </a>
        ))}
      </nav>

      <div className="st-body">
        {onScores ? (
          <>
            {index.data && <ScoreBoard trips={index.data.trips} summary={summary.data} calm={calm} onWalk={walk} />}
            {failed && <ErrorNotice title="The trip list could not be loaded" detail={index.error?.message} onRetry={() => setRetry((r) => r + 1)} />}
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
                    <a href="#/replay">Map</a>
                    <span>every trip drawn on real streets, with a replay and a per-dot inspector</span>
                  </li>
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
                    <a href={DOCS_URL}>Documents</a>
                    <span>including the methodology audit</span>
                  </li>
                </ul>
              </div>
            </section>
          </>
        ) : (
          <div className="st-grid">
            <section className="st-text" aria-live="off">
              {text}
            </section>
            {figure}
          </div>
        )}
      </div>

      <div className="st-pager no-swipe">
        <button type="button" className="st-btn" onClick={() => go(-1)} disabled={!prev} aria-label={prev ? `Back: ${prev.label}` : 'Back'}>
          Back{prev && <span className="st-full">: {prev.label}</span>}
        </button>
        <p className="st-count" aria-live="polite">
          <span className="st-dots" aria-hidden="true">
            {STAGES.map((s, i) => (
              <i key={s.id} className={i === at ? 'on' : ''} />
            ))}
          </span>
          <span>
            {at + 1} of {STAGES.length}
          </span>
        </p>
        <button type="button" className="st-btn st-primary" onClick={() => go(1)} disabled={!next} aria-label={next ? `Next: ${next.label}` : 'Next'}>
          Next{next && <span className="st-full">: {next.label}</span>}
        </button>
      </div>
    </div>
  );
}
