'use client';

import Link from 'next/link';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';

/**
 * Header location indicator (T8.01): shows the saved pin's label, or the
 * "choose location" prompt when none is set. Links to the store list,
 * where T8.03 puts the picker (geolocation + manual pin); until then it is
 * an honest signpost to where location will be chosen, and browsing is
 * never blocked on it.
 */
export function LocationIndicator() {
  const { locale, t } = useI18n();
  const { location } = useLocation();

  return (
    <Link
      href={localePath(locale, '/stores')}
      className="flex min-w-0 flex-col rounded-md px-2 py-1 leading-tight hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <span className="text-xs text-neutral-500">{t('web.location.deliverTo')}</span>
      <span className="max-w-40 truncate text-sm font-medium text-neutral-900">
        {location?.label ?? t('web.location.chooseLocation')}
      </span>
    </Link>
  );
}
