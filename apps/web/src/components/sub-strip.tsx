'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { LanguageSwitcher } from './language-switcher';
import { LocationIndicator } from './location-indicator';

/**
 * Header sub-strip, per sheet: the home sheet carries a dark-green
 * strip (delivering-to left, same-day note centre/right); the
 * product/cart sheets carry the light strip with English | नेपाली
 * and Help at the right. No free-delivery threshold is printed —
 * that figure is per-store config, shown on the store/cart where
 * it is real, never invented here.
 */
export function SubStrip() {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const home = pathname === `/${locale}` || pathname === `/${locale}/`;

  if (home) {
    return (
      <div className="bg-[#0a4a24] text-white">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-4 px-4 text-sm sm:px-5">
          <LocationIndicator dark />
          <p className="hidden min-w-0 truncate text-white/90 lg:block">
            {t('web.header.utility')}
          </p>
          <p className="hidden shrink-0 text-white/90 md:block">{t('web.home.trustSameDay')}</p>
        </div>
      </div>
    );
  }

  const subLinkClass =
    'hidden min-h-11 items-center px-2 font-medium text-ink hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:inline-flex';
  return (
    <div className="border-b border-line bg-[#fbfaf6]">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-2 px-4 text-sm sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <LocationIndicator />
          <p className="hidden min-w-0 truncate text-ink-muted xl:block">
            {t('web.header.utility')}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <LanguageSwitcher />
          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-line sm:block" />
          <Link href={localePath(locale, '/help')} className={subLinkClass}>
            {t('web.nav.help')}
          </Link>
          <Link href={localePath(locale, '/stores')} className={`${subLinkClass} lg:inline-flex`}>
            {t('web.nav.sellOn')}
          </Link>
        </div>
      </div>
    </div>
  );
}
