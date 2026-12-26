'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { isConsoleRole } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { canAccessSection, sectionById } from '../lib/nav';
import {
  buildCreateStoreBody,
  buildUpdateStoreBody,
  canCreateStore,
  canEditConfig,
  canEditProfile,
  canToggleOpen,
  emptyStoreDraft,
  storeDraftFrom,
  type DeliveryTier,
  type DeliveryZone,
  type Store,
  type StoreDraft,
  type StoreHours,
} from '../lib/store';
import { secondaryButtonClassName } from './auth-shell';
import { ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import {
  HoursEditor,
  TiersEditor,
  ZonesEditor,
  fetchAllTiers,
  fetchAllZones,
} from './store-config';
import { StoreForm } from './store-form';
import { StoreStatusBanner } from './store-status';

/**
 * Store onboarding + settings screens (T9.02).
 *
 * `/new-store` is owner-only (the API's create role); a staff account
 * typing the URL gets the explanation, not a form that 403s. After
 * creation the store is selected in the picker and the owner lands on
 * settings, where the pending-approval banner explains the state and
 * the hours/tiers/zones editors are already usable.
 *
 * `/store-settings` edits the picker's selected store: profile
 * (owner-only write), hours/tiers/zones (owner/manager write), and
 * the open/close switch (any staff). Plain staff see everything
 * read-only. Switching stores in the header remounts the editors
 * (`key` on the store id) so no draft leaks across stores.
 */

export function StoreOnboarding() {
  const { t } = useI18n();
  const { user, reloadStores, selectStore } = useSession();
  const router = useRouter();
  if (user === null || !isConsoleRole(user.role)) return null;

  if (!canCreateStore(user.role)) {
    return (
      <section className="console-card p-4 sm:p-6">
        <h1 className="console-page-title">{t('console.store.createForbiddenTitle')}</h1>
        <Link href="/dashboard" className="sheet-btn-secondary mt-4 min-h-11">
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  const initial = { ...emptyStoreDraft(), phone: user.phone };
  const submit = async (draft: StoreDraft) => {
    const created = await getApiClient().operations.createStore({
      body: buildCreateStoreBody(draft),
    });
    await reloadStores();
    selectStore(created.id);
    router.replace('/store-settings');
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="console-page-title">{t('console.store.createTitle')}</h1>
      </header>
      <section className="console-card p-4 sm:p-6">
        <StoreForm
          mode="create"
          initial={initial}
          store={null}
          readOnly={false}
          onSubmit={submit}
        />
      </section>
    </div>
  );
}

interface StoreConfigData {
  hours: StoreHours;
  tiers: DeliveryTier[];
  zones: DeliveryZone[];
}

function StoreSettingsInner({ initialStore }: { initialStore: Store }) {
  const { locale, t } = useI18n();
  const { user, membership, reloadStores } = useSession();
  const [store, setStore] = useState<Store>(initialStore);
  const [config, setConfig] = useState<StoreConfigData | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const api = getApiClient();
      const [hours, tiers, zones] = await Promise.all([
        api.operations.getStoreHours({ path: { id: initialStore.id } }),
        fetchAllTiers(initialStore.id),
        fetchAllZones(initialStore.id),
      ]);
      setConfig({ hours, tiers, zones });
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [initialStore.id, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const onStoreChange = (updated: Store) => {
    setStore(updated);
    void reloadStores();
  };

  const saveProfile = async (draft: StoreDraft) => {
    const updated = await getApiClient().operations.updateStore({
      path: { id: store.id },
      body: buildUpdateStoreBody(draft, store),
    });
    onStoreChange(updated);
  };

  const profileReadOnly = !canEditProfile(membership);
  const configReadOnly = !canEditConfig(membership);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="console-page-title">{t('console.store.settingsTitle')}</h1>
          <p className="mt-2">
            <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
              {pickLocalized(locale, store.nameEn, store.nameNe)}
            </span>
          </p>
        </div>
        {user !== null && isConsoleRole(user.role) && canCreateStore(user.role) ? (
          <Link href="/new-store" className={secondaryButtonClassName}>
            {t('console.store.createAnother')}
          </Link>
        ) : null}
      </header>

      <StoreStatusBanner
        store={store}
        hours={config?.hours ?? null}
        canToggle={canToggleOpen(membership)}
        onStoreChange={onStoreChange}
      />

      {membership === 'staff' ? (
        <p className="rounded-[18px] border border-line bg-brand-cream px-4 py-3 text-sm font-medium text-ink-muted">
          {t('console.store.readOnlyNotice')}
        </p>
      ) : membership === 'manager' ? (
        <p className="rounded-[18px] border border-line bg-brand-cream px-4 py-3 text-sm font-medium text-ink-muted">
          {t('console.store.managerNotice')}
        </p>
      ) : null}

      <section className="console-card p-4 sm:p-6">
        <StoreForm
          key={store.id}
          mode="edit"
          initial={storeDraftFrom(store)}
          store={store}
          readOnly={profileReadOnly}
          onSubmit={saveProfile}
        />
      </section>

      {loadError !== null ? (
        <section className="console-card p-4 sm:p-6">
          <ErrorState error={loadError} onRetry={() => void load()} />
        </section>
      ) : config === null ? (
        <LoadingState message={t('console.store.loading')} />
      ) : (
        <>
          <section className="console-card p-4 sm:p-6">
            <HoursEditor
              storeId={store.id}
              initial={config.hours}
              readOnly={configReadOnly}
              onSaved={(hours) =>
                setConfig((current) => (current ? { ...current, hours } : current))
              }
            />
          </section>
          <section className="console-card p-4 sm:p-6">
            <TiersEditor storeId={store.id} initial={config.tiers} readOnly={configReadOnly} />
          </section>
          <section className="console-card p-4 sm:p-6">
            <ZonesEditor storeId={store.id} initial={config.zones} readOnly={configReadOnly} />
          </section>
        </>
      )}
    </div>
  );
}

export function StoreSettings() {
  const { t } = useI18n();
  const { user, selectedStore, membership } = useSession();
  if (user === null || !isConsoleRole(user.role)) return null;

  const section = sectionById('store-settings');
  if (section === null || !canAccessSection(section, user.role, membership)) {
    return (
      <section className="console-card p-4 sm:p-6">
        <h1 className="console-page-title">{t('console.shell.forbiddenTitle')}</h1>
        <Link href="/dashboard" className="mt-4 sheet-btn-primary min-h-11">
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  if (selectedStore === null) {
    const isOwner = canCreateStore(user.role);
    return (
      <section className="console-card p-4 sm:p-6">
        <h1 className="console-page-title">{t('console.store.noStoreTitle')}</h1>
        {isOwner ? (
          <Link href="/new-store" className="mt-4 sheet-btn-primary min-h-11">
            {t('console.dashboard.createStore')}
          </Link>
        ) : null}
      </section>
    );
  }

  return <StoreSettingsInner key={selectedStore.id} initialStore={selectedStore} />;
}
