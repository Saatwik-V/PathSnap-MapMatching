import { memo, useMemo, type ReactNode } from 'react';
import { positionAt, type Network } from '../lib/hmm';
import { STEPS, type Model, type StepId, type View } from './model';
import { arcsPath, at } from './util';

const f1 = (n: number) => n.toFixed(1);

/** Small chevrons that show each road's direction of travel. */
function chevrons(net: Network, size: number): string {
  let d = '';
  for (const a of net.arcs) {
    const mx = (a.ax + a.bx) / 2;
    const my = (a.ay + a.by) / 2;
    const c = Math.cos(a.heading);
    const s = Math.sin(a.heading);
    const tip = [mx + c * size, my + s * size];
    const w1 = [mx - c * size - s * size, my - s * size + c * size];
    const w2 = [mx - c * size + s * size, my - s * size - c * size];
    d += `M${f1(w1[0] as number)} ${f1(w1[1] as number)}L${f1(tip[0] as number)} ${f1(tip[1] as number)}L${f1(w2[0] as number)} ${f1(w2[1] as number)}`;
  }
  return d;
}

const Roads = memo(function Roads({ net, u }: { net: Network; u: number }) {
  const two = useMemo(() => arcsPath(net, net.arcs.filter((a) => a.twoWay).map((a) => a.id)), [net]);
  const one = useMemo(() => arcsPath(net, net.arcs.filter((a) => !a.twoWay).map((a) => a.id)), [net]);
  const chev = useMemo(() => chevrons(net, 2.6 * u), [net, u]);
  return (
    <g>
      <path d={two} className="hw-road" />
      <path d={one} className="hw-road hw-road-dual" />
      <path d={chev} className="hw-chev" />
    </g>
  );
});

function Frame({ u }: { u: number }) {
  const ticks: ReactNode[] = [];
  for (let x = 0; x <= 600; x += 100) {
    ticks.push(
      <g key={`x${x}`}>
        <line x1={x} x2={x} y1={-24} y2={-24 + 6 * u} className="hw-tick" />
        <line x1={x} x2={x} y1={414} y2={414 - 6 * u} className="hw-tick" />
        <text x={x} y={430 + 4 * u} textAnchor="middle" className="hw-axis" fontSize={10 * u}>
          {x}
        </text>
      </g>,
    );
  }
  for (let y = 0; y <= 400; y += 100) {
    ticks.push(
      <g key={`y${y}`}>
        <line x1={-24} x2={-24 + 6 * u} y1={y} y2={y} className="hw-tick" />
        <line x1={624} x2={624 - 6 * u} y1={y} y2={y} className="hw-tick" />
        <text x={-30} y={y + 3.5 * u} textAnchor="end" className="hw-axis" fontSize={10 * u}>
          {y}
        </text>
      </g>,
    );
  }
  return (
    <g aria-hidden="true">
      <rect x={-24} y={-24} width={648} height={438} className="hw-frame" />
      {ticks}
      <text x={-24} y={444 + 4 * u} className="hw-axis" fontSize={10 * u}>
        metres, toy coordinates
      </text>
    </g>
  );
}

function Labels({ u }: { u: number }) {
  const fs = 10.5 * u;
  return (
    <g aria-hidden="true" className="hw-labels" fontSize={fs}>
      <text x={300} y={229}>
        dual carriageway
      </text>
      <text x={300} y={299}>
        one road each way, 26 m apart
      </text>
      <text x={560} y={192} textAnchor="middle">
        diagonal
      </text>
      <text x={606} y={247} textAnchor="start">
        junction
      </text>
    </g>
  );
}

export interface StageProps {
  model: Model;
  step: StepId;
  sel: number;
  onSelect: (i: number) => void;
  shown: number;
  carT: number | null;
  showTruth: boolean;
  showErrors: boolean;
  u: number;
  view: View;
  layers: ReactNode;
}

export function MapStage(p: StageProps) {
  const { model, u } = p;
  const { net, drive, fixes } = model;
  const truth = useMemo(() => drive.path.map((q, i) => `${i === 0 ? 'M' : 'L'}${f1(q[0])} ${f1(q[1])}`).join(''), [drive]);
  const car = p.carT === null ? null : positionAt(drive, net, p.carT);
  const stepTitle = at(STEPS, STEPS.findIndex((s) => s.id === p.step)).title;
  return (
    <svg
      className="hw-map"
      viewBox={`${p.view.x.toFixed(2)} ${p.view.y.toFixed(2)} ${p.view.w.toFixed(2)} ${p.view.h.toFixed(2)}`}
      role="img"
      aria-label={`Toy road network with ${fixes.length} noisy GPS fixes. ${stepTitle}.`}
    >
      <title>Toy network, not a real map</title>
      <Frame u={u} />
      <Roads net={net} u={u} />
      <Labels u={u} />
      {p.showTruth && <path d={truth} className="hw-truth" />}
      {p.layers}
      {p.showErrors &&
        fixes.slice(0, p.shown).map((f) => <line key={`e${f.t}`} x1={f.x} y1={f.y} x2={f.truthX} y2={f.truthY} className="hw-err" />)}
      <g>
        {fixes.slice(0, p.shown).map((f, i) => (
          <g key={f.t} className={`hw-fix${i === p.sel ? ' sel' : ''}`} onPointerDown={() => p.onSelect(i)}>
            <circle cx={f.x} cy={f.y} r={13 * u} className="hw-hit" />
            {i === p.sel && <circle cx={f.x} cy={f.y} r={9.5 * u} className="hw-selring" />}
            <circle cx={f.x} cy={f.y} r={4.6 * u} className="hw-dot" />
          </g>
        ))}
      </g>
      {car && (
        <g className="hw-car" transform={`translate(${f1(car.x)} ${f1(car.y)}) rotate(${(car.angle * 180) / Math.PI})`} aria-hidden="true">
          <path d={`M${9 * u} 0L${-6 * u} ${-5.5 * u}L${-3 * u} 0L${-6 * u} ${5.5 * u}Z`} />
        </g>
      )}
    </svg>
  );
}

/** Highlights a set of arcs as a thick line. */
export function ArcLine({ net, ids, className }: { net: Network; ids: readonly number[]; className: string }) {
  const d = useMemo(() => arcsPath(net, ids), [net, ids]);
  return <path d={d} className={className} />;
}
