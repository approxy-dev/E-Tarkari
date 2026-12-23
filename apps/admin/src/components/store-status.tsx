'use client';

import { useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { storeOpenState, type Store, type StoreHours, type StoreOpenState } from '../lib/store';
import { ErrorBanner, secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * Store lifecycle banner + open/close switch (T9.02), shared by the
 * dashboard and store settings so the closed reason reads identically
 * in both: pending approval, rejected application, suspended,
 * admin-closed, switched off by the store, or outside today's hours.
 * The switch itself is any-staff (T3.03) and only renders for an
 * approved store — opening a pending/suspended store is a 409 the UI
 * should never invite.
 */
const STATE_STYLES: Record<StoreOpenState, string> = {
  open: 'border-brand-600/40 bg-brand-50',
  pending: 'border-accent-500/50 bg-accent-50',
  outsideHours: 'border-accent-500/50 bg-accent-50',
  toggleOff: 'border-line bg-surface-muted',
  rejected: 'border-danger-600/40 bg-danger-50',
  suspended: 'border-danger-600/40 bg-danger-50',
  closedByAdmin: 'border-danger-600/40 bg-danger-50',
};

export function StoreStatusBanner({
  store,
  hours,
  canToggle,
  onStoreChange,
}: {
  store: Store;
  hours: StoreHours | null;
  canToggle: boolean;
  onStoreChange: (store: Store) => void;
}) {
  const { locale, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const state = storeOpenState(store, hours);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      const api = getApiClient();
      const updated = store.isOpen
        ? await api.operations.closeStore({ path: { id: store.id } })
        : await api.operations.openStore({ path: { id: store.id } });
      onStoreChange(updated);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-live="polite" className={`rounded-2xl border p-5 ${STATE_STYLES[state]}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{t(`console.store.status.${state}Title`)}</h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            {t(`console.store.status.${state}Help`)}
          </p>
        </div>
        {canToggle && store.status === 'approved' ? (
          <div className="text-right">
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggle()}
              className={
                store.isOpen
                  ? secondaryButtonClassName
                  : 'inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60'
              }
            >
              {t(
                busy
                  ? store.isOpen
                    ? 'console.store.status.closing'
                    : 'console.store.status.opening'
                  : store.isOpen
                    ? 'console.store.status.closeStore'
                    : 'console.store.status.openStore',
              )}
            </button>
            <p className="mt-1 max-w-56 text-xs text-ink-muted">
              {t('console.store.status.toggleHelp')}
            </p>
          </div>
        ) : null}
      </div>
      {error !== null ? (
        <div className="mt-3">
          <ErrorBanner error={error} />
        </div>
      ) : null}
    </section>
  );
}
