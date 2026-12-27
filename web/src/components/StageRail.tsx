import { SCORE_CAVEAT } from '../lib/content';
import { fmtFraction, fmtPercentValue } from '../lib/format';
import type { StageId, StageRow } from '../lib/stages';

interface Props {
  rows: StageRow[];
  active: StageId;
  onPick: (id: StageId) => void;
  /** the stage whose accuracy bar is lit by the story (index into rows), or null */
  hint?: boolean;
}

/**
 * The comparison, as one-tap rows. Each row has two bars on the same 0 to 100 scale: how many points were on the right road (solid) and how
 * much of the route joins up (hatched). Tapping a row re-runs the drive for that stage.
 */
export function StageRail({ rows, active, onPick, hint }: Props) {
  return (
    <section className="rail" data-guide="stages" data-hint={hint ? '' : undefined} aria-label="Pipeline stages">
      <h2 className="rail-title">Pipeline</h2>
      <ul className="stage-list">
        {rows.map((r, i) => {
          const acc = r.accuracy;
          const con = r.continuity;
          return (
            <li key={r.id}>
              <button
                type="button"
                className="stage-row"
                aria-pressed={active === r.id}
                title={r.hint}
                onClick={() => onPick(r.id)}
                aria-label={`${r.name}: ${acc !== null ? `${fmtFraction(acc)} right` : 'no accuracy figure'}${con !== null ? `, ${fmtPercentValue(con)} joined up` : ''}`}
              >
                <span className="stage-step" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="stage-name">{r.name}</span>
                <span className="stage-pct">{acc !== null ? fmtFraction(acc, 1) : '\u2014'}</span>
                <span className="bar" aria-hidden="true">
                  <span className="bar-fill" style={{ width: `${acc !== null ? acc * 100 : 0}%` }} />
                </span>
                <span className="bar bar-join" aria-hidden="true">
                  <span className="bar-fill" style={{ width: `${con ?? 0}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="rail-key">
        <span className="key-solid" /> right road <span className="key-hatch" /> joined up
      </p>
      <p className="rail-caveat">{SCORE_CAVEAT}</p>
    </section>
  );
}
