import { fmtCount, fmtSeconds } from '../lib/format';
import { SPEEDS, speedLabel } from '../lib/replay';
import type { ReplayControls } from '../hooks/useReplay';
import type { DecodedGps } from '../lib/types';

interface Props {
  gps: DecodedGps;
  replay: ReplayControls;
  disabled?: boolean;
}

export function ReplayBar({ gps, replay, disabled }: Props) {
  const { shown, playing, speed, toggle, seek, setSpeed, elapsed } = replay;
  const atEnd = shown >= gps.count;
  const unit = gps.timeSource === 't' ? 'seconds' : gps.timeSource === 'idx' ? 'observations' : 'points';
  const pct = gps.count > 0 ? (shown / gps.count) * 100 : 0;
  return (
    <section className="replay" aria-labelledby="replay-h">
      <h2 id="replay-h" className="strip-title">
        Replay
      </h2>
      <div className="replay-main">
        <button type="button" className="play" onClick={toggle} disabled={disabled || gps.count === 0}>
          {playing ? 'Pause' : atEnd ? 'Replay' : 'Play'}
        </button>
        <div className="ruler" style={{ ['--fill' as string]: `${pct}%` }}>
          <input
            type="range"
            min={0}
            max={gps.count}
            step={1}
            value={shown}
            onChange={(e) => seek(Number(e.target.value))}
            disabled={disabled || gps.count === 0}
            aria-label="Replay position, in GPS points"
            aria-valuetext={`${fmtCount(shown)} of ${fmtCount(gps.count)} GPS points shown, ${fmtSeconds(elapsed)} into the trip`}
          />
        </div>
        <output className="readout" aria-live="off">
          <b>{fmtCount(shown)}</b> of {fmtCount(gps.count)} points
          <span className="readout-time">{gps.timeSource === 't' ? fmtSeconds(elapsed) : `${fmtCount(Math.round(elapsed))} ${unit}`}</span>
        </output>
      </div>
      <div className="replay-sub">
        <fieldset className="speed">
          <legend>Speed</legend>
          {SPEEDS.map((s) => (
            <label key={s} className={s === speed ? 'is-on' : undefined}>
              <input type="radio" name="speed" value={s} checked={s === speed} onChange={() => setSpeed(s)} />
              <span>{speedLabel(s)}</span>
            </label>
          ))}
        </fieldset>
        <p className="replay-note">
          GPS points appear in time order. The route is drawn whole, because the saved data has no route per moment. At 1&times; the whole trip takes about 24 seconds.
        </p>
      </div>
    </section>
  );
}
