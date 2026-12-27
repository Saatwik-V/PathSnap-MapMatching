import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GUIDE_STEPS, placeCard, type Box, type GuideState } from '../lib/guide';

interface Props {
  state: GuideState;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  /** Escape or the close button: leave, but remember the step */
  onPause: () => void;
  /** called with the step id when it becomes current, so a phone can open the right sheet first */
  onStep?: (id: (typeof GUIDE_STEPS)[number]['id']) => void;
}

const PAD = 8;

function measure(id: string): Box | null {
  const el = document.querySelector<HTMLElement>(`[data-guide="${id}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD };
}

/**
 * A spotlight tour of the real controls. The page darkens except for a hole around the control being explained, with a card beside it.
 * Focus is trapped in the card (Tab cycles Back, Next, Skip), Escape leaves, the arrow keys move, and focus returns to what had it before.
 */
export function Guide({ state, onNext, onBack, onSkip, onPause, onStep }: Props) {
  const card = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 80 });
  const step = GUIDE_STEPS[state.at] ?? GUIDE_STEPS[0]!;
  const last = state.at === GUIDE_STEPS.length - 1;

  // Remember where focus was, and give it back when the tour closes.
  useEffect(() => {
    if (!state.open) return;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      returnTo.current?.focus?.({ preventScroll: true });
    };
  }, [state.open]);

  useEffect(() => {
    if (state.open) onStep?.(step.id);
  }, [state.open, step.id, onStep]);

  const place = useCallback(() => {
    const b = measure(step.id);
    setBox(b);
    const c = card.current;
    const view = { width: window.innerWidth, height: window.innerHeight };
    const size = c ? { width: c.offsetWidth, height: c.offsetHeight } : { width: 320, height: 150 };
    setPos(b ? placeCard(b, size, view) : { left: Math.max(10, view.width / 2 - size.width / 2), top: Math.max(10, view.height / 2 - size.height / 2) });
  }, [step.id]);

  // Measure after the step's sheet has had a moment to open, and again on resize or scroll.
  useLayoutEffect(() => {
    if (!state.open) return;
    const raf = requestAnimationFrame(place);
    const t = window.setTimeout(place, 260);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [state.open, state.at, place]);

  // Focus the card when a step appears.
  useEffect(() => {
    if (state.open) card.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }, [state.open, state.at]);

  // Keys are handled on the window while the tour is open (capture phase), so the card needs no handler of its own.
  useEffect(() => {
    if (!state.open) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onPause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onBack();
      } else if (e.key === 'Tab') {
        const items = Array.from(card.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
        if (items.length === 0) return;
        const first = items[0] as HTMLElement;
        const lastEl = items[items.length - 1] as HTMLElement;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          first.focus();
        } else if (!card.current?.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [state.open, onPause, onNext, onBack]);

  if (!state.open) return null;

  return (
    <div className="guide">
      {box ? (
        <div className="guide-hole" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} aria-hidden="true" />
      ) : (
        <div className="guide-shade" aria-hidden="true" />
      )}
      <div className="guide-card" ref={card} role="dialog" aria-modal="true" aria-labelledby="guide-title" aria-describedby="guide-body" style={{ left: pos.left, top: pos.top }}>
        <h2 id="guide-title">{step.title}</h2>
        <p id="guide-body">{step.body}</p>
        <div className="guide-foot">
          <span className="guide-count">
            {state.at + 1} of {GUIDE_STEPS.length}
          </span>
          <button type="button" className="guide-skip" onClick={onSkip}>
            Skip
          </button>
          <button type="button" className="guide-back" onClick={onBack} disabled={state.at === 0}>
            Back
          </button>
          <button type="button" className="guide-next" onClick={onNext} data-autofocus>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
