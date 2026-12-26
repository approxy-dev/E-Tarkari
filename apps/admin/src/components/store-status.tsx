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
  pending: 'border-line bg-brand-cream',
  outsideHours: 'border-line bg-brand-cream',
  toggleOff: 'border-line bg-brand-cream',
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
    <section
      aria-live="polite"
      className={`rounded-[18px] border p-4 sm:p-5 ${STATE_STYLES[state]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{t(`console.store.status.${state}Title`)}</h2>
        </div>
        {canToggle && store.status === 'approved' ? (
          <div className="text-right">
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggle()}
              className={store.isOpen ? secondaryButtonClassName : 'sheet-btn-primary min-h-11'}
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
