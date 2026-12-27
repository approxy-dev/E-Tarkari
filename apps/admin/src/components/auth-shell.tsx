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
import { ThemeToggle } from './theme-toggle';

/**
 * Auth page frame (Stitch login sheet, Boss 2026-12-26): cream page,
 * one centered white card with a dark-green top strip, Boss's exact
 * logo mark with no tile on the light card, language pill top-right.
 * Shared by login / register / reset / enrollment so the pre-session
 * screens look like one product, with no marketing paragraphs.
 * The footer links the web store's legal pages (T11.08) when
 * NEXT_PUBLIC_WEB_URL is configured; unconfigured renders none.
 */
export function AuthShell({
  title,
  subtitle,
  eyebrow,
  restrictedNote,
  children,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  restrictedNote?: boolean;
  children: ReactNode;
}) {
  const { locale, t } = useI18n();
  const legalLinks = LEGAL_DOCUMENTS.map((document) => ({
    document,
    url: legalUrl(document, locale),
  })).filter((link): link is { document: typeof link.document; url: string } => link.url !== null);
  return (
    <div className="flex min-h-screen flex-col bg-surface-muted">
      <div className="flex items-center justify-end gap-2 px-4 pt-4 sm:px-6">
        <ThemeToggle />
        <LanguageSwitcher />
      </div>
      <main className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center px-4 py-6 sm:px-6">
        <div className="overflow-hidden rounded-[24px] border border-line/70 bg-white shadow-raised">
          <div aria-hidden="true" className="h-2 bg-brand-gradient" />
          <div className="p-6 sm:p-9">
            <div className="text-center">
              <Image
                src="/brand/logo-mark.svg"
                alt={t('console.brand.logoAlt')}
                width={256}
                height={256}
                priority
                className="theme-logo mx-auto h-[72px] w-[72px] object-contain"
              />
              <p className="mt-4">
                <span className="console-chip">{eyebrow ?? t('console.brand.console')}</span>
              </p>
              <h1 className="mt-3 font-display text-[28px] font-bold leading-9 text-ink">
                {title}
              </h1>
              {subtitle ? (
                <p className="mx-auto mt-1.5 max-w-[400px] text-[15px] leading-relaxed text-ink-muted">
                  {subtitle}
                </p>
              ) : null}
            </div>
            <div className="mt-7">{children}</div>
          </div>
        </div>
        {restrictedNote ? (
          <p className="mt-5 flex items-start justify-center gap-2 px-2 text-center text-[13px] leading-relaxed text-ink-muted">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="mt-0.5 h-4 w-4 shrink-0 text-brand-700"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4" />
            </svg>
            <span>{t('console.auth.restrictedNote')}</span>
          </p>
        ) : null}
        {legalLinks.length > 0 ? (
          <footer className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm">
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
      className="break-words rounded-lg border border-danger-600/40 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700"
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
  'min-h-12 w-full min-w-0 rounded-lg border border-line bg-white px-4 py-3 text-[15px] text-ink placeholder:text-ink-muted focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 disabled:opacity-60';

export const primaryButtonClassName =
  'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-3 text-[15px] font-bold text-white shadow-card transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClassName =
  'inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-ink transition hover:border-brand-600/40 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60';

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
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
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
