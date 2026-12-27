import { useId, type ReactNode } from 'react';

/** A labelled range input with a live value, native keyboard behaviour and a big touch target. */
export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  valueText: string;
  hint?: ReactNode;
  ends?: [string, string];
}) {
  const id = useId();
  const { label, value, min, max, step = 1, onChange, valueText, hint, ends } = props;
  return (
    <div className="hw-field">
      <div className="hw-field-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="hw-val">
          {valueText}
        </output>
      </div>
      <input
        id={id}
        className="hw-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {ends && (
        <div className="hw-ends" aria-hidden="true">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </div>
      )}
      {hint && <p className="hw-hint">{hint}</p>}
    </div>
  );
}

/** A radio group drawn as joined buttons. Native radios underneath, so arrow keys work. */
export function Segmented<T extends string>(props: { legend: string; value: T; options: { value: T; label: string; sub?: string }[]; onChange: (v: T) => void; name: string }) {
  return (
    <fieldset className="hw-seg">
      <legend>{props.legend}</legend>
      <div className="hw-seg-row">
        {props.options.map((o) => (
          <label key={o.value} className={props.value === o.value ? 'on' : ''}>
            <input type="radio" name={props.name} value={o.value} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
            <span>{o.label}</span>
            {o.sub && <small> {o.sub}</small>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
