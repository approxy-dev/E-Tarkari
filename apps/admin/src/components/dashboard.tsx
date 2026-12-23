'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { isConsoleRole } from '../lib/auth';
import { canToggleOpen, type Store, type StoreHours } from '../lib/store';
import { AdminQueueCards } from './admin-queues';
import { AdminDashboardStats, StoreQueueStats } from './dashboard-stats';
import { AdminOpsSummarySection } from './ops-summary';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { StoreStatusBanner } from './store-status';

/**
 * Console dashboard. Admins get the T9.07 work-queue cards; since
 * T9.02 the store side is real:
 * an owner with no store gets the onboarding call to action, and a
 * selected store shows its lifecycle state (pending approval →
 * approved open/closed with the reason) plus the open/close switch,
 * identical to store settings. Hours are fetched so "closed" can say
 * whether it is the switch or the clock.
 */
export function Dashboard() {
  const { locale, t } = useI18n();
  const { user, stores, selectedStore, membership, reloadStores } = useSession();
  const [hours, setHours] = useState<StoreHours | null>(null);
  const [hoursFailed, setHoursFailed] = useState(false);
  const [storeOverride, setStoreOverride] = useState<Store | null>(null);

  const store =
    storeOverride !== null && selectedStore !== null && storeOverride.id === selectedStore.id
      ? storeOverride
      : selectedStore;

  const selectedStoreId = selectedStore?.id ?? null;
  const loadHours = useCallback(async () => {
    if (selectedStoreId === null) return;
    try {
      setHours(await getApiClient().operations.getStoreHours({ path: { id: selectedStoreId } }));
      setHoursFailed(false);
    } catch {
      // Not silent (T9.09): without hours the closed reason can be
      // wrong, so the dashboard says so and offers a retry.
      setHoursFailed(true);
    }
  }, [selectedStoreId]);

  useEffect(() => {
    setStoreOverride(null);
    setHours(null);
    setHoursFailed(false);
    void loadHours();
  }, [loadHours]);

  if (user === null || !isConsoleRole(user.role)) return null;

  const isAdmin = user.role === 'admin';
  const ownerWithoutStore = user.role === 'store_owner' && stores.length === 0;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="console-eyebrow">
            {t(isAdmin ? 'console.shell.adminConsole' : 'console.shell.storeConsole')}
          </p>
          <h1 className="console-page-title mt-0.5 truncate">
            {store && !isAdmin
              ? pickLocalized(locale, store.nameEn, store.nameNe)
              : t('console.dashboard.title')}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {t(isAdmin ? 'console.dashboard.subtitleAdmin' : 'console.dashboard.subtitleStore')}
            {' · '}
            {t('console.dashboard.welcome', { name: user.fullName })}
            {' · '}
            {t('console.dashboard.yourRole', {
              role: membership
                ? `${t(`console.roles.${user.role}`)} (${t(`console.roles.${membership}`)})`
                : t(`console.roles.${user.role}`),
            })}
          </p>
        </div>
        {isAdmin ? (
          <Link
            href="/queues"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.dashboard.viewAllOrders')}
          </Link>
        ) : store ? (
          <div className="flex flex-wrap gap-2">
            <Link
              href="/catalog"
              className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold transition hover:bg-brand-50"
            >
              {t('console.catalog.addProduct')}
            </Link>
            <Link
              href="/orders"
              className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-700"
            >
              {t('console.dashboard.openOrders')}
            </Link>
          </div>
        ) : null}
      </header>

      {ownerWithoutStore ? (
        <section className="console-card p-6">
          <h2 className="text-lg font-bold">{t('console.dashboard.ownerEmptyTitle')}</h2>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t('console.dashboard.ownerEmptyHelp')}
          </p>
          <Link
            href="/new-store"
            className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.dashboard.createStore')}
          </Link>
        </section>
      ) : store !== null ? (
        <>
          {hoursFailed ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-accent-600/40 bg-accent-50 px-4 py-3 text-sm text-ink"
            >
              <p>{t('console.dashboard.hoursLoadFailed')}</p>
              <button
                type="button"
                onClick={() => void loadHours()}
                className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-3 py-1.5 text-sm font-medium transition hover:bg-brand-50"
              >
                {t('common.retry')}
              </button>
            </div>
          ) : null}
          <StoreStatusBanner
            store={store}
            hours={hours}
            canToggle={canToggleOpen(membership)}
            onStoreChange={(updated) => {
              setStoreOverride(updated);
              void reloadStores();
            }}
          />
          <StoreQueueStats storeId={store.id} membership={membership} />
        </>
      ) : isAdmin ? (
        <>
          <AdminDashboardStats />
          <AdminOpsSummarySection />
          <AdminQueueCards heading="dashboard" />
        </>
      ) : (
        <section className="console-card p-6">
          <p className="max-w-prose text-sm text-ink-muted">{t('console.dashboard.staffHelp')}</p>
        </section>
      )}

      {user.role === 'store_staff' && store !== null ? (
        <section className="console-card p-6">
          <h2 className="text-lg font-bold">{t('console.dashboard.staffStartTitle')}</h2>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t('console.dashboard.staffStartHelp')}
          </p>
          <Link
            href="/orders"
            className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.dashboard.staffStartOrders')}
          </Link>
        </section>
      ) : null}

      {!isAdmin ? (
        <section className="rounded-2xl border border-brand-600/30 bg-brand-50 p-5">
          <h2 className="text-lg font-bold">{t('console.dashboard.secureAccount')}</h2>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t('console.dashboard.secureAccountHelp')}
          </p>
          {/* Profile, not /enroll: an already-enrolled account needs
              the rotation proof form, which /enroll cannot collect. */}
          <Link
            href="/profile"
            className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.enroll.title')}
          </Link>
        </section>
      ) : null}
    </div>
  );
}
