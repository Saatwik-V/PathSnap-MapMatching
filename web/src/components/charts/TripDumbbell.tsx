import { useState, type KeyboardEvent } from 'react';
import { ABSENT } from '../../lib/format';
import { marksFor, type DumbbellMetric, type Mark } from '../../lib/dumbbell';
import type { SummaryTripRow } from '../../lib/types';

const W = 680;
const LEFT = 92;
const RIGHT = 20;
const TOP = 26;
const ROW = 36;
const MIN = 60;
const MAX = 100;

const x = (v: number) => LEFT + ((Math.max(MIN, Math.min(MAX, v)) - MIN) / (MAX - MIN)) * (W - LEFT - RIGHT);

function Shape({ k, cx, cy }: { k: Mark['key']; cx: number; cy: number }) {
  if (k === 'clf') return <circle cx={cx} cy={cy} r={6} className="mk mk-clf" />;
  if (k === 'hmm') return <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} className="mk mk-hmm" />;
  return <path d={`M${cx} ${cy - 8} L${cx + 7} ${cy} L${cx} ${cy + 8} L${cx - 7} ${cy} Z`} className="mk mk-rep" />;
}

interface Props {
  rows: SummaryTripRow[];
  metric: DumbbellMetric;
  onOpen: (id: string) => void;
}

/**
 * One row per trip, one mark per pipeline stage on a shared scale from 60 to 100. A dumbbell, not bars: the length of the line between the
 * marks is the gain, and the axis does not start at zero, which the axis labels say. Each row is a button: hover or focus fills the readout
 * under the chart with every number, click or Enter opens the trip in the replay. A stage the data lacks is left out, not drawn as zero.
 */
export function TripDumbbell({ rows, metric, onOpen }: Props) {
  const [active, setActive] = useState<string | null>(null);
  const height = TOP + rows.length * ROW + 10;
  const ticks = [60, 70, 80, 90, 100];
  const current = rows.find((r) => r.id === active) ?? null;
  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(id);
    }
  };
  const stages = metric === 'accuracy' ? ['clf', 'rep'] : ['clf', 'hmm', 'rep'];
  const legendLabel = (k: string) => (metric === 'accuracy' ? (k === 'clf' ? 'Classifier alone' : 'HMM (repair leaves it unchanged)') : k === 'clf' ? 'Classifier alone' : k === 'hmm' ? 'HMM' : 'HMM plus repair');
  return (
    <figure className="chart dumbbell">
      <svg viewBox={`0 0 ${W} ${height}`} role="group" aria-label={`Per-trip ${metric} at each pipeline stage, ${rows.length} trips. Each row opens the trip.`} style={{ width: '100%', height: 'auto' }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={TOP - 6} y2={height - 8} className="chart-grid" />
            <text x={x(t)} y={TOP - 12} textAnchor="middle" className="chart-tick">
              {t}%
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const y = TOP + i * ROW + ROW / 2;
          const marks = marksFor(r, metric);
          const present = marks.filter((m): m is Mark & { value: number } => m.value !== null);
          const lo = present.length ? Math.min(...present.map((m) => m.value)) : 0;
          const hi = present.length ? Math.max(...present.map((m) => m.value)) : 0;
          const spoken = marks.map((m) => `${m.label} ${m.shown === ABSENT ? 'not in the data' : m.shown}`).join(', ');
          return (
            <g
              key={r.id}
              className={`drow${active === r.id ? ' is-active' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`Trip ${r.id}: ${spoken}. Open in the replay.`}
              onClick={() => onOpen(r.id)}
              onKeyDown={(e) => onKey(e, r.id)}
              onMouseEnter={() => setActive(r.id)}
              onMouseLeave={() => setActive((a) => (a === r.id ? null : a))}
              onFocus={() => setActive(r.id)}
              onBlur={() => setActive((a) => (a === r.id ? null : a))}
            >
              <rect x={0} y={y - ROW / 2} width={W} height={ROW} className="drow-hit" />
              <text x={LEFT - 12} y={y + 4} textAnchor="end" className="chart-label">
                {r.id}
              </text>
              {present.length > 1 && <line x1={x(lo)} x2={x(hi)} y1={y} y2={y} className="dline" />}
              {present.map((m) => (
                <Shape key={m.key} k={m.key} cx={x(m.value)} cy={y} />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="chart-key">
        {stages.map((k) => (
          <span key={k}>
            <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false">
              <Shape k={k as Mark['key']} cx={9} cy={9} />
            </svg>
            {legendLabel(k)}
          </span>
        ))}
        <span className="axis-note">Scale runs from 60% to 100%, not from zero.</span>
      </figcaption>
      <p className="readout-line" aria-live="polite">
        {current ? (
          <>
            <strong>Trip {current.id}</strong>
            {marksFor(current, metric).map((m) => (
              <span key={m.key}>
                {m.label}: <b>{m.shown}</b>
              </span>
            ))}
          </>
        ) : (
          'Hover or focus a row for the numbers. Click it to open that trip in the replay.'
        )}
      </p>
    </figure>
  );
}
