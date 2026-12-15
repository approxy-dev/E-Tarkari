import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AccountNav } from './account-nav';
import { CartNav } from './cart-drawer';
import { LanguageSwitcher } from './language-switcher';
import { LocationIndicator } from './location-indicator';
import { NotificationsNav } from './notifications-nav';

/**
 * Site header (T8.01, account state T8.02, brand §5.6, bell T8.07): logo lockup on
 * white (the primary lockup ships on a white background), location
 * indicator, primary nav (home / stores), account state, language
 * switcher. Server component; the switcher, location label and account
 * state are client islands. On small screens the lockup gives way to
 * the mark alone so nav/account controls keep their room; both images
 * share the localised alt, and only one is ever displayed.
 */
export function Header({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const nav = [
    { href: localePath(locale, '/'), label: t('web.nav.home') },
    { href: localePath(locale, '/stores'), label: t('web.nav.stores') },
    { href: localePath(locale, '/orders'), label: t('web.nav.orders') },
  ];

  return (
    <header className="border-b border-line bg-surface">
      <div aria-hidden="true" className="h-1 bg-brand-gradient" />
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-x-4 sm:gap-y-2 sm:px-4 sm:py-3">
        <Link
          href={localePath(locale, '/')}
          className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <Image
            src="/brand/logo-mark.png"
            alt={t('web.brand.logoAlt')}
            width={256}
            height={256}
            priority
            className="h-8 w-8 sm:hidden"
          />
          <Image
            src="/brand/logo-primary.png"
            alt={t('web.brand.logoAlt')}
            width={720}
            height={230}
            priority
            className="hidden h-10 w-auto sm:block"
          />
        </Link>
        <div className="order-2 min-w-0 flex-1 sm:flex-none">
          <LocationIndicator />
        </div>
        <nav aria-label={t('web.a11y.primaryNavigation')} className="order-4 sm:order-3">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="inline-flex min-h-10 items-center whitespace-nowrap rounded-md px-2 py-2 text-sm font-medium text-ink hover:bg-brand-50 sm:px-3 hover:text-brand-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="order-3 flex items-center gap-1 sm:order-4 sm:ml-auto">
          <NotificationsNav />
          <CartNav />
        </div>
        <div className="order-5 ml-auto flex items-center sm:order-5 sm:ml-0">
          <AccountNav />
        </div>
        <div className="order-3 flex items-center sm:order-6">
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
