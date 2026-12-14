'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  isLocale,
  translatorFor,
  type Locale,
  type Translator,
} from '../lib/i18n';

/**
 * Console i18n provider (T9.01).
 *
 * No locale URL segment (see lib/i18n): the active locale is state,
 * seeded after mount from the stored preference, then overridden by
 * the signed-in profile's `preferredLanguage` when the session
 * bootstrap lands (the session provider calls {@link I18nContextValue.setLocale}
 * with `persist: false` — the profile is the record, local storage is
 * only the pre-login hint). The switcher calls it with persistence and
 * additionally PATCHes the profile when signed in.
 *
 * SSR renders the default language; applying the stored preference in
 * the first effect keeps the flash to one paint for returning users.
 */
export interface I18nContextValue {
  locale: Locale;
  t: Translator;
  setLocale: (locale: Locale, options?: { persist?: boolean }) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isLocale(stored)) setLocaleState(stored);
    } catch {
      // Storage unavailable (private mode): default language stands.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale, options?: { persist?: boolean }) => {
    setLocaleState(next);
    if (options?.persist !== false) {
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // Best-effort preference; the switch itself already happened.
      }
    }
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({ locale, t: translatorFor(locale), setLocale }),
    [locale, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (value === null) throw new Error('useI18n must be used inside <I18nProvider>');
  return value;
}
