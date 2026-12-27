import { useEffect, useMemo, useRef } from 'react';

import type { Model } from './model';
import { at, useReducedMotion } from './util';

const COL = 30;
const ROW = 22;
const TOP = 26;
const LEFT = 54;

/**
 * The trellis: one column per fix, one node per candidate road (nearest at the top). `n` counts micro-steps:
 * 1..T reveal columns left to right (the forward pass), T+1..2T walk the best path back from the last column.
 */
export function Trellis({ model, n, sel, onSelect }: { model: Model; n: number; sel: number; onSelect: (t: number) => void }) {
  const { dec, fixes } = model;
  const T = fixes.length;
  const K = model.params.k;
  const forward = Math.min(n, T);
  const back = Math.max(0, n - T);
  const reduced = useReducedMotion();
  const scroller = useRef<HTMLDivElement | null>(null);
  const W = LEFT + T * COL + 10;
  const H = TOP + K * ROW + 14;
  const active = back > 0 ? T - back : Math.max(0, forward - 1);

  useEffect(() => {
    const el = scroller.current;
    if (!el || n === 0) return;
    const x = LEFT + active * COL - el.clientWidth / 2;
    el.scrollTo?.({ left: Math.max(0, x), behavior: reduced ? 'auto' : 'smooth' });
  }, [active, n, reduced]);

  const pos = (t: number, j: number) => [LEFT + t * COL + COL / 2, TOP + j * ROW + ROW / 2] as const;
  const pathNodes = useMemo(() => new Set(dec.path.map((j, t) => `${t}:${j}`)), [dec]);
  const edges = useMemo(() => {
    const out: { t: number; j: number; i: number; best: boolean }[] = [];
    for (let t = 1; t < T; t++) at(dec.cands, t).forEach((_, j) => out.push({ t, j, i: at(at(dec.psi, t), j), best: dec.path[t] === j && dec.path[t - 1] === at(at(dec.psi, t), j) }));
    return out;
  }, [dec, T]);

  return (
    <div className="hw-trellis" ref={scroller} tabIndex={0} role="region" aria-label="Viterbi trellis: one column per GPS fix, one node per candidate road. Scroll sideways.">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Trellis with ${T} columns and ${K} candidates per column`}>
        <text x={4} y={TOP + 4} className="hw-axis" fontSize="10">
          nearest
        </text>
        <text x={4} y={TOP + (K - 1) * ROW + ROW - 2} className="hw-axis" fontSize="10">
          farthest
        </text>
        {edges.map((e) => {
          const revealed = e.t < forward;
          const chosen = e.best && back > 0 && e.t >= T - back + 1;
          if (!revealed && !chosen) return null;
          const [x0, y0] = pos(e.t - 1, e.i);
          const [x1, y1] = pos(e.t, e.j);
          return <line key={`${e.t}-${e.j}`} x1={x0} y1={y0} x2={x1} y2={y1} className={chosen ? 'hw-edge best' : 'hw-edge'} />;
        })}
        {fixes.map((f, t) => {
          const x = LEFT + t * COL + COL / 2;
          const row = at(dec.delta, t);
          const top = Math.max(...row);
          return (
            <g key={f.t}>
              <text x={x} y={14} textAnchor="middle" className={`hw-axis${t === sel ? ' hot' : ''}`} fontSize="10">
                {t + 1}
              </text>
              {at(dec.cands, t).map((c, j) => {
                const [cx, cy] = pos(t, j);
                const shown = t < forward;
                const onPath = pathNodes.has(`${t}:${j}`);
                const lit = back > 0 && t >= T - back && onPath;
                const rel = shown ? Math.exp(Math.max(-12, (row[j] as number) - top)) : 0;
                const truth = c.arc === f.truthArc;
                return (
                  <g key={c.arc} onPointerDown={() => onSelect(t)} className="hw-node-g">
                    <circle cx={cx} cy={cy} r={7} className={`hw-node${shown ? '' : ' off'}${lit ? ' lit' : ''}`} style={shown && !lit ? { fillOpacity: 0.15 + 0.85 * rel } : undefined} />
                    {truth && <circle cx={cx} cy={cy} r={9.5} className="hw-truthring" />}
                    {j === 0 && shown && <path d={`M${cx - 11} ${cy - 3}l-4 3 4 3z`} className="hw-nearmark" />}
                    <title>{`fix ${t + 1}, candidate ${j + 1}: road ${c.arc}, ${c.dist.toFixed(1)} m away${shown ? `, log score ${(row[j] as number).toFixed(1)}` : ''}${truth ? ', the road the car was on' : ''}`}</title>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
