'use client';

import Image from 'next/image';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import type { RenderedApiError } from '../lib/errors';
import { LEGAL_DOCUMENTS, legalUrl } from '../lib/legal-links';
import { useI18n } from './i18n-provider';
import { LanguageSwitcher } from './language-switcher';

/**
 * Auth page frame (T9.01, Boss sheet 2026-12-23): split screen —
 * dark-green brand panel (logo, scope, who the console is for, the
 * three console roles) beside the form card on cream, language
 * switcher top-right of the form side. Shared by login / register /
 * reset / enrollment so the pre-session screens look like one
 * product. On small screens the brand panel compacts to a header
 * band above the form; nothing overflows at 320px. The footer links
 * the web store's legal pages (T11.08) when NEXT_PUBLIC_WEB_URL is
 * configured; unconfigured renders no footer links.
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
  const { locale, t } = useI18n();
  const legalLinks = LEGAL_DOCUMENTS.map((document) => ({
    document,
    url: legalUrl(document, locale),
  })).filter((link): link is { document: typeof link.document; url: string } => link.url !== null);
  return (
    <div className="min-h-screen bg-surface-muted lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative overflow-hidden bg-brand-900 px-5 py-6 text-white sm:px-8 lg:flex lg:min-h-screen lg:flex-col lg:px-10 lg:py-10">
        {/* Contour rings echo the sheet's map lines; decoration only. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -left-24 h-[28rem] w-[28rem] rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-8 h-72 w-72 rounded-full border border-white/10"
        />
        <header className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white p-1">
            <Image
              src="/brand/logo-mark.png"
              alt={t('console.brand.logoAlt')}
              width={256}
              height={256}
              priority
              className="h-full w-full object-contain"
            />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-lg font-extrabold leading-tight">
              {t('common.appName')}
            </span>
            <span className="block truncate text-xs font-semibold uppercase tracking-widest text-brand-200">
              {t('console.brand.console')}
            </span>
          </span>
        </header>
        <div className="relative mt-8 hidden max-w-md lg:mt-auto lg:block">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-brand-200">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand-300" />
            {t('console.shell.platformScope')}
          </p>
          <p className="mt-3 text-3xl font-extrabold leading-tight tracking-tight">
            {t('console.auth.loginSubtitle')}
          </p>
          <p className="mt-3 text-sm leading-relaxed text-brand-100">
            {t('console.dashboard.subtitleAdmin')}
            {' · '}
            {t('console.dashboard.subtitleStore')}
          </p>
          <ul className="mt-6 flex flex-wrap gap-2">
            {(['admin', 'store_owner', 'store_staff'] as const).map((role) => (
              <li
                key={role}
                className="rounded-full border border-white/25 px-3 py-1.5 text-xs font-bold text-brand-50"
              >
                {t(`console.roles.${role}`)}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-8 hidden text-xs leading-relaxed text-brand-200 lg:block">
          {t('console.admin.common.auditNote')}
        </p>
      </aside>
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-8 lg:min-h-screen lg:px-12 lg:py-8">
        <div className="flex items-center justify-end">
          <LanguageSwitcher />
        </div>
        <main className="mx-auto my-auto w-full max-w-md py-6">
          <div className="console-card p-6 sm:p-8">
            <p className="console-eyebrow">{t('console.brand.console')}</p>
            <h1 className="console-page-title mt-1">{title}</h1>
            {subtitle ? <p className="mt-1 text-sm text-ink-muted">{subtitle}</p> : null}
            <div className="mt-6">{children}</div>
          </div>
          {legalLinks.length > 0 ? (
            <footer className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
              {legalLinks.map((link) => (
                <a
                  key={link.document}
                  href={link.url}
                  className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {t(`web.legal.${link.document}.title`)}
                </a>
              ))}
            </footer>
          ) : null}
        </main>
      </div>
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

// Placeholder at full-strength muted (the /70 tint fell under AA on
// white) and a solid brand-600 focus ring; no outline-none, so the
// global :focus-visible floor in globals.css also stands.
export const inputClassName =
  'min-h-11 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-ink placeholder:text-ink-muted focus:border-brand-600 focus:ring-2 focus:ring-brand-600/50 disabled:opacity-60';

export const primaryButtonClassName =
  'inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white shadow-card transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClassName =
  'inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink transition hover:border-brand-600/50 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60';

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
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  // Wire the hint/error to the control (T9.09 a11y sweep): without
  // aria-describedby a screen reader hears the label but not why the
  // field was refused. Only a single element child can take the
  // attributes; composite children (image picker) wire their own.
  const describedBy = error ? errorId : hint ? hintId : undefined;
  const control =
    describedBy !== undefined && isValidElement(children)
      ? cloneElement(children as ReactElement<Record<string, unknown>>, {
          'aria-describedby': describedBy,
          ...(error ? { 'aria-invalid': true } : {}),
        })
      : children;
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-xs font-bold uppercase tracking-wide text-ink-muted"
      >
        {label}
      </label>
      {control}
      {hint && !error ? (
        <p id={hintId} className="text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Focus discipline for the inline `alertdialog` confirms (T9.09):
 * focus moves to Cancel on open (the safe default), and returns to
 * the element that opened the dialog when it closes, instead of
 * dropping to the top of the page.
 */
export function useDialogFocus(cancelRef: RefObject<HTMLButtonElement | null>): void {
  const openerRef = useRef<Element | null>(null);
  useEffect(() => {
    openerRef.current = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && document.contains(opener)) opener.focus();
    };
  }, [cancelRef]);
}
