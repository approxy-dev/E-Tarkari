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
      className="flex items-center gap-0.5 rounded-[10px] bg-[#eceee8] p-1 text-sm"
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
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
              active ? 'bg-white text-ink shadow-card' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {target === 'en' ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" />
              </svg>
            ) : null}
            <span aria-hidden="true">{target === 'en' ? 'EN' : 'नेपाली'}</span>
          </button>
        );
      })}
    </nav>
  );
}
