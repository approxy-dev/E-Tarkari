'use client';

import { useEffect } from 'react';
import { reportClientError } from '../lib/error-reporting';
import { fontVariables } from '../lib/fonts';
import { DEFAULT_LOCALE, isLocale, translatorFor } from '../lib/i18n';
import './globals.css';

/**
 * Last-resort boundary for failures in the root (locale) layout itself.
 * Must render its own `<html>`/`<body>`; locale is recovered from the URL
 * on the client, defaulting to English when unknown.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const segment =
    typeof window === 'undefined'
      ? undefined
      : window.location.pathname.split('/').filter(Boolean)[0];
  const locale = isLocale(segment) ? segment : DEFAULT_LOCALE;
  const t = translatorFor(locale);

  useEffect(() => {
    console.error(error);
    // DSN-gated (T11.07); a no-op until NEXT_PUBLIC_SENTRY_DSN is set.
    reportClientError(error, 'web-global-error');
  }, [error]);

  return (
    <html lang={locale} className={fontVariables}>
      <body className="bg-surface-muted text-ink">
        <main className="mx-auto max-w-6xl px-4 py-16">
          <h1 className="text-3xl font-bold tracking-tight">{t('web.error.title')}</h1>
          <p className="mt-3 text-neutral-600">{t('web.error.description')}</p>
          <p className="mt-6">
            <button
              type="button"
              onClick={reset}
              className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('common.retry')}
            </button>
          </p>
        </main>
      </body>
    </html>
  );
}
