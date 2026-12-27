import { act, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Guide } from '../src/components/Guide';
import { useGuide } from '../src/hooks/useGuide';
import { GUIDE_CLOSED, GUIDE_STEPS, guideReducer, placeCard } from '../src/lib/guide';
import { KEYS, isFirstVisit, readGuide, readHints, readVisit, rememberVisit, writeGuide, writeHints } from '../src/lib/storage';

beforeEach(() => window.localStorage.clear());

describe('guide steps', () => {
  it('has seven or eight steps, a short title and at most 20 words each, all pointing at a different control', () => {
    expect(GUIDE_STEPS.length).toBeGreaterThanOrEqual(7);
    expect(GUIDE_STEPS.length).toBeLessThanOrEqual(8);
    for (const s of GUIDE_STEPS) {
      expect(s.body.split(/\s+/).length).toBeLessThanOrEqual(20);
      expect(s.title.split(/\s+/).length).toBeLessThanOrEqual(6);
    }
    expect(new Set(GUIDE_STEPS.map((s) => s.id)).size).toBe(GUIDE_STEPS.length);
  });
});

describe('guide reducer', () => {
  it('opens at a step, clamps it, moves and closes after the last step', () => {
    let s = guideReducer(GUIDE_CLOSED, { type: 'open', at: 3 });
    expect(s).toEqual({ open: true, at: 3 });
    expect(guideReducer(GUIDE_CLOSED, { type: 'open', at: 99 }).at).toBe(GUIDE_STEPS.length - 1);
    expect(guideReducer(GUIDE_CLOSED, { type: 'open' }).at).toBe(0);
    s = guideReducer(s, { type: 'back' });
    expect(s.at).toBe(2);
    expect(guideReducer({ open: true, at: 0 }, { type: 'back' }).at).toBe(0);
    expect(guideReducer({ open: true, at: GUIDE_STEPS.length - 1 }, { type: 'next' }).open).toBe(false);
    expect(guideReducer(s, { type: 'close' }).open).toBe(false);
  });
  it('ignores moves while closed', () => {
    expect(guideReducer(GUIDE_CLOSED, { type: 'next' })).toBe(GUIDE_CLOSED);
    expect(guideReducer(GUIDE_CLOSED, { type: 'goto', at: 2 })).toBe(GUIDE_CLOSED);
  });
});

describe('where the card goes', () => {
  const view = { width: 1200, height: 800 };
  const card = { width: 320, height: 150 };
  it('sits below a small target when there is room, and above it when there is not', () => {
    const below = placeCard({ left: 500, top: 100, width: 200, height: 40 }, card, view);
    expect(below.top).toBeGreaterThan(140);
    const above = placeCard({ left: 500, top: 700, width: 200, height: 60 }, card, view);
    expect(above.top).toBeLessThan(700);
  });
  it('stays on the screen whatever the target', () => {
    for (const t of [
      { left: 0, top: 0, width: 50, height: 50 },
      { left: 1150, top: 750, width: 50, height: 50 },
      { left: 0, top: 0, width: 1200, height: 800 },
      { left: 10, top: 0, width: 300, height: 790 },
    ]) {
      const p = placeCard(t, card, view);
      expect(p.left).toBeGreaterThanOrEqual(10);
      expect(p.top).toBeGreaterThanOrEqual(10);
      expect(p.left + card.width).toBeLessThanOrEqual(view.width - 10 + 1);
      expect(p.top + card.height).toBeLessThanOrEqual(view.height - 10 + 1);
    }
  });
  it('explains a tall column from beside it', () => {
    const p = placeCard({ left: 10, top: 60, width: 260, height: 600 }, card, view);
    expect(p.left).toBeGreaterThan(270);
  });
});

