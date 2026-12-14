'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { reportClientError } from '../../lib/error-reporting';
import { DEFAULT_LOCALE, isLocale, translatorFor } from '../../lib/i18n';

/**
 * Route error boundary (T8.01): the page-level counterpart to the toast
 * seam. Copy comes from the dictionary in the URL's locale; the error
 * `digest` (Next's server-error reference) is shown as the support
 * reference when present. Raw error messages are never rendered — API
 * failures surface through `renderApiError`/toasts with `errors.*` text,
 * and unexpected exceptions get this generic, localised screen.
 */
export default function LocaleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname() ?? '';
  const segment = pathname.split('/').filter(Boolean)[0];
  const locale = isLocale(segment) ? segment : DEFAULT_LOCALE;
  const t = translatorFor(locale);

  useEffect(() => {
    console.error(error);
    reportClientError(error, 'web-locale-error');
  }, [error]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <h1 className="text-3xl font-bold tracking-tight">{t('web.error.title')}</h1>
      <p className="mt-3 text-neutral-600">{t('web.error.description')}</p>
      {error.digest ? (
        <p className="mt-2 text-sm text-ink-muted">
          {t('web.error.reference', { requestId: error.digest })}
        </p>
      ) : null}
      <p className="mt-6">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('common.retry')}
        </button>
      </p>
    </div>
  );
}
