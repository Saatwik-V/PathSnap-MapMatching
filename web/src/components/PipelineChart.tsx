import { fmtPercentValue } from '../lib/format';
import type { SummaryPipeline } from '../lib/types';

interface Bar {
  stage: string;
  accuracy: number | null;
  continuity: number | null;
}

const W = 360;
const RIGHT = 46;
const ROW = 66;
const TOP = 30;
const BAR = 15;

/** Plain SVG, no chart library. Solid bars are pointwise accuracy; hatched bars are route continuity, which only says the route joins up. */
export function PipelineChart({ pipeline }: { pipeline: SummaryPipeline }) {
  const bars: Bar[] = [
    { stage: 'Classifier alone', accuracy: pipeline.classifierAccuracyPct, continuity: pipeline.classifierContinuityPct },
    { stage: '+ HMM and Viterbi', accuracy: pipeline.hmmAccuracyPct, continuity: pipeline.hmmContinuityBeforePct },
    { stage: '+ connectivity repair', accuracy: pipeline.repairAccuracyPct ?? pipeline.hmmAccuracyPct, continuity: pipeline.repairContinuityPct },
  ];
  const plotW = W - RIGHT;
  const x = (v: number) => (Math.max(0, Math.min(100, v)) / 100) * plotW;
  const height = TOP + bars.length * ROW;
  const summary = bars.map((b) => `${b.stage}: accuracy ${fmtPercentValue(b.accuracy)}, continuity ${fmtPercentValue(b.continuity)}`).join('. ');

  const bar = (v: number | null, y: number, kind: 'acc' | 'cont') => {
    if (v === null) {
      return (
        <text x={4} y={y + BAR - 3} className="chart-val chart-absent">
          not in the data
        </text>
      );
    }
    return (
      <>
        <rect x={0} y={y} width={x(v)} height={BAR} className={kind === 'acc' ? 'bar-acc' : 'bar-cont'} />
        <text x={x(v) + 6} y={y + BAR - 3} className="chart-val">
          {fmtPercentValue(v)}
        </text>
      </>
    );
  };

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-labelledby="chart-title chart-desc" width="100%">
        <title id="chart-title">Mean over ten student-test trips, after each pipeline stage</title>
        <desc id="chart-desc">{summary}. Accuracy is how often the matched road is on the true route. Continuity is how much of the route joins up.</desc>
        <defs>
          <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="#fff" />
            <rect width="2" height="5" fill="var(--c-onroute)" />
          </pattern>
        </defs>
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={TOP - 6} y2={height - 4} className="chart-grid" />
            <text x={x(tick)} y={TOP - 11} textAnchor={tick === 0 ? 'start' : tick === 100 ? 'end' : 'middle'} className="chart-tick">
              {tick}%
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const y0 = TOP + i * ROW;
          return (
            <g key={b.stage}>
              <text x={0} y={y0 + 12} className="chart-label">
                {b.stage}
              </text>
              {bar(b.accuracy, y0 + 18, 'acc')}
              {bar(b.continuity, y0 + 18 + BAR + 4, 'cont')}
            </g>
          );
        })}
      </svg>
      <figcaption className="chart-key">
        <span>
          <svg width="22" height="12" aria-hidden="true">
            <rect width="22" height="12" className="bar-acc" />
          </svg>
          Accuracy: matched road is on the true route
        </span>
        <span>
          <svg width="22" height="12" aria-hidden="true">
            <rect width="22" height="12" fill="url(#hatch)" stroke="var(--c-onroute)" />
          </svg>
          Continuity: route joins up
        </span>
      </figcaption>
      <table className="sr-only">
        <caption>Mean over ten student-test trips, in percent</caption>
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col">Accuracy</th>
            <th scope="col">Continuity</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((b) => (
            <tr key={b.stage}>
              <th scope="row">{b.stage}</th>
              <td>{fmtPercentValue(b.accuracy)}</td>
              <td>{fmtPercentValue(b.continuity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
