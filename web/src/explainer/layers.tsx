import { useMemo } from 'react';
import { graphIndexFor, isOnRoute, type Repair } from '../lib/hmm';
import { ArcLine } from './MapStage';
import type { Model } from './model';
import { arcsPath, at } from './util';

const P = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** Where to put rank badges so badges of roads that share a foot point do not sit on top of each other. */
const spread = (f: { x: number; y: number }, c: { fx: number; fy: number }, r: number, n: number) => Math.atan2(c.fy - f.y, c.fx - f.x) + (r - (n - 1) / 2) * 0.5;

/** Step 1: the K nearest roads to one fix. */
export function CandidateLayer({ model, sel, u }: { model: Model; sel: number; u: number }) {
  const { net, fixes, dec } = model;
  const f = at(fixes, sel);
  const cs = at(dec.cands, sel);
  const reach = at(cs, cs.length - 1).dist;
  return (
    <g>
      <circle cx={f.x} cy={f.y} r={Math.max(reach, 3)} className="hw-reach" />
      {cs.map((c, r) => (
        <g key={c.arc}>
          <ArcLine net={net} ids={[c.arc]} className={`hw-cand hw-cand-${Math.min(r, 4)}`} />
          <line x1={f.x} y1={f.y} x2={c.fx} y2={c.fy} className="hw-leader" />
          <g transform={`translate(${P(c.fx + Math.cos(spread(f, c, r, cs.length)) * 10 * u, c.fy + Math.sin(spread(f, c, r, cs.length)) * 10 * u)})`}>
            <circle r={7.5 * u} className="hw-badge" />
            <text className="hw-badge-t" fontSize={9.5 * u} textAnchor="middle" dy={3.3 * u}>
              {r + 1}
            </text>
          </g>
        </g>
      ))}
    </g>
  );
}

/** The route the transition measures between two candidates, as a list of points. */
function routePoints(model: Model, t: number, i: number, j: number): [number, number][] | null {
  const { net, dec } = model;
  const a = at(at(dec.cands, t), i);
  const b = at(at(dec.cands, t + 1), j);
  const A = at(net.arcs, a.arc);
  const B = at(net.arcs, b.arc);
  const pts: [number, number][] = [];
  if (dec.options.variant === 'points') {
    if (a.arc === b.arc) return [[a.fx, a.fy], [b.fx, b.fy]];
    pts.push([a.fx, a.fy], [A.bx, A.by]);
  } else {
    if (a.arc === b.arc) return [];
    pts.push([A.bx, A.by]);
  }
  const bridge = graphIndexFor(net).bridge(a.arc, b.arc);
  if (bridge === null) return null;
  for (const id of bridge) {
    const x = at(net.arcs, id);
    pts.push([x.ax, x.ay], [x.bx, x.by]);
  }
  pts.push([B.ax, B.ay]);
  if (dec.options.variant === 'points') pts.push([b.fx, b.fy]);
  return pts;
}

/** Step 2: every transition between the candidates of fix t and fix t + 1; width is the score. */
export function TransitionLayer(p: { model: Model; t: number; hover: [number, number] | null; onHover: (h: [number, number] | null) => void; u: number }) {
  const { model, t, hover, u } = p;
  const { net, fixes, dec } = model;
  const from = at(dec.cands, t);
  const to = at(dec.cands, t + 1);
  const lines = useMemo(() => {
    const out: { i: number; j: number; prob: number }[] = [];
    from.forEach((_, i) => to.forEach((__, j) => out.push({ i, j, prob: dec.transition(t + 1, i, j).prob })));
    return out.sort((a, b) => a.prob - b.prob);
  }, [from, to, dec, t]);
  const route = hover ? routePoints(model, t, hover[0], hover[1]) : null;
  const f0 = at(fixes, t);
  const f1 = at(fixes, t + 1);
  return (
    <g>
      <ArcLine net={net} ids={from.map((c) => c.arc)} className="hw-cand hw-cand-4" />
      <ArcLine net={net} ids={to.map((c) => c.arc)} className="hw-cand hw-cand-4" />
      <line x1={f0.x} y1={f0.y} x2={f1.x} y2={f1.y} className="hw-straight" />
      {lines.map((l) => {
        const a = at(from, l.i);
        const b = at(to, l.j);
        const on = hover && hover[0] === l.i && hover[1] === l.j;
        return (
          <line
            key={`${l.i}-${l.j}`}
            x1={a.fx}
            y1={a.fy}
            x2={b.fx}
            y2={b.fy}
            className={`hw-tr${on ? ' on' : ''}`}
            style={{ strokeWidth: Math.max(0.6, 10 * l.prob) }}
            onPointerEnter={() => p.onHover([l.i, l.j])}
            onPointerLeave={() => p.onHover(null)}
          />
        );
      })}
      {route && route.length > 1 && <path d={`M${route.map((q) => P(q[0], q[1])).join('L')}`} className="hw-route" />}
      {[f0, f1].map((f, k) => (
        <g key={k} transform={`translate(${P(f.x, f.y - 15 * u)})`}>
          <text className="hw-pair" fontSize={11 * u} textAnchor="middle">
            {k === 0 ? 'fix A' : 'fix B'}
          </text>
        </g>
      ))}
    </g>
  );
}

