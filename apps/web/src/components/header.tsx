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
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link
          href={localePath(locale, '/')}
          className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <Image
            src="/brand/logo-mark.png"
            alt={t('web.brand.logoAlt')}
            width={256}
            height={256}
            priority
            className="h-10 w-10 sm:hidden"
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
        <LocationIndicator />
        <nav
          aria-label={t('web.a11y.primaryNavigation')}
          className="order-3 w-full sm:order-none sm:w-auto"
        >
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="inline-flex min-h-10 items-center whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-brand-50 hover:text-brand-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          <NotificationsNav />
          <CartNav />
          <AccountNav />
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
