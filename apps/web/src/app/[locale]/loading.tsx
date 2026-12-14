'use client';

import { useI18n } from '../../components/i18n-provider';

/**
 * Route-level loading skeleton: shown while a locale page's server
 * data resolves, inside the layout shell (header/footer stay put).
 * The bars are decorative (`aria-hidden`); assistive tech gets the
 * localised loading line instead. Client component only for the
 * locale — the i18n provider in the layout already knows it.
 */
export default function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="mx-auto max-w-6xl px-4 py-10">
      <p role="status" className="sr-only">
        {t('common.loading')}
      </p>
      <div aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
        <div className="h-9 w-2/3 max-w-md rounded-lg bg-neutral-200" />
        <div className="mt-3 h-4 w-1/2 max-w-sm rounded bg-neutral-200" />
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
