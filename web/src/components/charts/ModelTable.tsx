import { ABSENT, fmtFraction, fmtPercentValue } from '../../lib/format';
import type { DecodedModels, ModelRow } from '../../lib/models';

const f4 = (v: number | null) => (v === null ? ABSENT : v.toFixed(4));
const secs = (v: number | null) => (v === null ? ABSENT : `${v < 10 ? v.toFixed(1) : Math.round(v)} s`);

function Bar({ value, max, label }: { value: number | null; max: number; label: string }) {
  if (value === null) return <span className="mbar-absent">{ABSENT}</span>;
  return (
    <span className="mbar" role="img" aria-label={label}>
      <span className="mbar-fill" style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%` }} />
    </span>
  );
}

interface Props {
  models: DecodedModels;
}

/**
 * The five model families, in two groups that must not be mixed up: where they were compared (trip-grouped cross-validation on the 80 training
 * trips) and how the same fitted models scored on the 10 student-test trips. Bars start at zero on purpose: the point is how little the models differ.
 */
export function ModelTable({ models }: Props) {
  const rows = models.models;
  const bestF1 = Math.max(...rows.map((r) => r.cvMacroF1 ?? 0));
  const note = (r: ModelRow) =>
    r.cvMacroF1 !== null && r.cvMacroF1 === bestF1 ? 'best by cross-validation' : r.name.startsWith('Histogram') ? 'the one used and tuned' : '';
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Model comparison table">
      <table className="models">
        <caption>
          Five model families. Cross-validation columns come from the 80 training trips; student-test columns are the same fitted models on the ten held-out trips, which also guided the HMM settings.
        </caption>
        <thead>
          <tr>
            <th rowSpan={2} scope="col">
              Model
            </th>
            <th colSpan={2} scope="colgroup" className="grp">
              Compared by cross-validation
            </th>
            <th colSpan={2} scope="colgroup" className="grp">
              Scored on the 10 student-test trips
            </th>
            <th rowSpan={2} scope="col" className="num">
              Route continuity after HMM and repair
            </th>
          </tr>
          <tr>
            <th scope="col">Macro F1</th>
            <th scope="col" className="num">
              Train time
            </th>
            <th scope="col">Top-1 accuracy</th>
            <th scope="col" className="num">
              Macro F1
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={r.name.startsWith('Histogram') ? 'is-chosen' : undefined}>
              <th scope="row">
                {r.name}
                <small>{[r.family, note(r)].filter(Boolean).join(', ')}</small>
              </th>
              <td>
                <Bar value={r.cvMacroF1} max={1} label={`Cross-validation macro F1 ${f4(r.cvMacroF1)}`} />
                <b>{f4(r.cvMacroF1)}</b>
              </td>
              <td className="num">{secs(r.trainTimeS)}</td>
              <td>
                <Bar value={r.studentTestTop1Accuracy} max={1} label={`Student-test Top-1 accuracy ${fmtFraction(r.studentTestTop1Accuracy)}`} />
                <b>{fmtFraction(r.studentTestTop1Accuracy, 2)}</b>
              </td>
              <td className="num">{f4(r.studentTestMacroF1)}</td>
              <td className="num">{fmtPercentValue(r.routeContinuityPct, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
