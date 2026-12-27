import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { computeScores, cachedScores, SCORE_RUNS, SCORE_SIGMAS, type ScorePoint, type Variant } from '../lib/hmm';
import { Segmented } from './ui';
import { at, pct } from './util';

const W = 520;
const H = 250;
const M = { l: 40, r: 14, t: 14, b: 38 };
const SMAX = 100;

type Key = 'nearest' | Variant;
const LINES: { key: Key; label: string; cls: string }[] = [
  { key: 'nearest', label: 'Nearest road', cls: 'nearest' },
  { key: 'points', label: 'HMM, textbook route distance', cls: 'points' },
  { key: 'project', label: "HMM, the project's route distance", cls: 'project' },
  { key: 'projectDir', label: "HMM, project's + direction term (what-if)", cls: 'dir' },
];

/**
 * Accuracy against noise, averaged over many seeded runs and computed here in the browser. The vertical rule is the
 * current slider position; the dots are this one run. Click or drag on the chart to set the noise.
 */
export function Scoreboard(props: { sigma: number; gap: number; k: number; variant: Variant; run: { nearest: number; hmm: number; nearestRoad: number; hmmRoad: number }; showAll: boolean; onShowAll: (v: boolean) => void; onSigma: (s: number) => void }) {
  const { sigma, gap, k, variant } = props;
  const [metric, setMetric] = useState<'strict' | 'road'>('strict');
  const key = `${gap}|${k}`;
  const [live, setLive] = useState<{ key: string; points: ScorePoint[] }>({ key: '', points: [] });
  const points = useMemo(() => cachedScores(gap, k) ?? (live.key === key ? live.points : []), [gap, k, key, live]);
  const done = points.length === SCORE_SIGMAS.length;
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const tid = useId();

  useEffect(() => computeScores(gap, k, (pts) => setLive({ key, points: pts })), [gap, k, key]);

  const x = (s: number) => M.l + (s / SMAX) * (W - M.l - M.r);
  const y = (v: number) => M.t + (1 - v) * (H - M.t - M.b);
  const shown = LINES.filter((l) => l.key === 'nearest' || props.showAll || l.key === variant);
  const val = (p: ScorePoint, key: Key) => p[key][metric];
  const path = (key: Key) => points.map((p, i) => `${i ? 'L' : 'M'}${x(p.sigma).toFixed(1)} ${y(val(p, key)).toFixed(1)}`).join('');

  const sigmaFromEvent = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r || r.width === 0) return null;
    const vx = ((clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(SMAX, Math.round(((vx - M.l) / (W - M.l - M.r)) * SMAX)));
  };
  const at5 = (s: number) => Math.min(SCORE_SIGMAS.length - 1, Math.round(s / 5));
  const hp = hover === null ? null : points[at5(hover)];
  const summary = useMemo(() => {
    const p = points[at5(sigma)];
    if (!p) return 'Scoreboard is still computing.';
    return `At about ${sigma} m of noise, over ${SCORE_RUNS} seeded runs: nearest road ${pct(p.nearest[metric])}, ${shown.filter((l) => l.key !== 'nearest').map((l) => `${l.label} ${pct(p[l.key as Variant][metric])}`).join(', ')}.`;
  }, [points, sigma, metric, shown]);

  return (
    <section className="hw-card hw-score" aria-labelledby={`${tid}-h`}>
      <div className="hw-card-head">
        <h3 id={`${tid}-h`}>Scoreboard: how accuracy falls as noise grows</h3>
        <p className="hw-sub">
          Mean of {SCORE_RUNS} seeded trips per noise level, computed live in your browser for the current sampling gap (every {gap}) and K = {k}. {done ? '' : 'Working…'}
        </p>
      </div>
      <div className="hw-score-ctl">
        <Segmented
          name="metric"
          legend="Count a fix as right when"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'strict', label: 'road and direction match', sub: "the project's headline" },
            { value: 'road', label: 'either direction', sub: 'ignoring direction' },
          ]}
        />
        <label className="hw-check">
          <input type="checkbox" checked={props.showAll} onChange={(e) => props.onShowAll(e.target.checked)} />
          <span>Show all three decoders</span>
        </label>
      </div>
      <svg
        ref={svg}
        className="hw-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Accuracy against GPS noise for the nearest road and the HMM. Use the noise slider to move the marker."
        onPointerMove={(e) => setHover(sigmaFromEvent(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          const s = sigmaFromEvent(e.clientX);
          if (s !== null) props.onSigma(s);
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className="hw-gl" />
            <text x={M.l - 6} y={y(v) + 3.5} textAnchor="end" className="hw-axis" fontSize="10.5">
              {pct(v)}
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((s) => (
          <text key={s} x={x(s)} y={H - M.b + 16} textAnchor="middle" className="hw-axis" fontSize="10.5">
            {s}
          </text>
        ))}
        <text x={(M.l + W - M.r) / 2} y={H - 6} textAnchor="middle" className="hw-axis" fontSize="11">
          GPS noise sigma, metres (street spacing in the toy is 130 to 150 m)
        </text>
        {shown.map((l) => (
          <path key={l.key} d={path(l.key)} className={`hw-line ${l.cls}`} />
        ))}
        <line x1={x(sigma)} x2={x(sigma)} y1={M.t} y2={H - M.b} className="hw-mark" />
        {shown.map((l) => {
          const v = l.key === 'nearest' ? (metric === 'strict' ? props.run.nearest : props.run.nearestRoad) : l.key === variant ? (metric === 'strict' ? props.run.hmm : props.run.hmmRoad) : null;
          return v === null ? null : <circle key={l.key} cx={x(sigma)} cy={y(v)} r={4.5} className={`hw-rundot ${l.cls}`} />;
        })}
        {hp && hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={H - M.b} className="hw-hover" />
            {shown.map((l) => (
              <circle key={l.key} cx={x(hover)} cy={y(val(hp, l.key))} r={3.5} className={`hw-hdot ${l.cls}`} />
            ))}
          </g>
        )}
      </svg>
      <ul className="hw-legend">
        {shown.map((l) => (
          <li key={l.key} className={l.cls}>
            <svg width="26" height="10" aria-hidden="true">
              <path d="M1 5H25" className={`hw-line ${l.cls}`} />
            </svg>
            {l.label}
            {hp && <b>{pct(val(hp, l.key))}</b>}
          </li>
        ))}
        <li className="hw-note">
          {hover !== null ? `at ${hover} m` : 'Dots: your current run. Click the chart to set the noise.'}
        </li>
      </ul>
      <p className="sr-only" aria-live="off">
        {summary}
      </p>
      <details className="hw-table">
        <summary>Show the numbers as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Noise (m)</th>
              {LINES.map((l) => (
                <th key={l.key} scope="col">
                  {l.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.sigma} className={p.sigma === at(SCORE_SIGMAS, at5(sigma)) ? 'now' : ''}>
                <th scope="row">{p.sigma}</th>
                {LINES.map((l) => (
                  <td key={l.key}>{pct(val(p, l.key))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
