'use client';

import { useI18n } from '../../components/i18n-provider';

/**
 * Console section loading skeleton: shown while a section route
 * resolves, inside the console shell (nav stays put). Decorative
 * bars; the localised loading line is what assistive tech hears.
 * Client component only for the locale preference.
 */
export default function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        {t('common.loading')}
      </p>
      <div aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
        <div className="h-8 w-56 rounded-lg bg-neutral-200" />
        <div className="mt-3 h-4 w-80 max-w-full rounded bg-neutral-200" />
        <div className="mt-6 space-y-3 rounded-2xl border border-line bg-surface p-4">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-4">
              <div className="h-10 w-10 shrink-0 rounded-lg bg-neutral-200" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/3 rounded bg-neutral-200" />
                <div className="h-3 w-1/2 rounded bg-neutral-200" />
              </div>
              <div className="h-8 w-20 shrink-0 rounded-lg bg-neutral-200" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
