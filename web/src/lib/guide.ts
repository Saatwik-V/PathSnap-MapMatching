/** The spotlight tour of the real controls. Targets are `data-guide` attributes in the page, so the tour cannot drift from the UI. */

export type GuideTarget = 'trips' | 'stages' | 'layers' | 'playback' | 'compare-mode' | 'map' | 'score' | 'nav';

export interface GuideStep {
  id: GuideTarget;
  title: string;
  /** at most 20 words */
  body: string;
  /** on a phone, the sheet tab to open so the target is on screen */
  sheet?: 'stages' | 'trips' | 'layers';
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  { id: 'trips', title: 'Eleven real drives', body: 'Each card is one trip: length, points, accuracy. Tap one and the map flies there.', sheet: 'trips' },
  { id: 'stages', title: 'The pipeline, stage by stage', body: 'Tap a stage. The drive re-runs and the score follows it.', sheet: 'stages' },
  { id: 'layers', title: 'Layers', body: 'Raw GPS, the true road, PathSnap\u2019s route, and the wrong-side roads. Switch any on or off.', sheet: 'layers' },
  { id: 'playback', title: 'Drive it yourself', body: 'Play, pause or scrub. Space toggles; the arrow keys step one fix.' },
  { id: 'compare-mode', title: 'Replay or before and after', body: 'Before and after splits the map: raw GPS on one side, the matched route on the other.' },
  { id: 'map', title: 'Inspect a moment', body: 'Click any dot. The drive freezes and shows the roads it was choosing between.' },
  { id: 'score', title: 'The scoreboard', body: 'It counts while the car drives, including every wrong-side road it passes.' },
  { id: 'nav', title: 'Check it is real', body: 'Compare has every number. System shows the live API answering right now.' },
] as const;

export interface GuideState {
  open: boolean;
  at: number;
}

export type GuideAction = { type: 'open'; at?: number } | { type: 'next' } | { type: 'back' } | { type: 'close' } | { type: 'goto'; at: number };

export const GUIDE_CLOSED: GuideState = { open: false, at: 0 };
const LAST = GUIDE_STEPS.length - 1;

export function guideReducer(s: GuideState, a: GuideAction): GuideState {
  switch (a.type) {
    case 'open':
      return { open: true, at: Math.max(0, Math.min(LAST, a.at ?? 0)) };
    case 'goto':
      return s.open ? { ...s, at: Math.max(0, Math.min(LAST, a.at)) } : s;
    case 'next':
      if (!s.open) return s;
      return s.at >= LAST ? { ...s, open: false } : { ...s, at: s.at + 1 };
    case 'back':
      return s.open ? { ...s, at: Math.max(0, s.at - 1) } : s;
    case 'close':
      return { ...s, open: false };
  }
}

/** Where a card goes relative to the highlighted box, chosen so it stays on screen. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export function placeCard(target: Box, card: { width: number; height: number }, view: { width: number; height: number }, gap = 14): { left: number; top: number } {
  const clampX = (x: number) => Math.max(10, Math.min(view.width - card.width - 10, x));
  const clampY = (y: number) => Math.max(10, Math.min(view.height - card.height - 10, y));
  const roomBelow = view.height - (target.top + target.height) - gap;
  const roomAbove = target.top - gap;
  const roomRight = view.width - (target.left + target.width) - gap;
  const roomLeft = target.left - gap;
  // A tall target (a whole column) is better explained from beside it.
  if (target.height > view.height * 0.4 && roomRight >= card.width) return { left: target.left + target.width + gap, top: clampY(target.top) };
  if (target.height > view.height * 0.4 && roomLeft >= card.width) return { left: target.left - gap - card.width, top: clampY(target.top) };
  if (roomBelow >= card.height) return { left: clampX(target.left + target.width / 2 - card.width / 2), top: target.top + target.height + gap };
  if (roomAbove >= card.height) return { left: clampX(target.left + target.width / 2 - card.width / 2), top: target.top - gap - card.height };
  if (roomRight >= card.width) return { left: target.left + target.width + gap, top: clampY(target.top + target.height / 2 - card.height / 2) };
  if (roomLeft >= card.width) return { left: target.left - gap - card.width, top: clampY(target.top + target.height / 2 - card.height / 2) };
  // Nothing fits beside it: sit in the larger of the free bands over the box.
  return { left: clampX(view.width / 2 - card.width / 2), top: roomBelow >= roomAbove ? clampY(view.height - card.height - 10) : 10 };
}
