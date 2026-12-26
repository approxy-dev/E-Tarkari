'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import {
  STORE_STATUSES,
  normalizeCommissionInput,
  optionalReasonBody,
  storeActionReasonRequired,
  storeActions,
  type AdminStore,
  type StoreAction,
  type StoreStatus,
  maskPhone,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import {
  ActionButton,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Store approval (T9.07, on T3.10): oldest-first list by status
 * (pending is the approval queue), lifecycle decisions with the
 * reason rules the API enforces (suspend/close required, approve
 * optional), and commission editing. There is no separate reject
 * endpoint — closing a pending store is the rejected application,
 * and the copy says so. Commission applies to future settlements.
 */

const PAGE_SIZE = 20;

const STATUS_TONES: Record<StoreStatus, 'ok' | 'warn' | 'danger' | 'muted'> = {
  pending: 'warn',
  approved: 'ok',
  suspended: 'danger',
  closed: 'muted',
};

type Decision = { action: StoreAction; store: AdminStore } | null;

function actionLabelKey(action: StoreAction, status: StoreStatus): string {
  if (action === 'approve') {
    if (status === 'suspended') return 'console.admin.stores.reinstate';
    if (status === 'closed') return 'console.admin.stores.reopen';
    return 'console.admin.stores.approve';
  }
  if (action === 'suspend') return 'console.admin.stores.suspend';
  return status === 'pending'
    ? 'console.admin.stores.rejectApplication'
    : 'console.admin.stores.close';
}

function confirmKeys(action: StoreAction, status: StoreStatus): { title: string; help: string } {
  if (action === 'approve') {
    if (status === 'suspended')
      return {
        title: 'console.admin.stores.confirmReinstateTitle',
        help: 'console.admin.stores.confirmReinstateHelp',
      };
    if (status === 'closed')
      return {
        title: 'console.admin.stores.confirmReopenTitle',
        help: 'console.admin.stores.confirmReopenHelp',
      };
    return {
      title: 'console.admin.stores.confirmApproveTitle',
      help: 'console.admin.stores.confirmApproveHelp',
    };
  }
  if (action === 'suspend')
    return {
      title: 'console.admin.stores.confirmSuspendTitle',
      help: 'console.admin.stores.confirmSuspendHelp',
    };
  return status === 'pending'
    ? {
        title: 'console.admin.stores.confirmRejectTitle',
        help: 'console.admin.stores.confirmRejectHelp',
      }
    : {
        title: 'console.admin.stores.confirmCloseTitle',
        help: 'console.admin.stores.confirmCloseHelp',
      };
}

function CommissionEditor({
  store,
  onSaved,
}: {
  store: AdminStore;
  onSaved: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [value, setValue] = useState(store.commissionRate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const name = pickLocalized(locale, store.nameEn, store.nameNe);

  const save = async () => {
    const normalized = normalizeCommissionInput(value);
    if (normalized === null) {
      setFieldError(t('console.admin.validation.commissionInvalid'));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.adminUpdateStoreCommission({
        path: { id: store.id },
        body: { commissionRate: normalized },
      });
      await onSaved(t('console.admin.stores.savedCommission', { name }));
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-2">
      <ErrorBanner error={error} />
      <div className="flex flex-wrap items-end gap-2">
        <Field
          id={`commission-${store.id}`}
          label={t('console.admin.stores.commission')}
          error={fieldError ?? undefined}
        >
          <input
            id={`commission-${store.id}`}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-invalid={fieldError !== null}
            className={`${inputClassName} w-32`}
          />
        </Field>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className={secondaryButtonClassName}
        >
          {t(busy ? 'console.admin.common.working' : 'console.admin.stores.commissionSave')}
        </button>
      </div>
    </div>
  );
}

export function AdminStores() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [statusFilter, setStatusFilter] = useState<'' | StoreStatus>('pending');
  const [stores, setStores] = useState<AdminStore[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminStores({
        query: {
          limit: PAGE_SIZE,
          ...(statusFilter === '' ? {} : { status: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setStores((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [statusFilter],
  );

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      await load();
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [load, locale]);

  useEffect(() => {
    setStores(null);
    setDecision(null);
    void reload();
  }, [reload]);

  if (!allowed) return panel;

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const { action, store } = decision;
    const name = pickLocalized(locale, store.nameEn, store.nameNe);
    const api = getApiClient();
    if (action === 'approve') {
      await api.operations.adminApproveStore({
        path: { id: store.id },
        body: optionalReasonBody(values.reason),
      });
      setSavedMessage(t('console.admin.stores.savedApproved', { name }));
    } else if (action === 'suspend') {
      await api.operations.adminSuspendStore({
        path: { id: store.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.stores.savedSuspended', { name }));
    } else {
      await api.operations.adminCloseStore({
        path: { id: store.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.stores.savedClosed', { name }));
    }
    setDecision(null);
    await reload();
  };

  return (
    <div className="space-y-5">
      <h1 className="console-page-title">{t('console.admin.stores.title')}</h1>
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect
          id="store-status-filter"
          label={t('console.admin.stores.statusFilter')}
          value={statusFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...STORE_STATUSES.map((status) => ({
              value: status,
              label: t(`console.admin.stores.status.${status}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as '' | StoreStatus)}
        />
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {stores === null && loadError === null ? (
        <LoadingState message={t('console.admin.common.loading')} />
      ) : null}
      {stores !== null && stores.length === 0 ? (
        <EmptyState>{t('console.admin.stores.empty')}</EmptyState>
      ) : null}
      <ul className="space-y-3">
        {(stores ?? []).map((store) => {
          const name = pickLocalized(locale, store.nameEn, store.nameNe);
          return (
            <li key={store.id} className="console-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words font-bold">{name}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.admin.stores.owner')}: {store.owner.fullName}
                    </span>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {fmt.digits(maskPhone(store.owner.phone))}
                    </span>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {store.productCount === 1
                        ? t('console.admin.stores.productsOne')
                        : t('console.admin.stores.products', {
                            count: fmt.digits(String(store.productCount)),
                          })}
                    </span>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.admin.stores.staff', {
                        count: fmt.digits(String(store.staffCount)),
                      })}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={STATUS_TONES[store.status]}>
                    {t(`console.admin.stores.status.${store.status}`)}
                  </StatusBadge>
                  <StatusBadge tone={store.isOpen ? 'ok' : 'muted'}>
                    {t(
                      store.isOpen
                        ? 'console.admin.stores.switchOpen'
                        : 'console.admin.stores.switchClosed',
                    )}
                  </StatusBadge>
                </div>
              </div>
              <div className="mt-3">
                <DetailRows
                  rows={[
                    { label: t('console.admin.stores.slug'), value: store.slug },
                    {
                      label: t('console.admin.stores.address'),
                      value: pickLocalized(locale, store.addressText, store.addressTextNe),
                    },
                    ...(store.registrationNumber !== null
                      ? [
                          {
                            label: t('console.admin.stores.registration'),
                            value: fmt.digits(store.registrationNumber),
                          },
                        ]
                      : []),
                    {
                      label: t('console.admin.stores.commission'),
                      value: fmt.digits(store.commissionRate),
                    },
                    {
                      label: t('console.admin.common.status'),
                      value: t('console.admin.stores.rating', {
                        rating: fmt.digits(store.ratingAvg),
                        count: fmt.digits(String(store.ratingCount)),
                      }),
                    },
                    {
                      label: t('console.admin.common.createdAt', {
                        time: fmt.timestamp(store.createdAt),
                      }),
                      value:
                        store.approvedAt !== null
                          ? t('console.admin.stores.approvedAt', {
                              time: fmt.timestamp(store.approvedAt),
                            })
                          : t('console.admin.stores.neverApproved'),
                    },
                  ]}
                />
              </div>
              <CommissionEditor
                key={`${store.id}-${store.commissionRate}`}
                store={store}
                onSaved={async (message) => {
                  setSavedMessage(message);
                  await reload();
                }}
              />
              <div className="mt-4 flex flex-wrap gap-2">
                {storeActions(store.status).map((action) => (
                  <ActionButton
                    key={action}
                    danger={action !== 'approve'}
                    label={t(actionLabelKey(action, store.status))}
                    onClick={() => setDecision({ action, store })}
                  />
                ))}
              </div>
              {decision !== null && decision.store.id === store.id ? (
                <DecisionConfirm
                  title={t(confirmKeys(decision.action, store.status).title, { name })}
                  help={t(confirmKeys(decision.action, store.status).help)}
                  confirmLabel={t(actionLabelKey(decision.action, store.status))}
                  danger={decision.action !== 'approve'}
                  reason={storeActionReasonRequired(decision.action) ? 'required' : 'optional'}
                  onConfirm={decide}
                  onCancel={() => setDecision(null)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <LoadMoreButton
        nextCursor={nextCursor}
        loading={loadingMore}
        onLoadMore={() => {
          if (nextCursor === null) return;
          setLoadingMore(true);
          void load(nextCursor)
            .catch((caught: unknown) => setLoadError(renderApiError(caught, locale)))
            .finally(() => setLoadingMore(false));
        }}
      />
    </div>
  );
}
