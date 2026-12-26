import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AccountNav } from './account-nav';
import { CartNav } from './cart-drawer';
import { HeaderSearch } from './header-search';
import { HeartIcon } from './icons';
import { SubStrip } from './sub-strip';
import { NotificationsNav } from './notifications-nav';
import { CategoryNav } from './site-nav';

/**
 * Site header (Boss design sheets 2026-12-23): one dark-green bar —
 * logo + tagline, wide search, nav links (xl+), wishlist /
 * notifications / cart / account — over a light sub-strip with the
 * delivering-to location, the same-day note, language and help.
 * Below xl the nav drops to its own light scroll row under the
 * sub-strip; on mobile search takes a full-width row and the bottom
 * tab bar (layout) carries primary navigation. Server component;
 * search, location, account, cart and nav-active state are islands.
 */
export function Header({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  return (
    <header className="sticky top-0 z-40 shadow-[0_1px_0_rgb(7_63_31/0.08),0_4px_16px_rgb(7_63_31/0.10)]">
      <div className="bg-brand-600 text-white">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-5 sm:py-3 lg:flex-nowrap lg:gap-x-6">
          <Link
            href={localePath(locale, '/')}
            aria-label={t('web.brand.logoAlt')}
            className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
          >
            <Image
              src="/brand/logo-pin.svg"
              alt=""
              width={183}
              height={233}
              priority
              className="h-[42px] w-[42px] shrink-0 rounded-[8px] bg-white object-contain p-[3px]"
            />
            <span className="leading-tight">
              <span className="block text-xl font-bold leading-none tracking-tight">
                {t('common.appName')}
              </span>
              <span className="mt-1 hidden text-[11px] font-normal leading-none text-white/70 sm:block">
                {t('web.brand.tagline')}
              </span>
            </span>
          </Link>

          <div className="order-4 w-full min-w-0 lg:order-none lg:w-auto lg:min-w-64 lg:flex-1">
            <HeaderSearch />
          </div>

          <CategoryNav variant="inline" />

          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1 lg:ml-0">
            <Link
              href={localePath(locale, '/account/favorites')}
              aria-label={t('web.nav.wishlist')}
              className="hidden min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-brand-50 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime sm:flex"
            >
              <HeartIcon className="h-[22px] w-[22px]" />
            </Link>
            <NotificationsNav />
            <CartNav />
            <AccountNav />
          </div>
        </div>
      </div>

      {/* Compact mobile header (parity with Expo): location/nav strips
          return from md up; bottom tabs carry mobile navigation. */}
      <div className="hidden md:block">
        <SubStrip />
      </div>
      <div className="hidden md:block">
        <CategoryNav variant="strip" />
      </div>
    </header>
  );
}
