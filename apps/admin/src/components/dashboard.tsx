'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { isConsoleRole } from '../lib/auth';
import { canToggleOpen, type Store, type StoreHours } from '../lib/store';
import { AdminDashboardStats, StoreQueueStats } from './dashboard-stats';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { SheetHeader } from './sheet-ui';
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

  const toggleStore = async () => {
    if (store === null) return;
    try {
      const api = getApiClient();
      const updated = store.isOpen
        ? await api.operations.closeStore({ path: { id: store.id } })
        : await api.operations.openStore({ path: { id: store.id } });
      setStoreOverride(updated);
      void reloadStores();
    } catch {
      setHoursFailed(true);
    }
  };

  if (isAdmin) {
    return <AdminDashboardStats userName={user.fullName} />;
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <SheetHeader
        title={
          store ? pickLocalized(locale, store.nameEn, store.nameNe) : t('console.dashboard.title')
        }
        subtitle={t('console.dashboard.welcome', { name: user.fullName })}
        actions={
          store ? (
            <>
              {canToggleOpen(membership) && store.status === 'approved' ? (
                <button
                  type="button"
                  onClick={() => void toggleStore()}
                  className="sheet-btn-secondary"
                >
                  {t(store.isOpen ? 'console.sheet.pauseOrders' : 'console.sheet.resumeOrders')}
                </button>
              ) : null}
              <Link href="/catalog" className="sheet-btn-primary">
                + {t('console.sheet.addProduct')}
              </Link>
            </>
          ) : null
        }
      />

      {ownerWithoutStore ? (
        <section className="console-card px-5 py-10 text-center sm:p-10">
          <span
            aria-hidden="true"
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-7 w-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 10l1.5-5h13L20 10M4 10v10h16V10M9 20v-6h6v6M4 10a2.5 2.5 0 005 0 2.5 2.5 0 005 0 2.5 2.5 0 005 0" />
            </svg>
          </span>
          <h2 className="mt-4 font-display text-xl font-bold">
            {t('console.dashboard.ownerEmptyTitle')}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
            {t('console.dashboard.ownerEmptyHelp')}
          </p>
          <Link href="/new-store" className="sheet-btn-primary mt-5 min-h-11 px-5">
            {t('console.dashboard.createStore')}
          </Link>
        </section>
      ) : store !== null ? (
        <>
          {hoursFailed ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-xl border border-accent-600/30 bg-white px-4 py-3 text-sm text-ink shadow-card"
            >
              <p>{t('console.dashboard.hoursLoadFailed')}</p>
              <button
                type="button"
                onClick={() => void loadHours()}
                className="sheet-btn-secondary shrink-0"
              >
                {t('common.retry')}
              </button>
            </div>
          ) : null}
          {store.status !== 'approved' || !store.isOpen ? (
            <StoreStatusBanner
              store={store}
              hours={hours}
              canToggle={canToggleOpen(membership)}
              onStoreChange={(updated) => {
                setStoreOverride(updated);
                void reloadStores();
              }}
            />
          ) : null}
          <StoreQueueStats storeId={store.id} membership={membership} />
        </>
      ) : (
        <section className="console-card p-6">
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            {t('console.dashboard.staffHelp')}
          </p>
        </section>
      )}

      {user.role === 'store_staff' && store !== null ? (
        <section className="console-card flex flex-wrap items-center gap-4 p-5">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold">
              {t('console.dashboard.staffStartTitle')}
            </h2>
            <p className="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">
              {t('console.dashboard.staffStartHelp')}
            </p>
          </div>
          <Link href="/orders" className="sheet-btn-primary min-h-11 shrink-0 px-5">
            {t('console.dashboard.staffStartOrders')}
          </Link>
        </section>
      ) : null}
    </div>
  );
}
