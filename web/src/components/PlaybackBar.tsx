import { useEngineState } from '../hooks/useEngine';
import { snapStats, type TripAnalysis } from '../lib/analysis';
import type { ReplayEngine } from '../lib/engine';
import { ABSENT, fmtCount, fmtDistance, fmtMetres, fmtSeconds, fmtSpeed } from '../lib/format';
import { SPEEDS, speedLabel } from '../lib/replay';
import { trailStateAt } from '../lib/trail';
import type { DecodedTrip } from '../lib/types';
import { Value } from './Value';

interface Props {
  trip: DecodedTrip;
  analysis: TripAnalysis;
  engine: ReplayEngine;
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <path d={d} fill="currentColor" />
  </svg>
);

/** Play, pause, step, speed, a scrubber and the progress readouts. React sees the clock about ten times a second; the map follows it every frame. */
export function PlaybackBar({ trip, analysis, engine }: Props) {
  const s = useEngineState(engine);
  const gps = trip.gps;
  const st = trailStateAt(gps, analysis.trail, s.t);
  const snap = snapStats(analysis, s.shown);
  const atEnd = s.t >= engine.span;
  const empty = gps.count === 0;
  const elapsed = gps.timeSource === 't' ? fmtSeconds(s.t) : `${fmtCount(Math.round(s.t))} ${gps.timeSource === 'idx' ? 'observations' : 'points'}`;
  const speed = fmtSpeed(st.speed);
  const pct = gps.count > 1 ? ((s.shown - 1) / (gps.count - 1)) * 100 : 100;
  const status = s.playing
    ? 'Playing'
    : `Fix ${fmtCount(s.shown)} of ${fmtCount(gps.count)}: ${fmtDistance(st.distance)} driven, ${elapsed}${speed !== ABSENT ? `, ${speed}` : ''}.`;

  return (
    <section className="playbar" aria-label="Replay controls">
      <div className="pb-main">
        <div className="pb-buttons">
          <button type="button" className="icon-btn" onClick={() => engine.step(-1)} disabled={empty || s.shown <= 1} aria-label="Back one fix">
            <Icon d="M3 2h2v12H3zM14 2v12L6 8z" />
          </button>
          <button type="button" className="play" onClick={() => engine.toggle()} disabled={empty} aria-label={s.playing ? 'Pause' : atEnd ? 'Replay from the start' : 'Play'}>
            {s.playing ? <Icon d="M3 2h4v12H3zM9 2h4v12H9z" /> : <Icon d="M4 2l10 6-10 6z" />}
            <span>{s.playing ? 'Pause' : atEnd ? 'Replay' : 'Play'}</span>
          </button>
          <button type="button" className="icon-btn" onClick={() => engine.step(1)} disabled={empty || s.shown >= gps.count} aria-label="Forward one fix">
            <Icon d="M11 2h2v12h-2zM2 2l8 6-8 6z" />
          </button>
        </div>
        <div className="ruler" style={{ ['--fill' as string]: `${pct}%` }}>
          <input
            type="range"
            min={1}
            max={Math.max(1, gps.count)}
            step={1}
            value={Math.max(1, s.shown)}
            onChange={(e) => engine.seekFix(Number(e.target.value))}
            disabled={empty}
            aria-label="Replay position, in GPS fixes"
            aria-valuetext={`Fix ${fmtCount(s.shown)} of ${fmtCount(gps.count)}, ${elapsed} into the trip`}
          />
        </div>
        <fieldset className="speed">
          <legend>Speed</legend>
          {SPEEDS.map((v) => (
            <label key={v} className={v === s.speed ? 'is-on' : undefined}>
              <input type="radio" name="speed" value={v} checked={v === s.speed} onChange={() => engine.setSpeed(v)} />
              <span>{speedLabel(v)}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <dl className="pb-read">
        <div>
          <dt>Fixes</dt>
          <dd>
            {fmtCount(s.shown)} <small>of {fmtCount(gps.count)}</small>
          </dd>
        </div>
        <div>
          <dt>Driven</dt>
          <dd>{fmtDistance(st.distance)}</dd>
        </div>
        <div>
          <dt>Elapsed</dt>
          <dd>{elapsed}</dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd>
            <Value text={speed} />
          </dd>
        </div>
        {analysis.route && (
          <div className="pb-snap">
            <dt>Snap distance so far</dt>
            <dd>
              {snap.count > 0 ? (
                <>
                  median {fmtMetres(snap.median)}, max {fmtMetres(snap.max)}
                </>
              ) : (
                ABSENT
              )}
            </dd>
          </div>
        )}
      </dl>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
