'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { getApiClient } from '../lib/api';
import { guardRedirect, isConsoleRole } from '../lib/auth';
import { sectionPath, visibleNav, type NavGroup } from '../lib/nav';
import { riderInitials } from '../lib/rider-admin';
import { useI18n } from './i18n-provider';
import { LanguageSwitcher } from './language-switcher';
import { ThemeToggle } from './theme-toggle';
import { PendingOrdersProvider, usePendingOrders } from './pending-orders';
import { useSession } from './session-provider';

/**
 * Console shell (Stitch, Boss 2026-12-26): dark-green grouped sidebar
 * (Boss's exact logo in its white rounded tile — dark surfaces only),
 * cream workspace, clean top bar with search / language / bell /
 * sign-out. The session guard lives here so every `(console)` route
 * inherits it. Below lg the sidebar is one overlay drawer (backdrop +
 * Esc) under a dark-green top bar, with a 5-tab bottom nav; the nav
 * exists once in the DOM at every width. Tap targets stay ≥40px.
 */
export function ConsoleShell({ children }: { children: ReactNode }) {
  return (
    <PendingOrdersProvider>
      <ConsoleShellInner>{children}</ConsoleShellInner>
    </PendingOrdersProvider>
  );
}

/** Minimal stroke icons (SVG, never emoji) keyed by section id. */
const NAV_ICON_PATHS: Record<string, string> = {
  dashboard: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
  orders:
    'M3 4h2l2.4 12.2a1.5 1.5 0 001.5 1.1h8.9a1.5 1.5 0 001.5-1.2L21 8H6M9 21a1 1 0 100-2 1 1 0 000 2zM18 21a1 1 0 100-2 1 1 0 000 2z',
  queues: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16M10 13v3h4v-3',
  stores:
    'M4 10l1.5-5h13L20 10M4 10v10h16V10M9 20v-6h6v6M4 10a2.5 2.5 0 005 0 2.5 2.5 0 005 0 2.5 2.5 0 005 0',
  offers: 'M4 4h7l9 9-7 7-9-9zM8 8h.01',
  'flash-deals': 'M13 2L4 14h6l-1 8 9-12h-6z',
  kyc: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3.5 3.5 0 010 6.4M18.5 14.8c1.7.8 2.8 2.5 2.8 5.2',
  'rider-admin':
    'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3.5 3.5 0 010 6.4M18.5 14.8c1.7.8 2.8 2.5 2.8 5.2',
  users: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 21c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6',
  refunds: 'M4 5v5h5M4.5 10a8 8 0 111.6 6.3M20 19v-5h-5',
  payouts: 'M3 7h18v11H3zM3 10.5h18M7 15h4',
  settlements:
    'M12 3v18M16.5 6.2c-.7-1-2.4-1.6-4.5-1.6-2.8 0-4.7 1.3-4.7 3.3 0 4.4 9.6 2.3 9.6 6.4 0 2-2.1 3.3-4.9 3.3-2.2 0-4-.8-4.8-2',
  categories: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  banners: 'M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01',
  settings:
    'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1',
  audit: 'M6 3h9l5 5v13H6zM14 3v6h6M9 13h6M9 17h6',
  reports: 'M4 20V11M10 20V4M16 20v-7M21 20H3',
  catalog: 'M5 4h13v16H5zM5 4v16M9 8h5M9 12h5',
  inventory: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  sales: 'M4 19L9 12l4 3 7-9M15 6h5v5',
  staff:
    'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3.5 3.5 0 010 6.4M18.5 14.8c1.7.8 2.8 2.5 2.8 5.2',
  'store-settings':
    'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1',
  notifications: 'M6 16v-5a6 6 0 0112 0v5l2 3H4zM10 21a2 2 0 004 0',
  profile: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 21c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6',
};

