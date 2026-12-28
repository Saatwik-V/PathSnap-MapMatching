import { useEffect, useRef, useState } from 'react';
import { useEngineState } from '../hooks/useEngine';
import type { TripAnalysis } from '../lib/analysis';
import type { ReplayEngine } from '../lib/engine';
import { ABSENT, fmtCount, fmtDistance, fmtMetres } from '../lib/format';
import { countUp, type StageRow } from '../lib/stages';
import { liveNumbers } from '../lib/scoreboard';
import type { DecodedTrip } from '../lib/types';

interface Props {
  trip: DecodedTrip;
  analysis: TripAnalysis;
  engine: ReplayEngine;
  stage: StageRow | null;
  /** the map is drawing this stage's own route, so route-based counts apply */
  stageHasRoute: boolean;
  /** saved per-fix flags for this stage (story file or the trip file's nearest-road flags), or null */
  code: Uint8Array | null;
  /** correct observations so far per fix, over all observations, or null */
  running: Int32Array | null;
  reducedMotion: boolean;
  /** the story's first beats: only the raw readings, no verdict yet */
  quiet?: boolean;
  /** fixes before this index are not on screen (the story shows a stretch), so the quiet count starts from it */
  baseFix?: number;
  baseMetres?: number;
}

const MIN_FIXES_FOR_SHARE = 10;

/** A number that eases to its new value over a moment, so a change is seen as a change. */
function useTween(target: number | null, reduced: boolean, ms = 700): number | null {
  const [shown, setShown] = useState<number | null>(target);
  const from = useRef<number | null>(target);
  useEffect(() => {
    if (target === null || reduced || from.current === null) {
      from.current = target;
      const id = requestAnimationFrame(() => setShown(target));
      return () => cancelAnimationFrame(id);
    }
    const a = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      setShown(countUp(a, target, p));
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      from.current = target;
    };
  }, [target, reduced, ms]);
  return shown;
}

/**
 * The live scoreboard: a green guide sign that counts while the car drives. The big green number is the stage's accuracy on this trip (a saved
 * figure that counts up when you change stage or trip). The orange number is live: reverse-direction roads the drive has passed so far, taken
 * from the saved arc classes. When the data carries per-point flags for PathSnap's output, the green number becomes "right so far" and ticks too.
 */
export function Scoreboard({ trip, analysis, engine, stage, stageHasRoute, code, running, reducedMotion, quiet = false, baseFix = 0, baseMetres = 0 }: Props) {
  const s = useEngineState(engine);
  const live = liveNumbers(trip, analysis, s, false, code, running);
  const perPoint = code !== null;
  const acc = stage?.accuracy ?? null;
  const target = acc !== null ? acc * 100 : null;
  const tweened = useTween(perPoint ? null : target, reducedMotion, 600);
  // A share of one or two fixes ("1 of 1 right = 100%") says nothing, so hold the number until a few have passed.
  const enough = live.fixes >= MIN_FIXES_FOR_SHARE;
  const big = perPoint ? (live.rightShare === null || !enough ? null : live.rightShare * 100) : tweened;
  const hasPred = trip.pred !== null;

  const bigText = big === null ? ABSENT : `${big.toFixed(1)}%`;
  const label = perPoint ? 'right so far' : acc !== null ? 'right, whole trip' : hasPred ? 'no figure for this stage' : 'training trip';

  const orange = perPoint ? live.wrong : stageHasRoute ? live.twinArcs : null;
  const orangeLabel = perPoint ? 'mistakes passed' : 'wrong-side roads passed';
  const km = fmtDistance(live.distance);

  if (quiet) {
    return (
      <section className="sign score" data-guide="score" aria-label="Scoreboard">
        <p className="sign-title">GPS only</p>
        <p className="score-big">
          <span className="score-num">{fmtCount(Math.max(0, live.fixes - baseFix))}</span>
          <span className="score-label">readings so far</span>
        </p>
        <dl className="score-live">
          <div>
            <dt>Driven</dt>
            <dd>{fmtDistance(Math.max(0, live.distance - baseMetres))}</dd>
          </div>
        </dl>
      </section>
    );
  }

  return (
    <section className="sign score" data-guide="score" aria-label="Scoreboard">
      <p className="sign-title">
        {stage ? stage.name : 'Trip'} <span className="sign-sub">trip {trip.id.replace(/^0+/, '') || '0'}</span>
      </p>
      <p className="score-big" aria-live="off">
        <span className="score-num">{bigText}</span>
        <span className="score-label">{label}</span>
      </p>
      {perPoint && acc !== null && (
        <p className="score-whole" title="The same figure as this stage's bar in the pipeline panel">
          whole trip: <strong>{(acc * 100).toFixed(1)}%</strong>
        </p>
      )}
      <dl className="score-live">
        <div>
          <dt>Fixes</dt>
          <dd>
            {fmtCount(live.fixes)}
            <small>/{fmtCount(live.fixTotal)}</small>
          </dd>
        </div>
        <div>
          <dt>Driven</dt>
          <dd>{km}</dd>
        </div>
        {analysis.route && (
          <div title="Median distance from each fix to PathSnap's saved route">
            <dt>Snap</dt>
            <dd>{live.fixes > 0 ? fmtMetres(live.snapMedian) : ABSENT}</dd>
          </div>
        )}
      </dl>
      {hasPred && (
        <p className={`warn-sign${orange === null ? ' is-idle' : ''}`}>
          <span className="warn-num">{orange === null ? ABSENT : fmtCount(orange)}</span>
          <span className="warn-label">{orange === null ? 'no route saved for this stage' : orangeLabel}</span>
        </p>
      )}
      <p className="sr-only" role="status">
        {`Fix ${live.fixes} of ${live.fixTotal}, ${km} driven${orange !== null ? `, ${orange} ${orangeLabel}` : ''}.`}
      </p>
    </section>
  );
}
