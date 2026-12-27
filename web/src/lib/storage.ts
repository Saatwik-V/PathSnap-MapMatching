/** localStorage that never throws: private mode, blocked cookies and full disks all just mean "not remembered". */

export const KEYS = {
  visit: 'pathsnap.visit.v1',
  guide: 'pathsnap.guide.v1',
  hints: 'pathsnap.hints.v1',
} as const;

export function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* not remembered */
  }
}

/** What the browser remembers about this visitor. A first visit has nothing stored. */
export interface Visit {
  /** the story has been watched to its end or skipped */
  storyDone: boolean;
}

export function readVisit(): Visit | null {
  const v = readJson<Partial<Visit>>(KEYS.visit);
  return v && typeof v === 'object' ? { storyDone: v.storyDone === true } : null;
}
export const isFirstVisit = (): boolean => readVisit() === null;
export function rememberVisit(patch: Partial<Visit> = {}): void {
  writeJson(KEYS.visit, { storyDone: false, ...readVisit(), ...patch });
}

/** Where the coach tour stands: finished (or skipped) for good, or left at a step to resume from. */
export interface GuideProgress {
  done: boolean;
  at: number;
}
export function readGuide(): GuideProgress {
  const v = readJson<Partial<GuideProgress>>(KEYS.guide);
  return { done: v?.done === true, at: typeof v?.at === 'number' && v.at >= 0 ? Math.floor(v.at) : 0 };
}
export function writeGuide(p: GuideProgress): void {
  writeJson(KEYS.guide, p);
}

/** Controls the visitor has already used, so their "try this" dot goes away. */
export function readHints(): string[] {
  const v = readJson<unknown>(KEYS.hints);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
export function writeHints(used: string[]): void {
  writeJson(KEYS.hints, used);
}
