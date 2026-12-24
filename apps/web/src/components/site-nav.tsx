'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { localizedCount } from './cart-lines';
import { CartIcon, GridIcon, HomeIcon, MenuIcon, PackageIcon, UserIcon } from './icons';
import { useI18n } from './i18n-provider';

/**
 * Category nav (inline in the dark bar on xl, light scroll strip
 * below it — design sheets 2026-12-23) + mobile bottom tabs.
 * One client island so the active tab follows the route; the links
 * themselves are plain anchors and work before hydration.
 */

interface NavItem {
  href: string;
  label: string;
  /** Path suffix that marks the item active; '' = home only. */
  match: string;
}

function useNavItems(): NavItem[] {
  const { locale, t } = useI18n();
  return [
    { href: localePath(locale, '/'), label: t('web.nav.home'), match: '' },
    { href: localePath(locale, '/catalog'), label: t('web.nav.categories'), match: '/catalog' },
    {
      href: `${localePath(locale, '/catalog')}?flash=1`,
      label: t('web.nav.flashDeals'),
      match: '/catalog',
    },
    { href: localePath(locale, '/stores'), label: t('web.nav.stores'), match: '/stores' },
    {
      href: `${localePath(locale, '/catalog')}?offer=1`,
      label: t('web.nav.offers'),
      match: '/catalog',
    },
    { href: localePath(locale, '/orders'), label: t('web.nav.trackOrder'), match: '/orders' },
  ];
}

function isActive(pathname: string, locale: string, match: string): boolean {
  const rest = pathname.replace(new RegExp(`^/${locale}`), '');
  if (match === '') return rest === '' || rest === '/';
  return rest === match || rest.startsWith(`${match}/`);
}

export function CategoryNav({ variant = 'strip' }: { variant?: 'inline' | 'strip' }) {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const items = useNavItems();
  // Flash/offers share /catalog with Categories; only the first
  // matching item gets the active underline to avoid triple-highlight.
  let activeClaimed = false;
  const inline = variant === 'inline';

  return (
    <nav
      aria-label={t('web.a11y.primaryNavigation')}
      className={
        inline ? 'hidden shrink-0 2xl:block' : 'border-b border-line bg-surface 2xl:hidden'
      }
    >
      <div
        className={
          inline
            ? 'flex items-center'
            : 'mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-3 sm:px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
        }
      >
        {!inline ? (
          <Link
            href={localePath(locale, '/catalog')}
            className="my-1.5 inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg bg-brand-50 px-3 text-sm font-bold text-brand-800 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <MenuIcon className="h-4.5 w-4.5" />
            {t('web.nav.allCategories')}
          </Link>
        ) : null}
        <ul className="flex items-center">
          {items.map((item) => {
            const active = !activeClaimed && isActive(pathname, locale, item.match);
            if (active) activeClaimed = true;
            return (
              <li key={item.label}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-3 text-[15px] focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                    inline
                      ? `focus-visible:outline-brand-lime ${active ? 'font-bold text-white' : 'font-medium text-brand-100 hover:text-white'}`
                      : `focus-visible:outline-brand-700 ${active ? 'font-bold text-brand-800' : 'font-medium text-ink-muted hover:text-brand-800'}`
                  }`}
                >
                  {item.label}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className={`absolute inset-x-3 bottom-1.5 h-0.5 rounded-full ${inline ? 'bg-brand-lime' : 'bg-brand-600'}`}
                    />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

export function BottomNav() {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const { badgeCount } = useCart();
  const tabs = [
    { href: localePath(locale, '/'), label: t('web.nav.home'), match: '', Icon: HomeIcon },
    {
      href: localePath(locale, '/catalog'),
      label: t('web.nav.categories'),
      match: '/catalog',
      Icon: GridIcon,
    },
    { href: localePath(locale, '/cart'), label: t('web.nav.cart'), match: '/cart', Icon: CartIcon },
    {
      href: localePath(locale, '/orders'),
      label: t('web.nav.orders'),
      match: '/orders',
      Icon: PackageIcon,
    },
    {
      href: localePath(locale, '/account'),
      label: t('web.nav.account'),
      match: '/account',
      Icon: UserIcon,
    },
  ];

  return (
    <nav
      aria-label={t('web.a11y.primaryNavigation')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_12px_rgb(11_93_46/0.08)] md:hidden"
    >
      <ul className="grid grid-cols-5">
        {tabs.map(({ href, label, match, Icon }) => {
          const active = isActive(pathname, locale, match);
          const isCart = match === '/cart';
          return (
            <li key={match}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                aria-label={
                  isCart && badgeCount > 0
                    ? badgeCount === 1
                      ? t('web.cart.badgeLabelOne')
                      : t('web.cart.badgeLabel', { count: localizedCount(badgeCount, locale) })
                    : undefined
                }
                className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  active ? 'font-bold text-brand-800' : 'font-medium text-ink-muted'
                }`}
              >
                <span className="relative">
                  <Icon className="h-5.5 w-5.5" />
                  {isCart && badgeCount > 0 ? (
                    <span
                      aria-hidden="true"
                      className="absolute -right-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-100 px-1 text-xs font-bold text-accent-800 ring-1 ring-accent-200"
                    >
                      {localizedCount(badgeCount, locale)}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
