'use client';

import Image from 'next/image';
import Link from 'next/link';
import { secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * Branded recovery panels for the console's error boundaries and
 * not-found routes (T9.09). A render crash or an unknown URL answers
 * with the brand, bilingual copy in the active locale, and a way
 * back — never a white screen or the framework default. The raw
 * error is never rendered (it can carry internals); Next's opaque
 * `digest` is shown as the support reference when present.
 */

export function ConsoleErrorPanel({ onRetry, digest }: { onRetry: () => void; digest?: string }) {
  const { t } = useI18n();
  return (
    <section
      role="alert"
      className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-card"
    >
      <Image
        src="/brand/logo-primary.png"
        alt={t('console.brand.logoAlt')}
        width={168}
        height={48}
        className="h-12 w-auto rounded-lg bg-white object-contain"
      />
      <h1 className="console-page-title mt-4">{t('console.boundary.title')}</h1>
      <p className="mt-2 max-w-prose text-sm text-ink-muted">{t('console.boundary.help')}</p>
      {digest ? (
        <p className="mt-2 text-xs text-ink-muted">
          {t('console.shell.reference', { id: digest })}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
        >
          {t('common.retry')}
        </button>
        <Link href="/dashboard" className={`${secondaryButtonClassName} px-4 py-2.5`}>
          {t('console.shell.backToDashboard')}
        </Link>
      </div>
    </section>
  );
}

export function ConsoleNotFoundPanel() {
  const { t } = useI18n();
  return (
    <section className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-card">
      <Image
        src="/brand/logo-primary.png"
        alt={t('console.brand.logoAlt')}
        width={168}
        height={48}
        className="h-12 w-auto rounded-lg bg-white object-contain"
      />
      <h1 className="console-page-title mt-4">{t('console.boundary.notFoundTitle')}</h1>
      <p className="mt-2 max-w-prose text-sm text-ink-muted">
        {t('console.boundary.notFoundHelp')}
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
        <Link href="/login" className={`${secondaryButtonClassName} px-4 py-2.5`}>
          {t('console.boundary.goToLogin')}
        </Link>
      </div>
    </section>
  );
}
