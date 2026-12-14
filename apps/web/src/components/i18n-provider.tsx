'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { translatorFor, type Locale, type Translator } from '../lib/i18n';

/**
 * Client-side i18n (T8.01). The locale comes from the URL segment via the
 * server layout — the provider never guesses from storage, so SSR HTML and
 * the hydrated tree always agree on language.
 *
 * Server components should prefer `translatorFor(locale)` directly (zero
 * client JS); this provider exists for interactive islands (switcher,
 * location indicator, toasts, later cart/checkout).
 */
export interface I18nContextValue {
  locale: Locale;
  t: Translator;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo<I18nContextValue>(() => ({ locale, t: translatorFor(locale) }), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (value === null) {
    throw new Error('useI18n must be used inside <I18nProvider>');
  }
  return value;
}
