import { useCallback, useEffect, useState } from 'react';
import { initialTheme, storeTheme, systemTheme, readStoredTheme, type Theme } from '../lib/theme';

/**
 * Light or dark ("night chart"). The first value is the saved choice, else the system setting. Until the visitor chooses, the page follows
 * the system setting live. The choice is saved in localStorage inside try/catch, so a blocked store only means it is not remembered.
 * public/theme-init.js sets the same attribute before the first paint so there is no flash.
 */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', theme === 'dark' ? '#141126' : '#f4f5f8');
  }, [theme]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => {
      if (readStoredTheme() === null) setTheme(systemTheme());
    };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const toggle = useCallback(() => {
    setTheme((t) => {
      const next: Theme = t === 'dark' ? 'light' : 'dark';
      storeTheme(next);
      return next;
    });
  }, []);
  return [theme, toggle];
}
