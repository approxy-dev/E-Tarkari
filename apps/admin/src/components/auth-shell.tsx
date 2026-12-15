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
 * Auth page frame (T9.01): brand header with the primary lockup on a
 * white card over the cream background, language switcher, and the
 * form card. Shared by login / register / reset / enrollment so the
 * pre-session screens look like one product. The footer links the
 * web store's legal pages (T11.08) when NEXT_PUBLIC_WEB_URL is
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
    <div className="min-h-screen bg-gradient-to-b from-brand-900 via-brand-600 to-brand-50 px-4 py-8">
      <div className="mx-auto flex w-full max-w-md flex-col">
        <header className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image
              src="/brand/logo-primary.png"
              alt={t('console.brand.logoAlt')}
              width={168}
              height={48}
              priority
              className="h-12 w-auto rounded-xl bg-white object-contain p-1"
            />
            <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-brand-900">
              {t('console.brand.console')}
            </span>
          </div>
          <LanguageSwitcher />
        </header>
        <main className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
          <h1 className="text-[26px] font-extrabold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-ink-muted">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </main>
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
      <label htmlFor={id} className="block text-sm font-medium text-ink">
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
