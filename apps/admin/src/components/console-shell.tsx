'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { guardRedirect, isConsoleRole } from '../lib/auth';
import { sectionPath, visibleNav } from '../lib/nav';
import { useI18n } from './i18n-provider';
import { LanguageSwitcher } from './language-switcher';
import { PendingOrdersProvider, usePendingOrders } from './pending-orders';
import { useSession } from './session-provider';

/**
 * Role-based console shell (T9.01): brand header, store picker,
 * language switcher, user + logout, and the sidebar whose sections
 * come from the nav registry filtered by account role and selected-
 * store membership. The guard lives here so every `(console)` route
 * inherits it: loading renders a status line (never a login flash),
 * anonymous redirects to login carrying the return path.
 */
export function ConsoleShell({ children }: { children: ReactNode }) {
  return (
    <PendingOrdersProvider>
      <ConsoleShellInner>{children}</ConsoleShellInner>
    </PendingOrdersProvider>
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

  useEffect(() => {
    // Return path keeps the query string (e.g. /orders?tab=returns)
    // so an expired session lands back exactly where it was (T9.09);
    // sanitizeNext still vets it before login honours it.
    const current = `${window.location.pathname}${window.location.search}`;
    const target = guardRedirect(status, current, sessionExpired);
    if (target !== null) router.replace(target);
  }, [pathname, router, sessionExpired, status]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  if (status !== 'authenticated' || user === null || !isConsoleRole(user.role)) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <p role="status" className="text-sm text-ink-muted">
          {t('console.shell.loadingSession')}
        </p>
      </main>
    );
  }

  const nav = visibleNav(user.role, membership);
  const storeName = (store: (typeof stores)[number]) =>
    pickLocalized(locale, store.nameEn, store.nameNe);

  const sidebar = (
    <nav aria-label={t('console.a11y.primaryNavigation')} className="space-y-1">
      {nav.map((section) => {
        const path = sectionPath(section);
        const active = pathname === path || pathname.startsWith(`${path}/`);
        return (
          <Link
            key={section.id}
            href={path}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-10 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
              active ? 'bg-brand-600 text-white' : 'text-ink hover:bg-brand-50'
            }`}
          >
            <span>{t(`console.nav.${section.id}`)}</span>
            {section.id === 'orders' && pendingCount > 0 ? (
              <span
                aria-label={t('console.orders.pendingBadge', { count: pendingCount })}
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  active ? 'bg-white text-brand-900' : 'bg-accent-100 text-accent-700'
                }`}
              >
                {pendingCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-700 focus:px-4 focus:py-2 focus:font-medium focus:text-white"
      >
        {t('console.a11y.skipToContent')}
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
          <button
            type="button"
            aria-label={t(menuOpen ? 'console.a11y.closeMenu' : 'console.a11y.openMenu')}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-line px-2.5 py-2 text-sm font-medium sm:min-h-11 sm:min-w-11 lg:hidden"
          >
            <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
          </button>
          <Link
            href="/dashboard"
            className="flex min-h-10 min-w-10 items-center justify-center gap-2 sm:justify-start"
          >
            <Image
              src="/brand/logo-mark.png"
              alt={t('console.brand.logoAlt')}
              width={256}
              height={256}
              priority
              className="h-8 w-8 rounded-md bg-white object-contain sm:hidden"
            />
            <Image
              src="/brand/logo-primary.png"
              alt={t('console.brand.logoAlt')}
              width={140}
              height={40}
              priority
              className="hidden h-10 w-auto rounded-md bg-white object-contain sm:block"
            />
            <span className="hidden rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-brand-900 sm:inline">
              {t('console.brand.console')}
            </span>
          </Link>
          <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2 gap-y-1 sm:flex-none sm:gap-3">
            {user.role !== 'admin' ? (
              stores.length > 0 ? (
                <label className="order-last flex w-full min-w-0 items-center gap-2 text-sm sm:order-none sm:w-auto">
                  <span className="hidden text-ink-muted sm:inline">
                    {t('console.shell.storePicker')}
                  </span>
                  <select
                    aria-label={t('console.shell.storePicker')}
                    value={selectedStore?.id ?? ''}
                    onChange={(event) => selectStore(event.target.value)}
                    className="w-full max-w-full min-w-0 rounded-lg border border-line bg-white min-h-10 px-2 py-1.5 font-medium sm:w-auto"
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
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold leading-tight">{user.fullName}</p>
              <p className="text-xs leading-tight text-ink-muted">
                {t(`console.roles.${user.role}`)}
                {membership ? ` · ${t(`console.roles.${membership}`)}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void logout().then(() => router.replace('/login'));
              }}
              className="inline-flex min-h-10 items-center rounded-lg border border-line px-2 py-1.5 text-sm font-medium transition hover:bg-brand-50 sm:px-3"
            >
              {t('console.shell.signOut')}
            </button>
          </div>
        </div>
        {menuOpen ? (
          <div className="border-t border-line px-4 py-3 lg:hidden">{sidebar}</div>
        ) : null}
      </header>
      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 py-6">
        <aside className="hidden w-56 shrink-0 lg:block">
          <div className="sticky top-24 rounded-2xl border border-line bg-surface p-3 shadow-card">
            {sidebar}
          </div>
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 focus:outline-none">
          {storesLoadFailed ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-accent-600/40 bg-accent-50 px-4 py-3 text-sm text-ink"
            >
              <p>{t('console.shell.storesLoadFailed')}</p>
              <button
                type="button"
                onClick={() => void reloadStores()}
                className="inline-flex min-h-10 items-center rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-medium transition hover:bg-brand-50"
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
