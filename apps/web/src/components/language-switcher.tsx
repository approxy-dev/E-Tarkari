'use client';

import { LANGUAGE_STORAGE_KEY } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LOCALES, LOCALE_COOKIE, switchLocalePath, type Locale } from '../lib/i18n';
import { useI18n } from './i18n-provider';

/**
 * Language switcher (T8.01): plain links to the same route in the other
 * locale, so navigation works before/without JS. Route preservation is in
 * the SSR href; the query string is appended after mount from
 * `window.location` — deliberately not `useSearchParams()`, which bails
 * the whole route out of SSR to client rendering (observed: dynamic 404
 * pages arrived with an empty body). The click additionally records the
 * preference (cookie for middleware redirects, localStorage mirroring the
 * shared key other clients use); the URL remains the source of truth.
 */
export function LanguageSwitcher() {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const [search, setSearch] = useState('');

  useEffect(() => {
    setSearch(window.location.search);
  }, [pathname]);

  const remember = (target: Locale) => {
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, target);
    } catch {
      // Preference persistence is best-effort; navigation still happens.
    }
    document.cookie = `${LOCALE_COOKIE}=${target}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  };

  return (
    <nav aria-label={t('web.a11y.languageSwitcher')} className="flex items-center gap-1 text-sm">
      {LOCALES.map((target) => {
        const active = target === locale;
        return (
          <Link
            key={target}
            href={switchLocalePath(pathname, search, target)}
            hrefLang={target}
            lang={target}
            aria-current={active ? 'true' : undefined}
            aria-label={t(`web.languageNames.${target}`)}
            onClick={() => remember(target)}
            className={`inline-flex min-h-11 items-center rounded-md px-1.5 py-1 font-medium sm:px-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
              active
                ? 'bg-brand-50 text-brand-800'
                : 'text-ink-muted hover:bg-brand-50 hover:text-brand-800'
            }`}
          >
            <span aria-hidden="true" className="sm:hidden">
              {target === 'en' ? 'EN' : 'ने'}
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              {t(`web.languageNames.${target}`)}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
