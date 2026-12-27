export type Theme = 'light' | 'dark';
export const THEME_KEY = 'pathsnap-theme';

/** The saved choice if there is one, else the system setting. Storage can throw (private mode, blocked cookies), so it is always inside try/catch. */
export function readStoredTheme(): Theme | null {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function storeTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* the choice just does not persist */
  }
}

export function systemTheme(): Theme {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function initialTheme(): Theme {
  return readStoredTheme() ?? systemTheme();
}
