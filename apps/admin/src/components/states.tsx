'use client';

import type { ReactNode } from 'react';
import type { RenderedApiError } from '../lib/errors';
import { secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * The console's shared loading / empty / error states (T9.09).
 *
 * Every section previously hand-rolled these three shapes, and they
 * had drifted: most load errors were a banner with no way to retry,
 * several sections showed "Loading…" forever next to the error, and
 * 401/403/404/409/422/429/5xx/network all rendered as the same
 * undifferentiated line. These components are the one shape:
 *   - {@link LoadingState}: a `role="status"` line, so assistive tech
 *     hears the wait without a spinner-only signal;
 *   - {@link EmptyState}: the bordered card every list already used;
 *   - {@link ErrorState}: kind-specific title + the localised API
 *     message + what to do next, the support reference, and a retry
 *     button exactly when retrying can plausibly succeed
 *     (`error.retryable`) and the section supplied `onRetry`.
 *
 * Sections keep their own copy for loading/empty (it names the thing
 * being loaded); only the shape and the error semantics are shared.
 * Action/form errors keep the compact `ErrorBanner` — this panel is
 * for a load that left the section with nothing (or stale data) to
 * show.
 */

export function LoadingState({ message }: { message: string }) {
  return (
    <div role="status" aria-label={message} className="space-y-4">
      <span className="sr-only">{message}</span>
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="h-28 animate-pulse rounded-xl border border-line/70 bg-white p-4 shadow-card motion-reduce:animate-none"
          >
            <div className="h-3 w-2/3 rounded-full bg-brand-100" />
            <div className="mt-4 h-8 w-1/2 rounded-lg bg-brand-50" />
          </div>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="h-40 animate-pulse rounded-xl border border-line/70 bg-white shadow-card motion-reduce:animate-none"
      />
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface px-5 py-10 text-center shadow-card">
      <span
        aria-hidden="true"
        className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-6 w-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8" />
        </svg>
      </span>
      <p className="mx-auto mt-3 max-w-md break-words text-sm font-medium text-ink-muted">
        {children}
      </p>
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: RenderedApiError | null;
  /** Re-runs the failed load; the button shows only when retryable. */
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  if (error === null) return null;
  const hint =
    error.kind === 'rateLimited' && error.retryAfterSeconds !== null
      ? t('console.states.error.rateLimitedWait.hint', { seconds: error.retryAfterSeconds })
      : t(`console.states.error.${error.kind}.hint`);
  return (
    <div
      role="alert"
      className="space-y-2 break-words rounded-xl border border-danger-600/30 bg-white px-5 py-4 text-sm shadow-card"
    >
      <p className="font-display text-base font-bold text-danger-700">
        {t(`console.states.error.${error.kind}.title`)}
      </p>
      <p className="text-ink">{error.message}</p>
      <p>
        <span className="console-chip bg-danger-50 text-danger-700">{hint}</span>
      </p>
      {error.requestId ? (
        <p className="text-xs text-ink-muted">
          {t('console.shell.reference', { id: error.requestId })}
        </p>
      ) : null}
      {onRetry !== undefined && error.retryable ? (
        <button type="button" onClick={onRetry} className={secondaryButtonClassName}>
          {t('common.retry')}
        </button>
      ) : null}
    </div>
  );
}
