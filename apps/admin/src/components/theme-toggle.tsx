'use client';
import { useEffect, useState } from 'react';
import { applyTheme, parseThemePreference, THEME_STORAGE_KEY, type ResolvedTheme } from '../lib/theme';
import { useI18n } from './i18n-provider';
/** Light/dark toggle: system by default, explicit choice persisted. */
export function ThemeToggle() {
  const { t } = useI18n();
  const [resolved, setResolved] = useState<ResolvedTheme>('light');
  useEffect(() => {
    const pref = parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
    setResolved(applyTheme(pref));
    if (pref !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setResolved(applyTheme('system'));
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const toggle = () => {
    const next: ResolvedTheme = resolved === 'dark' ? 'light' : 'dark';
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    setResolved(applyTheme(next));
  };
  const dark = resolved === 'dark';
  return (
    <button type="button" onClick={toggle} aria-pressed={dark}
      aria-label={t(dark ? 'console.theme.toLight' : 'console.theme.toDark')}
      title={t(dark ? 'console.theme.toLight' : 'console.theme.toDark')}
      className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-line bg-white text-ink shadow-card transition hover:bg-brand-50">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {dark ? <path d="M12 17a5 5 0 100-10 5 5 0 000 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              : <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />}
      </svg>
    </button>
  );
}
