/** localStorage that never throws: private mode, blocked cookies and full disks all just mean "not remembered". */

export const KEYS = {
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

/** Controls the visitor has already used, so their "try this" dot goes away. */
export function readHints(): string[] {
  const v = readJson<unknown>(KEYS.hints);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
export function writeHints(used: string[]): void {
  writeJson(KEYS.hints, used);
}
