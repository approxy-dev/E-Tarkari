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
  dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  queues: 'M4 6h16M4 12h16M4 18h10',
  stores: 'M4 10l1.5-5h13L20 10M4 10v10h16V10M9 20v-6h6v6',
  offers: 'M4 4h7l9 9-7 7-9-9zM8 8h.01',
  'flash-deals': 'M13 2L4 14h6l-1 8 9-12h-6z',
  kyc: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h4',
  'rider-admin':
    'M5 17a2 2 0 104 0 2 2 0 00-4 0zM15 17a2 2 0 104 0 2 2 0 00-4 0zM7 17h6l2-6h4M9 7h4l2 4',
  users:
    'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 010 7M22 21c0-3-1.5-5-4-5.5',
  refunds: 'M4 10h13M13 5l5 5-5 5M20 20H7',
  payouts: 'M3 7h18v10H3zM3 10h18M7 15h4',
  settlements: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  categories: 'M4 5h16M4 12h16M4 19h16M8 5v14',
  banners: 'M4 5h16v10H4zM4 19h10M8 11l3-3 3 3 2-2 2 2',
  settings:
    'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1',
  audit: 'M6 3h9l5 5v13H6zM14 3v6h6M9 13l2 2 4-4',
  reports: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  orders: 'M5 8h14l-1.5 12h-11zM8 8a4 4 0 018 0',
  catalog: 'M4 4h7v16H4zM13 4h7v16h-7zM7 8h1M16 8h1',
  inventory: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  sales: 'M4 19L9 12l4 3 7-9M15 6h5v5',
  staff: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6',
  'store-settings': 'M4 10l1.5-5h13L20 10M4 10v10h16V10M12 12v4M10 14h4',
  notifications: 'M6 16v-5a6 6 0 0112 0v5l2 3H4zM10 21a2 2 0 004 0',
  profile: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
};

