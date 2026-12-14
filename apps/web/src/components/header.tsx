import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AccountNav } from './account-nav';
import { CartNav } from './cart-drawer';
import { LanguageSwitcher } from './language-switcher';
import { LocationIndicator } from './location-indicator';

/**
 * Site header (T8.01, account state T8.02): brand, location indicator,
 * primary nav (home / stores), account state, language switcher.
 * Server component; the switcher, location label and account state are
 * client islands.
 */
export function Header({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const nav = [
    { href: localePath(locale, '/'), label: t('web.nav.home') },
    { href: localePath(locale, '/stores'), label: t('web.nav.stores') },
  ];

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link
          href={localePath(locale, '/')}
          className="text-xl font-bold tracking-tight text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('common.appName')}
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
                  className="rounded-md px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <CartNav />
          <AccountNav />
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
