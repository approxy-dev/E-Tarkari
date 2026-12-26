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
        <div className="h-9 w-56 max-w-full rounded-lg bg-brand-100" />
        <div className="mt-3 h-4 w-80 max-w-full rounded-full bg-brand-50" />
        <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="h-28 rounded-xl border border-line/70 bg-white p-4 shadow-card"
            >
              <div className="h-3 w-2/3 rounded-full bg-brand-100" />
              <div className="mt-4 h-8 w-1/2 rounded-lg bg-brand-50" />
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-4 rounded-xl border border-line/70 bg-white p-5 shadow-card">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex items-center gap-4">
              <div className="h-10 w-10 shrink-0 rounded-full bg-brand-50" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-1/3 rounded-full bg-brand-100" />
                <div className="h-3 w-1/2 rounded-full bg-brand-50" />
              </div>
              <div className="h-9 w-20 shrink-0 rounded-full bg-brand-50" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
