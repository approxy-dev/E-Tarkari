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
    <div role="status" aria-label={message} className="space-y-3">
      <span className="sr-only">{message}</span>
      <div aria-hidden="true" className="h-24 animate-pulse rounded-[18px] bg-brand-50" />
      <div aria-hidden="true" className="h-24 animate-pulse rounded-[18px] bg-brand-50" />
      <div aria-hidden="true" className="h-24 w-2/3 animate-pulse rounded-[18px] bg-brand-50" />
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[18px] border border-dashed border-line bg-surface p-8 text-center text-sm text-ink-muted">
      {children}
    </p>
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
      className="space-y-2 rounded-[18px] border border-danger-600/40 bg-danger-50 px-5 py-4 text-sm text-danger-700"
    >
      <p className="font-semibold">{t(`console.states.error.${error.kind}.title`)}</p>
      <p>{error.message}</p>
      <p className="text-ink-muted">{hint}</p>
      {error.requestId ? (
        <p className="text-xs opacity-80">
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
