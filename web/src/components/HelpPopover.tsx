import { useEffect, useId, useRef, useState } from 'react';
import { SHORTCUTS } from '../lib/shortcuts';

/** A small popover listing the shortcuts. Shortcuts apply when the focus is not on the map or a form field: with the map focused, the arrow keys pan it. */
export function HelpPopover() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);
  return (
    <div className="help" ref={box}>
      <button type="button" className="tool" aria-expanded={open} aria-controls={id} aria-label="Keyboard shortcuts" onClick={() => setOpen((o) => !o)}>
        ?
      </button>
      {open && (
        <div className="help-pop" id={id} role="region" aria-label="Keyboard shortcuts">
          <dl>
            {SHORTCUTS.map(([k, v]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p>With the map focused, the arrow keys pan it instead. Tab to leave the map.</p>
        </div>
      )}
    </div>
  );
}
