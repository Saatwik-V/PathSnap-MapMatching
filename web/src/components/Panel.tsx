import { useId, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  children: ReactNode;
  className?: string;
  /** a phone shows one panel at a time in a bottom sheet, so the panel cannot be collapsed on its own there */
  active?: boolean;
  defaultOpen?: boolean;
  /** shown in the heading row beside the collapse button, e.g. a count */
  meta?: ReactNode;
}

/** A floating, collapsible panel with a ruled title strip. The collapse button is the heading, so keyboard and screen-reader users get the state for free. */
export function Panel({ title, children, className, active, defaultOpen = true, meta }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <section className={`panel${className ? ` ${className}` : ''}${open ? '' : ' is-closed'}`} data-active={active ? '' : undefined} aria-label={title}>
      <h2 className="panel-head">
        <button type="button" className="panel-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
          <span>{title}</span>
          <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true" focusable="false">
            <path d="M1 1.5 6 6.5 11 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        </button>
        {meta && <span className="panel-meta">{meta}</span>}
      </h2>
      <div className="panel-body" id={bodyId} inert={!open || undefined}>
        <div className="panel-inner">{children}</div>
      </div>
    </section>
  );
}
