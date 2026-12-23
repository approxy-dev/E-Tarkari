'use client';

import Link from 'next/link';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { PinIcon } from './icons';
import { useLocation } from './location-provider';

/**
 * Sub-strip location indicator: shows the saved pin's label, or the
 * "choose location" prompt when none is set — never a guessed area.
 * Links to the store list,
 * where the T8.03 picker (geolocation + presets + manual pin) lives;
 * browsing is never blocked on it.
 */
export function LocationIndicator() {
  const { locale, t } = useI18n();
  const { location } = useLocation();

  return (
    <Link
      href={localePath(locale, '/stores')}
      className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg px-1 py-1 leading-tight hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <PinIcon className="h-4.5 w-4.5 shrink-0 text-brand-600" />
      <span className="min-w-0">
        <span className="hidden text-xs font-medium text-ink-muted sm:block">
          {t('web.location.deliverTo')}
        </span>
        <span className="block max-w-40 truncate text-sm font-bold text-brand-800 sm:max-w-56">
          {location?.label ?? t('web.location.chooseLocation')}
        </span>
      </span>
    </Link>
  );
}
