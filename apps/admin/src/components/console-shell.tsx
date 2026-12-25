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
import { PendingOrdersProvider, usePendingOrders } from './pending-orders';
import { useSession } from './session-provider';

/**
 * Console shell (redesign Phase D, designs a1–a4): deep-green grouped
 * sidebar with Boss's logo mark, profile footer and pending-order
 * badge; cream workspace with a topbar carrying console search,
 * notifications (live unread count), Kathmandu date, store switcher
 * (store roles), language and sign-out. The session guard lives here
 * so every `(console)` route inherits it. On small screens the
 * sidebar becomes a drawer under the topbar; tap targets stay ≥40px
 * from 320px up.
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
      <main className="flex min-h-screen items-center justify-center px-4">
        <p role="status" className="text-sm text-ink-muted">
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
  const todayLabel = `${new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date())} · ${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date())} NPT`;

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
      <Link href="/dashboard" className="flex min-h-11 items-center gap-2.5 px-3 pt-1">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 p-0.5 ring-1 ring-inset ring-white/15">
          <Image
            src="/brand/logo-mark.png"
            alt={t('console.brand.logoAlt')}
            width={256}
            height={256}
            priority
            className="h-full w-full object-contain"
          />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-bold leading-tight tracking-[-0.01em] text-white">
            {t('common.appName')}
          </span>
          <span className="block truncate text-[10px] font-medium uppercase leading-tight tracking-[0.14em] text-brand-100/75">
            {t(isAdmin ? 'console.brand.platformConsole' : 'console.brand.storeConsole')}
          </span>
        </span>
      </Link>
      {!isAdmin && stores.length > 0 ? (
        <label className="mx-2 mt-4 block">
          <span className="sr-only">{t('console.shell.storePicker')}</span>
          <select
            aria-label={t('console.shell.storePicker')}
            value={selectedStore?.id ?? ''}
            onChange={(event) => selectStore(event.target.value)}
            className="min-h-11 w-full min-w-0 rounded-lg border border-white/25 bg-white/[0.07] px-3 py-2 text-sm font-semibold text-white [&>option]:text-ink"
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
          <div key={group} className={groupIndex === 0 ? '' : 'mt-5'}>
            {group === 'operations' ? null : (
              <p className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-100/60">
                {t(`console.navGroups.${group}`)}
              </p>
            )}
            <ul className="space-y-0.5 px-2">
              {sections.map((section, sectionIndex) => {
                const path = sectionPath(section);
                const active = pathname === path || pathname.startsWith(`${path}/`);
                const badge = badgeFor(section.id);
                return (
                  <li key={section.id}>
                    {group === 'operations' && sectionIndex === 1 ? (
                      <p className="px-3 pb-1.5 pt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-100/60">
                        {t(`console.navGroups.${group}`)}
                      </p>
                    ) : null}
                    <Link
                      href={path}
                      aria-current={active ? 'page' : undefined}
                      className={`relative flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-[9px] text-[14px] transition ${
                        active
                          ? 'bg-white/[0.13] font-semibold text-white'
                          : 'font-medium text-brand-50/90 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      {active ? (
                        <span
                          aria-hidden="true"
                          className="absolute -left-2 top-1/2 h-9 w-[3px] -translate-y-1/2 bg-brand-300"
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
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-4 ${
                            section.id === 'kyc'
                              ? 'bg-brand-200/70 text-brand-900'
                              : 'bg-[#f59e0b] text-[#3a2403]'
                          }`}
                        >
                          {badge}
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
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f59e0b] text-[13px] font-bold text-[#3a2403]"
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
          className="flex min-h-10 min-w-10 items-center justify-center rounded-lg text-brand-100/80 transition hover:bg-white/10 hover:text-white"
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

  return (
    <div className="flex min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-700 focus:px-4 focus:py-2 focus:font-medium focus:text-white"
      >
        {t('console.a11y.skipToContent')}
      </a>
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 bg-[linear-gradient(180deg,#0a4a26_0%,#073f1f_55%,#06351a_100%)] py-4 lg:block">
        {sidebar}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-line bg-white">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6 lg:flex-nowrap lg:px-8">
            <button
              type="button"
              aria-label={t(menuOpen ? 'console.a11y.closeMenu' : 'console.a11y.openMenu')}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="flex min-h-10 min-w-10 items-center justify-center rounded-lg bg-brand-900 text-lg text-white lg:hidden"
            >
              <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
            </button>
            <form
              onSubmit={submitSearch}
              role="search"
              className="order-last w-full sm:order-none sm:w-[360px] sm:shrink-0"
            >
              <label htmlFor="console-search" className="sr-only">
                {t('console.shell.searchLabel')}
              </label>
              <span className="relative block">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-muted"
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
                  className="min-h-10 w-full rounded-lg border border-line bg-white py-2 pl-10 pr-16 text-sm text-ink placeholder:text-ink-muted focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30"
                />
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium text-ink-muted"
                >
                  {t('console.sheet.ctrlK')}
                </kbd>
              </span>
            </form>
            <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
              {isAdmin ? (
                <span className="hidden items-center gap-2 text-sm font-medium text-ink md:inline-flex">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand-500" />
                  {t('console.brand.kathmanduPilot')}
                </span>
              ) : selectedStore ? (
                <span
                  className={`hidden items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold md:inline-flex ${
                    selectedStore.isOpen && selectedStore.status === 'approved'
                      ? 'bg-brand-100 text-brand-900'
                      : 'bg-accent-50 text-accent-700'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      selectedStore.isOpen && selectedStore.status === 'approved'
                        ? 'bg-brand-600'
                        : 'bg-accent-500'
                    }`}
                  />
                  {t(
                    selectedStore.isOpen && selectedStore.status === 'approved'
                      ? 'console.store.status.openTitle'
                      : 'console.store.status.toggleOffTitle',
                  )}
                </span>
              ) : null}
              <span className="hidden text-sm text-ink xl:block">{todayLabel}</span>
              <LanguageSwitcher />
              <Link
                href="/notifications"
                aria-label={
                  unread !== null && unread > 0
                    ? t('console.shell.unreadNotifications', { count: unread })
                    : t('console.shell.notifications')
                }
                className="relative flex min-h-10 min-w-10 items-center justify-center rounded-lg text-ink transition hover:bg-surface-muted"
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
                  <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#f59e0b] px-1 text-[11px] font-bold text-[#3a2403]">
                    {unread}
                  </span>
                ) : null}
              </Link>
              <button
                type="button"
                onClick={() => {
                  void logout().then(() => router.replace('/login'));
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg px-1 py-2 text-sm font-semibold text-ink transition hover:text-brand-800"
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
                  <path d="M9 21H6a2 2 0 01-2-2V5a2 2 0 012-2h3M16 17l5-5-5-5M21 12H9" />
                </svg>
                {t('console.shell.signOut')}
              </button>
            </div>
          </div>
          {menuOpen ? (
            <div className="max-h-[calc(100vh-4rem)] overflow-y-auto bg-brand-900 py-4 lg:hidden">
              {sidebar}
            </div>
          ) : null}
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="w-full min-w-0 flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-7"
        >
          {storesLoadFailed ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent-600/40 bg-accent-50 px-4 py-3 text-sm text-ink"
            >
              <p>{t('console.shell.storesLoadFailed')}</p>
              <button
                type="button"
                onClick={() => void reloadStores()}
                className="inline-flex min-h-11 items-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold transition hover:bg-brand-50"
              >
                {t('common.retry')}
              </button>
            </div>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}
