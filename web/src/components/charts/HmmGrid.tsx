import { fmtFraction } from '../../lib/format';
import type { DecodedModels } from '../../lib/models';

/** The 4 by 5 sigma and beta grid as a table whose cells are shaded by accuracy and also say the number, so shade is never the only cue. */
export function HmmGrid({ grid }: { grid: NonNullable<DecodedModels['hmm']> }) {
  const accs = grid.cells.map((c) => c.accuracy).filter((a): a is number => a !== null);
  const lo = Math.min(...accs);
  const hi = Math.max(...accs);
  const cell = (s: number, b: number) => grid.cells.find((c) => c.sigma === s && c.beta === b);
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Sigma and beta grid">
      <table className="hmm-grid">
        <caption>Mean pointwise accuracy over the ten student-test trips, by emission sigma (rows) and transition beta (columns), in metres.</caption>
        <thead>
          <tr>
            <th scope="col">sigma \ beta</th>
            {grid.betas.map((b) => (
              <th scope="col" key={b} className="num">
                {b}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.sigmas.map((s) => (
            <tr key={s}>
              <th scope="row">{s}</th>
              {grid.betas.map((b) => {
                const c = cell(s, b);
                const chosen = grid.chosen?.sigma === s && grid.chosen?.beta === b;
                const t = c && c.accuracy !== null && hi > lo ? (c.accuracy - lo) / (hi - lo) : 0;
                return (
                  <td key={b} className={`num${chosen ? ' is-chosen' : ''}`} style={{ ['--t' as string]: t }}>
                    {c ? fmtFraction(c.accuracy) : '\u2014'}
                    {chosen && <small> chosen</small>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
