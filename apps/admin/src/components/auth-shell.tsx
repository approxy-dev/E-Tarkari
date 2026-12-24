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
    <div className="min-h-screen bg-surface-muted lg:grid lg:grid-cols-[44%_56%]">
      <aside className="relative overflow-hidden bg-brand-900 px-5 py-6 text-white sm:px-8 lg:flex lg:min-h-screen lg:flex-col lg:px-12 lg:py-12">
        {/* Topographic contour lines echo the sheet's map panel. */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.13]"
          preserveAspectRatio="none"
          viewBox="0 0 640 900"
          fill="none"
          stroke="white"
          strokeWidth="1"
        >
          <path d="M-40 140 C140 60 220 220 400 150 S620 60 700 140" />
          <path d="M-40 240 C160 150 260 330 440 240 S640 160 700 250" />
          <path d="M-40 360 C180 260 300 450 480 350 S660 280 700 370" />
          <path d="M-40 500 C200 400 320 590 500 480 S660 420 700 510" />
          <path d="M-40 650 C220 540 340 730 520 620 S660 570 700 660" />
          <path d="M120 -20 C180 200 90 420 190 640 S260 860 220 940" />
          <path d="M330 -20 C390 220 300 450 400 670 S470 860 430 940" />
          <path d="M520 -20 C570 200 500 430 590 650 S640 850 610 940" />
          <ellipse cx="180" cy="300" rx="150" ry="95" />
          <ellipse cx="180" cy="300" rx="95" ry="58" />
          <ellipse cx="470" cy="620" rx="170" ry="105" />
          <ellipse cx="470" cy="620" rx="105" ry="62" />
        </svg>
        <header className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-white/10 p-1 ring-1 ring-inset ring-white/15">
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
            <span className="block truncate text-[19px] font-bold leading-tight tracking-[-0.01em]">
              {t('common.appName')}
            </span>
            <span className="block truncate text-[11px] font-medium uppercase tracking-[0.14em] text-brand-100/80">
              {t('console.brand.platformStoreConsole')}
            </span>
          </span>
        </header>
        <div className="relative mt-8 hidden max-w-[520px] lg:my-auto lg:block">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-100/90">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand-300" />
            {t('console.brand.kathmanduPilot')}
          </p>
          <p className="mt-4 text-[40px] font-bold leading-[1.12] tracking-[-0.02em]">
            {t('console.brand.runMarket')}
          </p>
          <p className="mt-4 max-w-[460px] text-[17px] leading-relaxed text-brand-100/90">
            {t('console.brand.runMarketHelp')}
          </p>
        </div>
        <div className="relative mt-10 hidden border-t border-white/15 pt-5 text-sm leading-7 text-brand-100/90 lg:block">
          <p>{t('console.brand.accessRoles')}</p>
          <p>{t('console.brand.zones')}</p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-8 lg:min-h-screen lg:px-12 lg:py-8">
        <div className="flex items-center justify-end">
          <LanguageSwitcher />
        </div>
        <main className="mx-auto my-auto w-full max-w-[560px] py-6">
          <div className="rounded-xl border border-line bg-white p-6 shadow-card sm:p-9">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent-600">
              {eyebrow ?? t('console.brand.console')}
            </p>
            <h1 className="mt-2.5 text-[30px] font-bold leading-9 tracking-[-0.02em] text-ink">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{subtitle}</p>
            ) : null}
            <div className="mt-7">{children}</div>
          </div>
          {restrictedNote ? (
            <p className="mt-5 flex gap-3 rounded-xl border border-line bg-brand-50/70 px-5 py-4 text-sm leading-relaxed text-ink">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="mt-0.5 h-5 w-5 shrink-0 text-brand-900"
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
  'min-h-11 w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-[15px] text-ink placeholder:text-ink-muted focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 disabled:opacity-60';

export const primaryButtonClassName =
  'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand-900 px-4 py-3 text-[15px] font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClassName =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60';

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
        className="block text-[11px] font-semibold uppercase tracking-[0.09em] text-ink-muted"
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
