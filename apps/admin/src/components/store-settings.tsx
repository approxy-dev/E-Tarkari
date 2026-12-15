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
      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
        <h1 className="text-[26px] font-extrabold tracking-tight">
          {t('console.store.createForbiddenTitle')}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t('console.store.createForbiddenHelp')}
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-block rounded-lg border border-line px-4 py-2.5 font-semibold transition hover:bg-brand-50"
        >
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
    <div className="space-y-6">
      <header>
        <h1 className="text-[26px] font-extrabold tracking-tight">
          {t('console.store.createTitle')}
        </h1>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {t('console.store.createSubtitle')}
        </p>
      </header>
      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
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
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight">
            {t('console.store.settingsTitle')}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {t('console.store.settingsSubtitle', {
              name: pickLocalized(locale, store.nameEn, store.nameNe),
            })}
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
        <p className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted">
          {t('console.store.readOnlyNotice')}
        </p>
      ) : membership === 'manager' ? (
        <p className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted">
          {t('console.store.managerNotice')}
        </p>
      ) : null}

      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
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
        <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
          <ErrorState error={loadError} onRetry={() => void load()} />
        </section>
      ) : config === null ? (
        <LoadingState message={t('console.store.loading')} />
      ) : (
        <>
          <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
            <HoursEditor
              storeId={store.id}
              initial={config.hours}
              readOnly={configReadOnly}
              onSaved={(hours) =>
                setConfig((current) => (current ? { ...current, hours } : current))
              }
            />
          </section>
          <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
            <TiersEditor storeId={store.id} initial={config.tiers} readOnly={configReadOnly} />
          </section>
          <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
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
      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
        <h1 className="text-[26px] font-extrabold tracking-tight">
          {t('console.shell.forbiddenTitle')}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t('console.shell.forbiddenHelp')}
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  if (selectedStore === null) {
    const isOwner = canCreateStore(user.role);
    return (
      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
        <h1 className="text-[26px] font-extrabold tracking-tight">
          {t('console.store.noStoreTitle')}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t(isOwner ? 'console.store.noStoreHelp' : 'console.store.noStoreStaffHelp')}
        </p>
        {isOwner ? (
          <Link
            href="/new-store"
            className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white transition hover:bg-brand-700"
          >
            {t('console.dashboard.createStore')}
          </Link>
        ) : null}
      </section>
    );
  }

  return <StoreSettingsInner key={selectedStore.id} initialStore={selectedStore} />;
}
