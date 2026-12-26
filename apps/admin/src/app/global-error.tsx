'use client';

import { useEffect } from 'react';
import { reportClientError } from '../lib/error-reporting';
import { fontVariables } from '../lib/fonts';
import { translatorFor } from '../lib/i18n';
import './globals.css';

/**
 * Last-resort boundary (T9.09): replaces the root layout itself when
 * it crashes, so no providers exist here — copy is rendered in both
 * console languages from the dictionaries directly, and recovery is
 * a plain reload link. Still branded, still never a white screen.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const en = translatorFor('en');
  const ne = translatorFor('ne');

  useEffect(() => {
    // DSN-gated (T11.07); a no-op until NEXT_PUBLIC_SENTRY_DSN is set.
    reportClientError(error, 'admin-global-error');
  }, [error]);
  return (
    <html lang="en" className={fontVariables}>
      <body className="bg-surface-muted text-ink">
        <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center px-4 py-8">
          <section
            role="alert"
            className="mx-auto w-full max-w-xl rounded-[24px] border border-line/70 bg-surface p-6 shadow-raised sm:p-8"
          >
            {/* Plain img: next/image needs the app shell this boundary replaces. */}
            <img
              src="/brand/logo-primary.svg"
              alt={en('console.brand.logoAlt')}
              width={168}
              height={48}
              className="h-12 w-auto object-contain"
            />
            <h1 className="mt-4 font-display text-2xl font-bold">{en('console.boundary.title')}</h1>
            <p className="mt-2 max-w-prose text-sm text-ink-muted">{en('console.boundary.help')}</p>
            <h2 className="mt-5 font-display text-lg font-bold">{ne('console.boundary.title')}</h2>
            <p className="mt-2 max-w-prose text-sm text-ink-muted">{ne('console.boundary.help')}</p>
            {error.digest ? (
              <p className="mt-2 text-xs text-ink-muted">
                {en('console.shell.reference', { id: error.digest })}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={reset}
                className="inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
              >
                {en('common.retry')}
                {' · '}
                {ne('common.retry')}
              </button>
              <a
                href="/dashboard"
                className="inline-flex min-h-11 items-center rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-brand-50"
              >
                {en('console.shell.backToDashboard')}
                {' · '}
                {ne('console.shell.backToDashboard')}
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
