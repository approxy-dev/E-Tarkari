'use client';

import Image from 'next/image';
import type { ReactNode } from 'react';
import type { RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';
import { LanguageSwitcher } from './language-switcher';

/**
 * Auth page frame (T9.01): brand header with the primary lockup on a
 * white card over the cream background, language switcher, and the
 * form card. Shared by login / register / reset / enrollment so the
 * pre-session screens look like one product.
 */
export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-8">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Image
            src="/brand/logo-primary.png"
            alt={t('console.brand.logoAlt')}
            width={168}
            height={48}
            priority
            className="h-12 w-auto rounded-lg bg-white object-contain"
          />
          <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-brand-900">
            {t('console.brand.console')}
          </span>
        </div>
        <LanguageSwitcher />
      </header>
      <main className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-ink-muted">{subtitle}</p> : null}
        <div className="mt-6">{children}</div>
      </main>
    </div>
  );
}

/** The one error banner shape: localised message + support reference. */
export function ErrorBanner({ error }: { error: RenderedApiError | string | null }) {
  const { t } = useI18n();
  if (error === null) return null;
  const message = typeof error === 'string' ? error : error.message;
  const requestId = typeof error === 'string' ? null : error.requestId;
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger-600/40 bg-danger-50 px-4 py-3 text-sm text-danger-700"
    >
      <p>{message}</p>
      {requestId ? (
        <p className="mt-1 text-xs opacity-80">{t('console.shell.reference', { id: requestId })}</p>
      ) : null}
    </div>
  );
}

export const inputClassName =
  'w-full rounded-lg border border-line bg-white px-3 py-2.5 text-ink placeholder:text-ink-muted/70 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:opacity-60';

export const primaryButtonClassName =
  'w-full rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClassName =
  'rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium text-ink transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60';

export function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint && !error ? <p className="text-xs text-ink-muted">{hint}</p> : null}
      {error ? (
        <p role="alert" className="text-xs font-medium text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
