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
  const subLinkClass =
    'hidden min-h-11 items-center px-2 font-medium text-ink-muted hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:inline-flex';

  return (
    <header className="sticky top-0 z-40 shadow-[0_1px_0_rgb(7_63_31/0.08),0_4px_16px_rgb(7_63_31/0.10)]">
      <div className="bg-brand-deep text-white">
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
              <span className="block font-display text-xl font-extrabold tracking-tight">
                {t('common.appName')}
              </span>
              <span className="hidden text-xs font-medium text-brand-100 sm:block">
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
              <HeartIcon />
            </Link>
            <NotificationsNav />
            <CartNav />
            <AccountNav />
          </div>
        </div>
      </div>

      {/* Light sub-strip: delivering-to, same-day note, language/help */}
      <div className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 text-[13px] sm:px-4">
          <LocationIndicator />
          <p className="hidden min-w-0 truncate text-ink-muted lg:block">
            {t('web.header.utility')}
          </p>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <LanguageSwitcher />
            <Link href={localePath(locale, '/help')} className={subLinkClass}>
              {t('web.nav.help')}
            </Link>
            <Link href={localePath(locale, '/stores')} className={`${subLinkClass} lg:inline-flex`}>
              {t('web.nav.sellOn')}
            </Link>
          </div>
        </div>
      </div>

      <CategoryNav variant="strip" />
    </header>
  );
}
