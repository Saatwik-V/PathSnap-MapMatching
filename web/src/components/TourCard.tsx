import { useEffect, useRef } from 'react';
import type { TourStep } from '../lib/tour';

interface Props {
  steps: TourStep[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}

/** The tour card: a title, a few plain sentences, and previous, next and skip. The heading takes focus when a step opens so a screen reader reads it. */
export function TourCard({ steps, index, onIndex, onClose }: Props) {
  const step = steps[index];
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
  }, [index]);
  if (!step) return null;
  const last = index === steps.length - 1;
  return (
    <aside className="tour" role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-describedby="tour-body">
      <p className="tour-count">
        Step {index + 1} of {steps.length}
      </p>
      <h2 id="tour-title" tabIndex={-1} ref={head}>
        {step.title}
      </h2>
      <p id="tour-body">{step.body}</p>
      {step.link && (
        <p>
          <a href={step.link.href}>{step.link.label}</a>
        </p>
      )}
      <ol className="tour-dots" aria-hidden="true">
        {steps.map((s, i) => (
          <li key={s.id} className={i === index ? 'is-here' : i < index ? 'is-done' : undefined} />
        ))}
      </ol>
      <div className="tour-actions">
        <button type="button" className="btn-quiet" onClick={onClose}>
          {last ? 'Close' : 'Skip tour'}
        </button>
        <span className="tour-nav">
          <button type="button" className="btn-quiet" onClick={() => onIndex(index - 1)} disabled={index === 0}>
            Previous
          </button>
          {!last && (
            <button type="button" className="btn" onClick={() => onIndex(index + 1)}>
              Next
            </button>
          )}
        </span>
      </div>
    </aside>
  );
}
