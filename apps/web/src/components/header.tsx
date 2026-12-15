import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AccountNav } from './account-nav';
import { CartNav } from './cart-drawer';
import { HeaderSearch } from './header-search';
import { HeartIcon } from './icons';
import { LanguageSwitcher } from './language-switcher';
import { LocationIndicator } from './location-indicator';
import { NotificationsNav } from './notifications-nav';
import { CategoryNav } from './site-nav';

/**
 * Site header (redesign Phase C, w1/w2): deep-green utility bar,
 * green main bar (Boss's mark in a white tile + wordmark, deliver-to
 * Kathmandu area, pill search with suggestions, wishlist / cart /
 * account), then the category nav row. On mobile the search drops to
 * its own full-width row and the bottom tab bar (layout) takes over
 * primary navigation. Server component; search, location, account,
 * cart and nav-active state are client islands.
 */
export function Header({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);

  return (
    <header className="sticky top-0 z-40 shadow-[0_2px_12px_rgb(7_63_31/0.18)]">
      <div className="bg-brand-deep text-brand-100">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-1 text-xs sm:px-4 sm:text-[13px]">
          <p className="min-w-0 truncate">{t('web.header.utility')}</p>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <LanguageSwitcher />
            <Link
              href={localePath(locale, '/help')}
              className="hidden min-h-10 items-center px-2 font-medium hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime sm:inline-flex"
            >
              {t('web.nav.help')}
            </Link>
            <Link
              href={localePath(locale, '/stores')}
              className="hidden min-h-10 items-center px-2 font-medium hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime lg:inline-flex"
            >
              {t('web.nav.sellOn')}
            </Link>
            <Link
              href={localePath(locale, '/orders')}
              className="hidden min-h-10 items-center px-2 font-medium hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime md:inline-flex"
            >
              {t('web.nav.trackOrder')}
            </Link>
          </div>
        </div>
      </div>

      <div className="bg-gradient-to-r from-brand-deep via-brand-600 to-brand-600 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4 lg:flex-nowrap lg:gap-x-5">
          <Link
            href={localePath(locale, '/')}
            aria-label={t('web.brand.logoAlt')}
            className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface p-1">
              <Image
                src="/brand/logo-mark.png"
                alt=""
                width={256}
                height={256}
                priority
                className="h-full w-full object-contain"
              />
            </span>
            <span className="leading-tight">
              <span className="block text-xl font-extrabold tracking-tight">
                {t('common.appName')}
              </span>
              <span className="hidden text-[11px] font-medium text-brand-100 sm:block">
                {t('web.brand.tagline')}
              </span>
            </span>
          </Link>

          <div className="order-3 hidden shrink-0 md:block lg:order-none">
            <LocationIndicator />
          </div>

          <div className="order-4 w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
            <HeaderSearch />
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1 lg:ml-0">
            <Link
              href={localePath(locale, '/account/favorites')}
              aria-label={t('web.nav.wishlist')}
              className="hidden min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-lg px-2 text-[11px] font-medium text-brand-50 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime sm:flex"
            >
              <HeartIcon />
              <span aria-hidden="true">{t('web.nav.wishlist')}</span>
            </Link>
            <NotificationsNav />
            <CartNav />
            <AccountNav />
          </div>
        </div>
      </div>

      <CategoryNav />
    </header>
  );
}
