'use client';

import { useRouter } from 'next/navigation';
import type { RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';

/**
 * Shared empty/error presentation for discovery sections (T8.03).
 * Errors arrive already rendered by `renderApiError` (the one funnel);
 * the retry either re-runs the client fetch (`onRetry`) or refreshes the
 * server component (`router.refresh`) for SSR sections.
 */
export function SectionError({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: RenderedApiError;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-muted">{error.message}</p>
      {error.requestId !== null ? (
        <p className="mt-1 text-xs text-ink-muted">
          {t('web.error.reference', { requestId: error.requestId })}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => (onRetry ? onRetry() : router.refresh())}
        className="mt-4 rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('common.retry')}
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface p-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{description}</p>
      {children}
    </div>
  );
}

export const secondaryButtonClass =
  'inline-flex min-h-10 items-center justify-center rounded-lg border border-line bg-surface px-4 py-2 font-medium text-ink hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

export const primaryButtonClass =
  'inline-flex min-h-10 items-center justify-center rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60';