describe('the guide component', () => {
  function setup(at = 0) {
    const h = { onNext: vi.fn(), onBack: vi.fn(), onSkip: vi.fn(), onPause: vi.fn(), onStep: vi.fn() };
    const utils = render(
      <div>
        <button>before</button>
        <div data-guide={GUIDE_STEPS[at]!.id}>target</div>
        <Guide state={{ open: true, at }} {...h} />
      </div>,
    );
    return { ...h, ...utils };
  }

  it('shows the step title, the count, and focuses Next', () => {
    setup(2);
    const d = screen.getByRole('dialog');
    expect(d).toHaveAttribute('aria-modal', 'true');
    expect(within(d).getByRole('heading', { name: GUIDE_STEPS[2]!.title })).toBeInTheDocument();
    expect(within(d).getByText(`3 of ${GUIDE_STEPS.length}`)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Next' })).toHaveFocus();
  });

  it('keeps Tab inside the card, in both directions', async () => {
    const user = userEvent.setup();
    setup(1);
    const d = screen.getByRole('dialog');
    const names = ['Skip', 'Back', 'Next'];
    for (let i = 0; i < 7; i++) {
      await user.tab();
      expect(d.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(d.contains(document.activeElement)).toBe(true);
    expect(names).toContain(within(d).getAllByRole('button').find((b) => b === document.activeElement)?.textContent);
  });

  it('moves with the arrow keys, leaves with Escape and skips with the Skip button', async () => {
    const user = userEvent.setup();
    const h = setup(1);
    await user.keyboard('{ArrowRight}');
    expect(h.onNext).toHaveBeenCalledTimes(1);
    await user.keyboard('{ArrowLeft}');
    expect(h.onBack).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(h.onPause).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(h.onSkip).toHaveBeenCalledTimes(1);
  });

  it('disables Back on the first step, says Done on the last, and reports the step so a phone can open its sheet', () => {
    const first = setup(0);
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(first.onStep).toHaveBeenCalledWith(GUIDE_STEPS[0]!.id);
    first.unmount();
    setup(GUIDE_STEPS.length - 1);
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('gives focus back to what had it before the tour opened', () => {
    const { rerender } = render(
      <div>
        <button>opener</button>
        <Guide state={GUIDE_CLOSED} onNext={() => {}} onBack={() => {}} onSkip={() => {}} onPause={() => {}} />
      </div>,
    );
    screen.getByRole('button', { name: 'opener' }).focus();
    rerender(
      <div>
        <button>opener</button>
        <Guide state={{ open: true, at: 0 }} onNext={() => {}} onBack={() => {}} onSkip={() => {}} onPause={() => {}} />
      </div>,
    );
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
    rerender(
      <div>
        <button>opener</button>
        <Guide state={GUIDE_CLOSED} onNext={() => {}} onBack={() => {}} onSkip={() => {}} onPause={() => {}} />
      </div>,
    );
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });

  it('renders nothing while closed', () => {
    render(<Guide state={GUIDE_CLOSED} onNext={() => {}} onBack={() => {}} onSkip={() => {}} onPause={() => {}} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('useGuide: skip, finish and resume', () => {
  it('remembers the step when the tour is left midway and offers to resume there', () => {
    const { result } = renderHook(() => useGuide());
    act(() => result.current.open(0));
    act(() => result.current.next());
    act(() => result.current.next());
    act(() => result.current.pause());
    expect(result.current.state.open).toBe(false);
    expect(readGuide()).toEqual({ done: false, at: 2 });
    expect(result.current.resumeAt()).toBe(2);
  });
  it('marks the tour done for good on Skip, and starts again from the top afterwards', () => {
    const { result } = renderHook(() => useGuide());
    act(() => result.current.open(3));
    act(() => result.current.skip());
    expect(readGuide()).toEqual({ done: true, at: 0 });
    expect(result.current.resumeAt()).toBe(0);
  });
  it('marks it done when the last step is passed', () => {
    const { result } = renderHook(() => useGuide());
    act(() => result.current.open(GUIDE_STEPS.length - 1));
    act(() => result.current.next());
    expect(result.current.state.open).toBe(false);
    expect(readGuide().done).toBe(true);
  });
});

describe('what the browser remembers', () => {
  it('treats a visitor with nothing stored as a first visit, and a returning one as not', () => {
    expect(isFirstVisit()).toBe(true);
    rememberVisit({ storyDone: true });
    expect(isFirstVisit()).toBe(false);
    expect(readVisit()).toEqual({ storyDone: true });
    rememberVisit();
    expect(readVisit()).toEqual({ storyDone: true }); // an empty patch keeps what was there
  });
  it('ignores garbage in storage', () => {
    window.localStorage.setItem(KEYS.visit, '{not json');
    expect(isFirstVisit()).toBe(true);
    window.localStorage.setItem(KEYS.guide, JSON.stringify({ done: 'yes', at: -4 }));
    expect(readGuide()).toEqual({ done: false, at: 0 });
    window.localStorage.setItem(KEYS.hints, JSON.stringify(['map', 7, null, 'stages']));
    expect(readHints()).toEqual(['map', 'stages']);
  });
  it('never throws when storage is blocked: nothing is remembered, everything still reads', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => rememberVisit({ storyDone: true })).not.toThrow();
    expect(() => writeGuide({ done: true, at: 0 })).not.toThrow();
    expect(() => writeHints(['map'])).not.toThrow();
    expect(isFirstVisit()).toBe(true); // so the story plays each time, which is the safe default
    expect(readGuide()).toEqual({ done: false, at: 0 });
    expect(readHints()).toEqual([]);
    vi.restoreAllMocks();
  });
});
