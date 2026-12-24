'use client';

import Link from 'next/link';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { PinIcon } from './icons';
import { useLocation } from './location-provider';

/**
 * Sub-strip location indicator (sheet): one line —
 * "Delivering to {label} — Choose location" — or the choose prompt
 * alone when no pin is set; never a guessed area. Links to the
 * store list, where the picker lives; browsing is never blocked.
 * `dark` is the home sheet's dark-green sub-strip.
 */
export function LocationIndicator({ dark = false }: { dark?: boolean }) {
  const { locale, t } = useI18n();
  const { location } = useLocation();

  return (
    <Link
      href={localePath(locale, '/stores')}
      className={`flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg px-1 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
        dark
          ? 'text-white focus-visible:outline-brand-lime'
          : 'text-ink focus-visible:outline-brand-700'
      }`}
    >
      <PinIcon
        className={`h-[18px] w-[18px] shrink-0 ${dark ? 'text-brand-lime' : 'text-brand-600'}`}
      />
      <span className="min-w-0 truncate">
        {location !== null ? (
          <>
            {t('web.location.currentPin', { label: location.label })}
            <span aria-hidden="true">{' — '}</span>
            <span className={dark ? 'font-medium text-brand-200' : 'font-medium text-brand-800'}>
              {t('web.location.chooseLocation')}
            </span>
          </>
        ) : (
          <span className="font-medium">{t('web.location.chooseLocation')}</span>
        )}
      </span>
    </Link>
  );
}
