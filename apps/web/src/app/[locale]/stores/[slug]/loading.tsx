'use client';

import { useI18n } from '../../../../components/i18n-provider';

/**
 * Store-page loading skeleton: the store header block plus the
 * catalog grid footprint, so the page does not jump when the store
 * resolves. Decorative bars; the localised loading line is what
 * assistive tech hears. Client component only for the locale.
 */
export default function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="mx-auto max-w-6xl px-4 py-8">
      <p role="status" className="sr-only">
        {t('common.loading')}
      </p>
      <div aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
        <div className="flex items-center gap-4 rounded-xl border border-line bg-surface p-4">
          <div className="h-16 w-16 shrink-0 rounded-lg bg-neutral-200" />
          <div className="flex-1 space-y-2">
            <div className="h-6 w-1/3 rounded bg-neutral-200" />
            <div className="h-3 w-1/2 rounded bg-neutral-200" />
            <div className="h-3 w-2/5 rounded bg-neutral-200" />
          </div>
        </div>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="rounded-xl border border-line bg-surface p-4">
              <div className="aspect-[4/3] rounded-lg bg-neutral-200" />
              <div className="mt-3 space-y-2">
                <div className="h-4 w-2/3 rounded bg-neutral-200" />
                <div className="h-3 w-1/3 rounded bg-neutral-200" />
                <div className="h-10 w-full rounded bg-neutral-200" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
