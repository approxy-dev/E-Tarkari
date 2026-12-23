'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';

/**
 * Shared frame for account sub-pages (T8.07): back link to the
 * hub, page title and one-line description, then the section.
 * Guarding is the route's `RequireAuth`; this is presentation.
 */
export function AccountShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const { locale, t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <Link
        href={localePath(locale, '/account')}
        className="inline-flex min-h-11 items-center text-sm font-bold text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.account.backToAccount')}
      </Link>
      <h1 className="mt-4 text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {title}
      </h1>
      <p className="mt-2 text-ink-muted">{description}</p>
      <div className="mt-8">{children}</div>
    </div>
  );
}

export const accountInputClass =
  'min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-ink-muted';
export const accountLabelClass = 'block text-sm font-bold text-ink';
export const accountErrorClass = 'mt-1 text-sm text-danger-700';
export const accountCardClass = 'rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6';