function NavIcon({ id }: { id: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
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
  const todayLabel = new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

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

  const sidebar = (
    <div className="flex h-full flex-col">
      <Link href="/dashboard" className="flex min-h-11 items-center gap-3 px-2 py-1">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-1">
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
          <span className="block truncate font-display text-base font-extrabold leading-tight text-white">
            {t('common.appName')}
          </span>
          <span className="block truncate text-xs leading-tight text-brand-100">
            {t(isAdmin ? 'console.shell.adminConsole' : 'console.shell.storeConsole')}
          </span>
        </span>
      </Link>
      <nav
        aria-label={t('console.a11y.primaryNavigation')}
        className="mt-4 flex-1 space-y-4 overflow-y-auto pr-1"
      >
        {groups.map(({ group, sections }) => (
          <div key={group}>
            <p className="px-3 pb-1 text-xs font-bold uppercase tracking-widest text-brand-200/80">
              {t(`console.navGroups.${group}`)}
            </p>
            <ul className="space-y-0.5">
              {sections.map((section) => {
                const path = sectionPath(section);
                const active = pathname === path || pathname.startsWith(`${path}/`);
                return (
                  <li key={section.id}>
                    <Link
                      href={path}
                      aria-current={active ? 'page' : undefined}
                      className={`relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition ${
                        active
                          ? 'bg-white/15 text-white ring-1 ring-inset ring-white/15'
                          : 'text-brand-50/90 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {active ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-brand-300"
                        />
                      ) : null}
                      <NavIcon id={section.id} />
                      <span className="min-w-0 flex-1 truncate">
                        {t(`console.nav.${section.id}`)}
                      </span>
                      {section.id === 'orders' && pendingCount > 0 ? (
                        <span
                          aria-label={t('console.orders.pendingBadge', { count: pendingCount })}
                          className="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-bold text-accent-800 ring-1 ring-inset ring-accent-600/30"
                        >
                          {pendingCount}
                        </span>
                      ) : null}
                      {section.id === 'notifications' && unread !== null && unread > 0 ? (
                        <span
                          aria-label={t('console.shell.unreadNotifications', { count: unread })}
                          className="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-bold text-accent-800 ring-1 ring-inset ring-accent-600/30"
                        >
                          {unread}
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
      <Link
        href="/profile"
        className="mt-4 flex min-h-11 items-center gap-3 rounded-2xl border border-white/15 bg-white/5 px-3 py-2.5 transition hover:bg-white/10"
      >
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-100 text-sm font-extrabold text-accent-800"
        >
          {riderInitials(user.fullName)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold leading-tight text-white">
            {user.fullName}
          </span>
          <span className="block truncate text-xs leading-tight text-brand-100">
            {t(`console.roles.${user.role}`)}
            {membership ? ` · ${t(`console.roles.${membership}`)}` : ''}
          </span>
        </span>
      </Link>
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
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 bg-brand-900 px-3 py-4 lg:block xl:w-64">
        {sidebar}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2 sm:gap-3 sm:px-5 sm:py-3">
            <button
              type="button"
              aria-label={t(menuOpen ? 'console.a11y.closeMenu' : 'console.a11y.openMenu')}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-brand-900 text-lg text-white lg:hidden"
            >
              <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
            </button>
            <span className="hidden items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-xs font-bold text-brand-900 md:inline-flex">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-brand-500" />
              <span className="max-w-56 truncate">
                {isAdmin
                  ? t('console.shell.platformScope')
                  : selectedStore
                    ? storeName(selectedStore)
                    : t('console.shell.noStore')}
              </span>
            </span>
            <form
              onSubmit={submitSearch}
              role="search"
              className="order-last w-full sm:order-none sm:ml-auto sm:w-auto sm:min-w-56 sm:flex-1 sm:max-w-md"
            >
              <label htmlFor="console-search" className="sr-only">
                {t('console.shell.searchLabel')}
              </label>
              <input
                id="console-search"
                type="search"
                aria-keyshortcuts="Control+k"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('console.shell.searchPlaceholder')}
                className="min-h-11 w-full rounded-xl border border-line bg-surface-muted px-4 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-600/50"
              />
            </form>
            <Link
              href="/notifications"
              aria-label={
                unread !== null && unread > 0
                  ? t('console.shell.unreadNotifications', { count: unread })
                  : t('console.shell.notifications')
              }
              className="relative flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line bg-white text-brand-900 transition hover:bg-brand-50"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={NAV_ICON_PATHS.notifications} />
              </svg>
              {unread !== null && unread > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-100 px-1 text-xs font-bold text-accent-800 ring-1 ring-inset ring-accent-600/40">
                  {unread}
                </span>
              ) : null}
            </Link>
            <span className="hidden rounded-full border border-line bg-white px-3 py-2.5 text-xs font-bold text-ink-muted xl:block">
              {todayLabel}
            </span>
            {!isAdmin ? (
              stores.length > 0 ? (
                <label className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="sr-only">{t('console.shell.storePicker')}</span>
                  <select
                    aria-label={t('console.shell.storePicker')}
                    value={selectedStore?.id ?? ''}
                    onChange={(event) => selectStore(event.target.value)}
                    className="min-h-11 w-full min-w-0 max-w-44 rounded-xl border border-line bg-white px-2 py-2 font-semibold sm:w-auto sm:max-w-none"
                  >
                    {stores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {storeName(store)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="text-sm text-ink-muted">{t('console.shell.noStore')}</span>
              )
            ) : null}
            <LanguageSwitcher />
            <button
              type="button"
              onClick={() => {
                void logout().then(() => router.replace('/login'));
              }}
              className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-3 py-2 text-sm font-semibold transition hover:bg-brand-50"
            >
              {t('console.shell.signOut')}
            </button>
          </div>
          {menuOpen ? (
            <div className="max-h-[calc(100vh-4rem)] overflow-y-auto bg-brand-900 px-3 py-4 lg:hidden">
              {sidebar}
            </div>
          ) : null}
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-5 focus:outline-none sm:px-5 sm:py-6 lg:px-8"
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
                className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-3 py-2 text-sm font-semibold transition hover:bg-brand-50"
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
