import { useEngineState } from '../hooks/useEngine';
import type { ReplayEngine } from '../lib/engine';
import { fmtCount } from '../lib/format';
import { SPEEDS, speedLabel } from '../lib/replay';

interface Props {
  engine: ReplayEngine;
  count: number;
  canSplit: boolean;
  split: boolean;
  onSplit: (on: boolean) => void;
  onInspect: () => void;
  inspecting: boolean;
  follow: boolean;
  onFollow: (on: boolean) => void;
  hints: { split: boolean; map: boolean };
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <path d={d} fill="currentColor" />
  </svg>
);

/** The drive controls: play, step, a scrubber, speed, and the Replay or Before and after switch. */
export function PlayDock({ engine, count, canSplit, split, onSplit, onInspect, inspecting, follow, onFollow, hints }: Props) {
  const s = useEngineState(engine);
  const atEnd = s.t >= engine.span;
  const empty = count === 0;
  const pct = count > 1 ? ((s.shown - 1) / (count - 1)) * 100 : 100;
  return (
    <section className="dock" data-guide="playback" aria-label="Replay controls">
      <button type="button" className="play" onClick={() => engine.toggle()} disabled={empty} aria-label={s.playing ? 'Pause' : atEnd ? 'Replay from the start' : 'Play'}>
        {s.playing ? <Icon d="M3 2h4v12H3zM9 2h4v12H9z" /> : <Icon d="M4 2l10 6-10 6z" />}
      </button>
      <button type="button" className="icon-btn" onClick={() => engine.step(-1)} disabled={empty || s.shown <= 1} aria-label="Back one fix">
        <Icon d="M3 2h2v12H3zM14 2v12L6 8z" />
      </button>
      <button type="button" className="icon-btn" onClick={() => engine.step(1)} disabled={empty || s.shown >= count} aria-label="Forward one fix">
        <Icon d="M11 2h2v12h-2zM2 2l8 6-8 6z" />
      </button>
      <div className="ruler" style={{ ['--fill' as string]: `${pct}%` }}>
        <input
          type="range"
          min={1}
          max={Math.max(1, count)}
          step={1}
          value={Math.max(1, s.shown)}
          onChange={(e) => engine.seekFix(Number(e.target.value))}
          disabled={empty}
          aria-label="Replay position, in GPS fixes"
          aria-valuetext={`Fix ${fmtCount(s.shown)} of ${fmtCount(count)}`}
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
      <div className="mode" data-guide="compare-mode" role="group" aria-label="View" data-hint={hints.split && canSplit ? '' : undefined}>
        <button type="button" aria-pressed={!split} onClick={() => onSplit(false)}>
          Replay
        </button>
        <button type="button" aria-pressed={split} disabled={!canSplit} title={canSplit ? undefined : 'This trip has no PathSnap route to compare'} onClick={() => onSplit(true)}>
          Before / after
        </button>
      </div>
      <button type="button" className="inspect inspect-quiet" aria-pressed={follow} onClick={() => onFollow(!follow)} disabled={empty} aria-label="Follow" title="Keep the car in view, like a dash camera">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <path d="M8 1.5l5 12-5-3-5 3z" fill="currentColor" />
        </svg>
        <span>Follow</span>
      </button>
      <button type="button" className="inspect" aria-pressed={inspecting} data-hint={hints.map ? '' : undefined} onClick={onInspect} disabled={empty} aria-label="Inspect" title="Freeze on a fix and see the roads it chose between (I)">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 0.8v3.4M8 11.8v3.4M0.8 8h3.4M11.8 8h3.4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        <span>Inspect</span>
      </button>
    </section>
  );
}
