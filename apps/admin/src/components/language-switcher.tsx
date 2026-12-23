'use client';

import { getApiClient } from '../lib/api';
import { LOCALES, type Locale } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Language switcher (T9.01): buttons, not links — the console has no
 * locale URL segment to link to. Switching persists the local
 * preference and, when signed in, the profile's `preferredLanguage`
 * (best-effort: a failed PATCH never blocks the switch, the profile
 * reconciles on the next explicit change).
 */
export function LanguageSwitcher() {
  const { locale, t, setLocale } = useI18n();
  const { status } = useSession();

  const choose = (target: Locale) => {
    if (target === locale) return;
    setLocale(target);
    if (status === 'authenticated') {
      void getApiClient()
        .operations.updateProfile({ body: { preferredLanguage: target } })
        .catch(() => undefined);
    }
  };

  return (
    <nav
      aria-label={t('console.a11y.languageSwitcher')}
      className="flex items-center gap-0.5 rounded-full border border-line bg-white p-0.5 text-sm"
    >
      {LOCALES.map((target) => {
        const active = target === locale;
        return (
          <button
            key={target}
            type="button"
            lang={target}
            aria-pressed={active}
            aria-label={t(`web.languageNames.${target}`)}
            onClick={() => choose(target)}
            className={`inline-flex min-h-10 items-center rounded-full px-2 py-1 font-bold sm:px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
              active ? 'bg-brand-900 text-white' : 'text-ink-muted hover:bg-brand-50'
            }`}
          >
            <span aria-hidden="true" className="sm:hidden">
              {target === 'en' ? 'EN' : 'ने'}
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              {t(`web.languageNames.${target}`)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