/** Step 3: the best path so far, the backtracked path, the nearest-road baseline, and where each is wrong. */
export function ViterbiLayer(p: { model: Model; n: number; showBaseline: boolean; showHmm: boolean; u: number }) {
  const { model, n, u } = p;
  const { net, dec, fixes } = model;
  const T = fixes.length;
  const forward = Math.min(n, T);
  const back = Math.max(0, n - T);
  const partial = useMemo(() => {
    if (forward < 1 || back > 0) return [];
    const col = forward - 1;
    const row = at(dec.delta, col);
    let j = row.indexOf(Math.max(...row));
    const ids: number[] = [];
    for (let t = col; t >= 0; t--) {
      ids.push(at(at(dec.cands, t), j).arc);
      j = at(at(dec.psi, t), j);
    }
    return ids;
  }, [dec, forward, back]);
  const base = useMemo(() => dec.nearestArcs.slice(0, forward), [dec, forward]);
  const final = useMemo(() => dec.hmmArcs.slice(T - back), [dec, T, back]);
  const done = n >= 2 * T;
  const active = back > 0 ? T - back : forward - 1;
  return (
    <g>
      {p.showBaseline && <ArcLine net={net} ids={base} className="hw-base" />}
      {p.showHmm && partial.length > 0 && <ArcLine net={net} ids={partial} className="hw-partial" />}
      {p.showHmm && final.length > 0 && <ArcLine net={net} ids={final} className="hw-hmm" />}
      {done &&
        fixes.map((f, t) => (
          <g key={f.t} aria-hidden="true">
            {p.showBaseline && !isOnRoute(net, at(dec.nearestArcs, t), false) && <circle cx={f.x} cy={f.y} r={9 * u} className="hw-miss-n" />}
            {p.showHmm && !isOnRoute(net, at(dec.hmmArcs, t), false) && <circle cx={f.x} cy={f.y} r={12.5 * u} className="hw-miss-h" />}
          </g>
        ))}
      {n > 0 && !done && active >= 0 && <circle cx={at(fixes, active).x} cy={at(fixes, active).y} r={11 * u} className="hw-now" />}
    </g>
  );
}

/** Step 4: matched roads, the roads taken out, and the shortest-path bridges that repair the gaps. */
export function RepairLayer(p: { model: Model; matched: number[]; removed: ReadonlySet<number>; rep: Repair; progress: number; onToggle: (idx: number) => void; u: number }) {
  const { model, matched, removed, rep, progress, u } = p;
  const { net } = model;
  const kept = matched.filter((_, i) => !removed.has(i));
  const gone = matched.filter((_, i) => removed.has(i));
  const bridges = rep.gaps.slice(0, progress).flatMap((g) => g.bridge ?? []);
  const open = rep.gaps.slice(progress);
  return (
    <g>
      {gone.length > 0 && <ArcLine net={net} ids={gone} className="hw-gone" />}
      <ArcLine net={net} ids={kept} className="hw-hmm" />
      {bridges.length > 0 && <ArcLine net={net} ids={bridges} className="hw-bridge" />}
      {open.map((g) => {
        const a = at(net.arcs, at(rep.matched, g.from));
        const b = at(net.arcs, at(rep.matched, g.to));
        return (
          <g key={`${g.from}-${g.to}`} aria-hidden="true">
            <line x1={a.bx} y1={a.by} x2={b.ax} y2={b.ay} className="hw-jump" />
            <text x={(a.bx + b.ax) / 2} y={(a.by + b.ay) / 2 - 8 * u} fontSize={12 * u} textAnchor="middle" className="hw-jump-t">
              gap
            </text>
          </g>
        );
      })}
      {matched.map((id, i) => (
        <path key={`${id}-${i}`} d={arcsPath(net, [id])} className="hw-click" onPointerDown={() => p.onToggle(i)} />
      ))}
    </g>
  );
}

/** Step 5: the roads the decoder chose, with the fixes that landed on the opposite-direction twin marked. */
export function TwinLayer(p: { model: Model; twinFixes: number[]; focus: number | null; u: number }) {
  const { model, twinFixes, focus, u } = p;
  const { net, fixes, dec } = model;
  const wrong = focus === null ? null : at(net.arcs, at(dec.hmmArcs, focus));
  const right = focus === null ? null : at(net.arcs, at(fixes, focus).truthArc);
  return (
    <g>
      <ArcLine net={net} ids={dec.hmmArcs} className="hw-hmm hw-thin" />
      {right && <ArcLine net={net} ids={[right.id]} className="hw-truearc" />}
      {wrong && <ArcLine net={net} ids={[wrong.id]} className="hw-twinarc" />}
      {twinFixes.map((t) => {
        const f = at(fixes, t);
        return <rect key={f.t} x={f.x - 6.5 * u} y={f.y - 6.5 * u} width={13 * u} height={13 * u} transform={`rotate(45 ${f.x} ${f.y})`} className={`hw-twinmark${t === focus ? ' on' : ''}`} aria-hidden="true" />;
      })}
    </g>
  );
}
