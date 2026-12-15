'use client';

import Link from 'next/link';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';

/**
 * Header location indicator (T8.01): shows the saved pin's label, or the
 * "choose location" prompt when none is set. Links to the store list,
 * where the T8.03 picker (geolocation + presets + manual pin) lives;
 * browsing is never blocked on it.
 */
export function LocationIndicator() {
  const { locale, t } = useI18n();
  const { location } = useLocation();

  return (
    <Link
      href={localePath(locale, '/stores')}
      className="flex min-h-11 min-w-0 flex-col justify-center rounded-lg px-2 py-1 leading-tight hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
    >
      <span className="hidden text-[11px] font-medium text-brand-100 sm:block">
        {t('web.location.deliverTo')}
      </span>
      <span className="max-w-full truncate text-sm font-bold text-white sm:max-w-44">
        {location?.label ?? t('web.header.deliverToArea', { area: t('web.location.areas.thamel') })}
      </span>
    </Link>
  );
}