function NavIcon({ id }: { id: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-[19px] w-[19px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={NAV_ICON_PATHS[id] ?? NAV_ICON_PATHS.dashboard} />
    </svg>
  );
}

function ConsoleShellInner({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const { pendingCount } = usePendingOrders();
  const {
    status,
    user,
    stores,
    storesLoadFailed,
    sessionExpired,
    selectedStore,
    membership,
    selectStore,
    logout,
    reloadStores,
  } = useSession();
  const pathname = usePathname() ?? '/dashboard';
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [unread, setUnread] = useState<number | null>(null);
  const [queueBadges, setQueueBadges] = useState<Record<string, number>>({});

  useEffect(() => {
    const current = `${window.location.pathname}${window.location.search}`;
    const target = guardRedirect(status, current, sessionExpired);
    if (target !== null) router.replace(target);
  }, [pathname, router, sessionExpired, status]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [menuOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.getElementById('console-search')?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let cancelled = false;
    void getApiClient()
      .operations.getUnreadNotificationCount()
      .then((result) => {
        if (!cancelled) setUnread(result.unreadCount);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [status, pathname]);

  // Sidebar count badges (sheet): exception total, KYC, refunds —
  // real queue snapshot, admin only, refreshed per navigation.
  useEffect(() => {
    if (status !== 'authenticated' || user?.role !== 'admin') return;
    let cancelled = false;
    void getApiClient()
      .operations.getAdminQueues()
      .then((snapshot) => {
        if (cancelled) return;
        const q = snapshot.queues;
        setQueueBadges({
          queues:
            q.staleReadyOrders.count + q.riderKyc.count + q.riderPayouts.count + q.refunds.count,
          kyc: q.riderKyc.count,
          refunds: q.refunds.count,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [status, pathname, user?.role]);

  if (status !== 'authenticated' || user === null || !isConsoleRole(user.role)) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface-muted px-4">
        <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-white p-1.5 shadow-card">
          <Image
            src="/brand/logo-mark.svg"
            alt={t('console.brand.logoAlt')}
            width={256}
            height={256}
            priority
            className="h-full w-full object-contain"
          />
        </span>
        <p role="status" className="flex items-center gap-2.5 text-sm font-medium text-ink-muted">
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600 motion-reduce:animate-none"
          />
          {t('console.shell.loadingSession')}
        </p>
      </main>
    );
  }

  const isAdmin = user.role === 'admin';
  const nav = visibleNav(user.role, membership);
  // Design grouping (sheet 2026-12-23): admin Operations / People /
  // Money / Platform; store Operations / People / Money / Store.
  // The registry keeps its own groups for access logic; only the
  // sidebar presentation remaps account/store sections.
  const displayGroup = (section: (typeof nav)[number]): NavGroup => {
    if (isAdmin) return section.group === 'account' ? 'platform' : section.group;
    if (section.group === 'account') return 'store';
    if (section.group === 'store') {
      return section.id === 'store-settings' ? 'store' : 'operations';
    }
    return section.group;
  };
  const groupOrder: NavGroup[] = isAdmin
    ? ['operations', 'people', 'money', 'platform']
    : ['operations', 'people', 'money', 'store'];
  const groups: Array<{ group: NavGroup; sections: typeof nav }> = groupOrder
    .map((group) => ({
      group,
      sections: nav.filter((section) => displayGroup(section) === group),
    }))
    .filter((entry) => entry.sections.length > 0);
  const storeName = (store: (typeof stores)[number]) =>
    pickLocalized(locale, store.nameEn, store.nameNe);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const q = search.trim();
    if (q === '') return;
    // Real search surfaces: riders for platform admin, catalog for
    // store people. No fake global results page.
    router.push(
      isAdmin ? `/rider-admin?q=${encodeURIComponent(q)}` : `/catalog?q=${encodeURIComponent(q)}`,
    );
  };

  const badgeFor = (id: string): number => {
    if (id === 'orders') return isAdmin ? 0 : pendingCount;
    if (id === 'notifications') return unread ?? 0;
    return queueBadges[id] ?? 0;
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <Link href="/dashboard" className="flex min-h-11 items-center gap-3 px-4 pt-1">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-white p-1 shadow-card">
          <Image
            src="/brand/logo-mark.svg"
            alt={t('console.brand.logoAlt')}
            width={256}
            height={256}
            priority
            className="h-full w-full object-contain"
          />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-display text-[19px] font-bold leading-tight text-white">
            {t('common.appName')}
          </span>
          <span className="block truncate text-xs font-medium leading-tight text-brand-100/80">
            {t(isAdmin ? 'console.brand.platformConsole' : 'console.brand.storeConsole')}
          </span>
        </span>
      </Link>
      {!isAdmin && stores.length > 0 ? (
        <label className="mx-3 mt-5 block">
          <span className="sr-only">{t('console.shell.storePicker')}</span>
          <select
            aria-label={t('console.shell.storePicker')}
            value={selectedStore?.id ?? ''}
            onChange={(event) => selectStore(event.target.value)}
            className="min-h-11 w-full min-w-0 truncate rounded-lg border border-white/25 bg-white/[0.08] px-3 py-2 text-sm font-semibold text-white [&>option]:text-ink"
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {storeName(store)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <nav
        aria-label={t('console.a11y.primaryNavigation')}
        className="mt-3 flex-1 overflow-y-auto pb-2"
      >
        {groups.map(({ group, sections }, groupIndex) => (
          <div key={group} className={groupIndex === 0 ? 'mt-2' : 'mt-6'}>
            <p className="px-5 pb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-brand-100/60">
              {t(`console.navGroups.${group}`)}
            </p>
            <ul className="space-y-1 px-3">
              {sections.map((section) => {
                const path = sectionPath(section);
                const active = pathname === path || pathname.startsWith(`${path}/`);
                const badge = badgeFor(section.id);
                return (
                  <li key={section.id}>
                    <Link
                      href={path}
                      aria-current={active ? 'page' : undefined}
                      className={`relative flex min-h-11 items-center gap-3 overflow-hidden rounded-lg px-3 py-2 text-[15px] transition ${
                        active
                          ? 'bg-white/[0.14] font-bold text-white'
                          : 'font-medium text-brand-50/85 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      {active ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 h-7 w-1 -translate-y-1/2 rounded-r-full bg-brand-300"
                        />
                      ) : null}
                      <NavIcon id={section.id} />
                      <span className="min-w-0 flex-1 truncate">
                        {t(`console.nav.${section.id}`)}
                      </span>
                      {badge > 0 ? (
                        <span
                          aria-label={
                            section.id === 'orders'
                              ? t('console.orders.pendingBadge', { count: badge })
                              : section.id === 'notifications'
                                ? t('console.shell.unreadNotifications', { count: badge })
                                : undefined
                          }
                          className="shrink-0 rounded-full bg-brand-300 px-2 py-0.5 text-[11px] font-bold leading-4 text-brand-900"
                        >
                          {badge > 99 ? '99+' : badge}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-3 border-t border-white/15 px-4 py-3.5">
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-900"
        >
          {riderInitials(user.fullName)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold leading-tight text-white">
            {user.fullName}
          </span>
          <span className="block truncate text-xs leading-tight text-brand-100/75">
            {t(`console.roles.${user.role}`)}
            {membership && !isAdmin ? ` · ${t(`console.roles.${membership}`)}` : ''}
          </span>
        </span>
        <Link
          href="/profile"
          aria-label={t('console.nav.profile')}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-brand-100/80 transition hover:bg-white/10 hover:text-white"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <path d={NAV_ICON_PATHS.settings} />
          </svg>
        </Link>
      </div>
    </div>
  );

  // Mobile bottom nav (Stitch): the five everyday sections that this
  // role can actually open; the drawer keeps the full grouped nav.
  const bottomNavIds = isAdmin
    ? ['dashboard', 'orders', 'stores', 'rider-admin', 'settings']
    : ['dashboard', 'orders', 'catalog', 'inventory', 'store-settings'];
  const bottomNav = bottomNavIds
    .map((id) => nav.find((section) => section.id === id))
    .filter((section) => section !== undefined);
  const storeOpen = selectedStore?.isOpen === true && selectedStore.status === 'approved';

  return (
    <div className="flex min-h-screen bg-surface-muted">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-brand-700 focus:px-4 focus:py-2 focus:font-medium focus:text-white"
      >
        {t('console.a11y.skipToContent')}
      </a>
      {menuOpen ? (
        <button
          type="button"
          aria-label={t('console.a11y.closeMenu')}
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 z-40 bg-brand-900/50 lg:hidden"
        />
      ) : null}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[284px] max-w-[86vw] shrink-0 bg-[linear-gradient(180deg,#0a4a26_0%,#073f1f_55%,#06351a_100%)] py-5 shadow-raised transition-transform duration-200 lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:w-[248px] lg:translate-x-0 lg:shadow-none ${
          menuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {sidebar}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30">
          {/* Mobile: dark-green top bar (Stitch). Desktop: cream bar. */}
          <div className="flex items-center gap-2 bg-brand-900 px-3 py-2.5 text-white sm:px-4 lg:hidden">
            <button
              type="button"
              aria-label={t(menuOpen ? 'console.a11y.closeMenu' : 'console.a11y.openMenu')}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg transition hover:bg-white/10"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                {menuOpen ? (
                  <path d="M6 6l12 12M18 6L6 18" />
                ) : (
                  <path d="M4 7h16M4 12h16M4 17h16" />
                )}
              </svg>
            </button>
            <Link href="/dashboard" className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-white p-0.5">
                <Image
                  src="/brand/logo-mark.svg"
                  alt={t('console.brand.logoAlt')}
                  width={256}
                  height={256}
                  priority
                  className="h-full w-full object-contain"
                />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-[17px] font-bold leading-tight">
                  {t('common.appName')}
                </span>
                <span className="block truncate text-xs leading-tight text-brand-100/80">
                  {t(isAdmin ? 'console.brand.platformConsole' : 'console.brand.storeConsole')}
                </span>
              </span>
            </Link>
            <Link
              href="/notifications"
              aria-label={
                unread !== null && unread > 0
                  ? t('console.shell.unreadNotifications', { count: unread })
                  : t('console.shell.notifications')
              }
              className="relative flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg transition hover:bg-white/10"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={NAV_ICON_PATHS.notifications} />
              </svg>
              {unread !== null && unread > 0 ? (
                <span className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-300 px-1 text-[11px] font-bold text-brand-900">
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </Link>
          </div>
          <div className="border-b border-line/70 bg-surface-muted/95 backdrop-blur">
            <div className="flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 lg:px-8">
              <form
                onSubmit={submitSearch}
                role="search"
                className="min-w-0 flex-1 lg:max-w-[420px]"
              >
                <label htmlFor="console-search" className="sr-only">
                  {t('console.shell.searchLabel')}
                </label>
                <span className="relative block">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-muted"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                  <input
                    id="console-search"
                    type="search"
                    aria-keyshortcuts="Control+k"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t(
                      isAdmin
                        ? 'console.shell.searchPlaceholder'
                        : 'console.shell.searchStorePlaceholder',
                    )}
                    className="min-h-11 w-full min-w-0 rounded-full border border-line bg-white py-2 pl-10 pr-4 text-sm text-ink shadow-card placeholder:text-ink-muted focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 lg:pr-16"
                  />
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted lg:block"
                  >
                    {t('console.sheet.ctrlK')}
                  </kbd>
                </span>
              </form>
              <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
                {!isAdmin && selectedStore ? (
                  <span
                    className={`hidden items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-bold md:inline-flex ${
                      storeOpen ? 'bg-brand-100 text-brand-900' : 'bg-accent-100 text-accent-700'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${storeOpen ? 'bg-brand-600' : 'bg-accent-500'}`}
                    />
                    {t(
                      storeOpen
                        ? 'console.store.status.openTitle'
                        : 'console.store.status.toggleOffTitle',
                    )}
                  </span>
                ) : null}
                <ThemeToggle />
                <LanguageSwitcher />
                <Link
                  href="/notifications"
                  aria-label={
                    unread !== null && unread > 0
                      ? t('console.shell.unreadNotifications', { count: unread })
                      : t('console.shell.notifications')
                  }
                  className="relative hidden min-h-11 min-w-11 items-center justify-center rounded-full border border-line bg-white text-ink shadow-card transition hover:bg-brand-50 lg:flex"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={NAV_ICON_PATHS.notifications} />
                  </svg>
                  {unread !== null && unread > 0 ? (
                    <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-600 px-1 text-[11px] font-bold text-white">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  ) : null}
                </Link>
                <button
                  type="button"
                  aria-label={t('console.shell.signOut')}
                  onClick={() => {
                    void logout().then(() => router.replace('/login'));
                  }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-sm font-semibold text-ink shadow-card transition hover:bg-brand-50"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 21H6a2 2 0 01-2-2V5a2 2 0 012-2h3M16 17l5-5-5-5M21 12H9" />
                  </svg>
                  <span className="hidden sm:inline">{t('console.shell.signOut')}</span>
                </button>
              </div>
            </div>
          </div>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-3 pb-28 pt-5 focus:outline-none sm:px-6 sm:pt-6 lg:px-8 lg:pb-10 lg:pt-7"
        >
          {storesLoadFailed ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent-600/40 bg-white px-4 py-3 text-sm text-ink shadow-card"
            >
              <p className="min-w-0 flex-1">{t('console.shell.storesLoadFailed')}</p>
              <button
                type="button"
                onClick={() => void reloadStores()}
                className="sheet-btn-secondary shrink-0"
              >
                {t('common.retry')}
              </button>
            </div>
          ) : null}
          {children}
        </main>
      </div>
      {/* Mobile bottom nav (Stitch): everyday sections, thumb reach. */}
      <nav
        aria-label={t('console.a11y.primaryNavigation')}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgb(11_93_46/0.08)] lg:hidden"
      >
        <ul className="grid" style={{ gridTemplateColumns: `repeat(${bottomNav.length}, 1fr)` }}>
          {bottomNav.map((section) => {
            const path = sectionPath(section);
            const active = pathname === path || pathname.startsWith(`${path}/`);
            const badge = badgeFor(section.id);
            return (
              <li key={section.id} className="min-w-0">
                <Link
                  href={path}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] leading-tight transition ${
                    active ? 'font-bold text-brand-800' : 'font-medium text-ink-muted'
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-4 top-0 h-[3px] rounded-b-full bg-brand-600"
                    />
                  ) : null}
                  <span className="relative">
                    <NavIcon id={section.id} />
                    {badge > 0 ? (
                      <span className="absolute -right-3 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full truncate">{t(`console.nav.${section.id}`)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
