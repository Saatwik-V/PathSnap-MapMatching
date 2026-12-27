import { countUp, type StoryNumbers as Numbers } from '../lib/stages';

interface Props {
  numbers: Numbers;
  /** which line is the latest one lit: 0 nearest road, 1 classifier, 2 + HMM, 3 + repair */
  step: number;
  /** 0..1 through the whole beat */
  p: number;
  reduced: boolean;
}

const fmt = (v: number | null) => (v === null ? '\u2014' : v.toFixed(1));

/**
 * Beat five: four stage averages climb on a green sign. They are different measures and the labels say so (right, right, joined up).
 * Values come from the summary the API serves; a missing one shows a dash.
 */
export function StoryNumbers({ numbers, step, p, reduced }: Props) {
  const rows: { name: string; unit: string; value: number | null; bar: number | null }[] = [
    { name: 'Nearest road', unit: 'on the right road', value: numbers.nearest, bar: numbers.nearest },
    { name: 'Classifier alone', unit: 'on the right road', value: numbers.classifier, bar: numbers.classifier },
    { name: '+ HMM', unit: 'on the right road', value: numbers.hmm, bar: numbers.hmm },
    { name: '+ Repair', unit: 'joined up', value: numbers.repairContinuity, bar: numbers.repairContinuity },
  ];
  return (
    <section className="sign story-numbers" aria-label="Average over 10 test trips">
      <ul>
        {rows.map((r, i) => {
          const lit = i <= step;
          const local = reduced ? 1 : Math.max(0, Math.min(1, p * 4 - i));
          const start = i === 0 ? 0 : i === 1 ? (numbers.nearest ?? 50) : i === 2 ? (numbers.classifier ?? 50) : (numbers.joinedBefore ?? 50);
          const v = r.value === null ? null : countUp(start, r.value, local);
          return (
            <li key={r.name} className={lit ? 'is-lit' : undefined}>
              <span className="sn-name">{r.name}</span>
              <span className="sn-val">{lit ? fmt(v) : '\u2014'}</span>
              <span className="sn-unit">{lit ? `% ${r.unit}` : ''}</span>
              <span className={`bar${i === 3 ? ' bar-join' : ''}`} aria-hidden="true">
                <span className="bar-fill" style={{ width: lit && r.bar !== null ? `${r.bar}%` : '0%' }} />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
