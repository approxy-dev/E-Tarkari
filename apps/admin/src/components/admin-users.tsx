'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  USER_ROLES,
  USER_STATUSES,
  userActions,
  validateUserSearch,
  type AdminUserDetail,
  type AdminUserSummary,
  type UserRole,
  type UserStatus,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  canPermanentlyDelete,
  listRiderDeletionRequests,
  listTemporaryDeletedRiders,
  permanentDeleteUser,
  restoreTemporaryDeletedUser,
  temporaryDeleteUser,
  temporaryMoveBlockers,
  type RiderDeletionRequestItem,
  type TemporaryDeletedRider,
} from '../lib/rider-deletion';
import { DeletionBlockerList } from './admin-rider-deletion';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge } from './store-section';

/**
 * User management (T9.07, on T7.01): newest-first search (name /
 * email substring, phone by last digits — answers stay masked),
 * detail with linkage summaries and order counts, temporary
 * deactivate / reactivate with required reason (reversible), and
 * permanent deletion behind the strongest confirm (type the
 * account name + required reason). Riders are two-stage (Boss
 * policy): an active rider can only be moved to Temporary
 * Deleted here — never permanently deleted directly — and a
 * rider already in Temporary Deleted gets Restore / permanent
 * delete (blockers shown) instead. Self and other-admin targets
 * are refused by the API, so no action is offered for them.
 */

const PAGE_SIZE = 20;

type Decision = {
  kind:
    'suspend' | 'reactivate' | 'anonymise' | 'temporary-delete' | 'restore' | 'permanent-delete';
  user: AdminUserSummary;
  temporaryDeleted?: TemporaryDeletedRider;
} | null;

export function AdminUsers() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const { user: self } = useSession();
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'' | UserRole>('');
  const [statusFilter, setStatusFilter] = useState<'' | UserStatus>('');
  const [users, setUsers] = useState<AdminUserSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [detailErrorFor, setDetailErrorFor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deletionRequests, setDeletionRequests] = useState<RiderDeletionRequestItem[]>([]);
  const [temporaryDeleted, setTemporaryDeleted] = useState<TemporaryDeletedRider[]>([]);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.adminListUsers({
        query: {
          limit: PAGE_SIZE,
          ...(query === '' ? {} : { query }),
          ...(roleFilter === '' ? {} : { role: roleFilter }),
          ...(statusFilter === '' ? {} : { status: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setUsers((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [query, roleFilter, statusFilter],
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
    setUsers(null);
    setDecision(null);
    setDetail(null);
    void reload();
  }, [reload]);

  // Two-stage rider deletion context for rider rows. Best-effort:
  // if the endpoints are not live yet the users list still works,
  // and rider rows simply offer the stage-one move.
  const loadDeletionContext = useCallback(async () => {
    const [requests, temporary] = await Promise.all([
      listRiderDeletionRequests('pending').catch(() => []),
      listTemporaryDeletedRiders().catch(() => []),
    ]);
    setDeletionRequests(requests);
    setTemporaryDeleted(temporary);
  }, []);

  useEffect(() => {
    void loadDeletionContext();
  }, [loadDeletionContext]);

  const openDetail = useCallback(
    async (userId: string) => {
      setDetailError(null);
      setDetailErrorFor(null);
      try {
        setDetail(await getApiClient().operations.adminGetUser({ path: { id: userId } }));
      } catch (caught) {
        setDetailError(renderApiError(caught, locale));
        setDetailErrorFor(userId);
      }
    },
    [locale],
  );

  if (!allowed) return panel;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const error = validateUserSearch(searchInput);
    if (error !== null) {
      setSearchError(t(`console.admin.validation.${error}`));
      return;
    }
    setSearchError(null);
    setQuery(searchInput.trim());
  };

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    const name = decision.user.fullName;
    if (decision.kind === 'temporary-delete') {
      await temporaryDeleteUser(decision.user.id, values.reason);
      setSavedMessage(t('console.riderAdmin.moveToTemporaryDeletedSaved', { name }));
    } else if (decision.kind === 'restore') {
      await restoreTemporaryDeletedUser(decision.user.id, values.reason);
      setSavedMessage(t('console.riderAdmin.restoreSaved', { name }));
    } else if (decision.kind === 'permanent-delete') {
      await permanentDeleteUser(decision.user.id, values.reason);
      setSavedMessage(t('console.riderAdmin.permanentDeleteSaved', { name }));
    } else if (decision.kind === 'anonymise') {
      await api.operations.adminAnonymiseUser({
        path: { id: decision.user.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.users.savedAnonymised'));
    } else {
      await api.operations.adminUpdateUserStatus({
        path: { id: decision.user.id },
        body: {
          status: decision.kind === 'suspend' ? 'suspended' : 'active',
          reason: values.reason,
        },
      });
      setSavedMessage(
        t(
          decision.kind === 'suspend'
            ? 'console.admin.users.savedSuspended'
            : 'console.admin.users.savedReactivated',
          { name },
        ),
      );
    }
    setDecision(null);
    setDetail(null);
    await reload();
    await loadDeletionContext();
  };

  const countsLine = (counts: { total: number; open: number; delivered: number }) =>
    t('console.admin.users.countsLine', {
      total: fmt.digits(String(counts.total)),
      open: fmt.digits(String(counts.open)),
      delivered: fmt.digits(String(counts.delivered)),
    });

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.people')}
        title={t('console.admin.users.title')}
        subtitle={t('console.admin.users.subtitle')}
      />
      <form className="flex flex-wrap items-end gap-3" onSubmit={submitSearch} noValidate>
        <Field
          id="user-search"
          label={t('console.admin.users.searchLabel')}
          hint={t('console.admin.users.searchHelp')}
          error={searchError ?? undefined}
        >
          <input
            id="user-search"
            autoComplete="off"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('console.admin.users.searchPlaceholder')}
            aria-invalid={searchError !== null}
            className={`${inputClassName} w-72`}
          />
        </Field>
        <button type="submit" className={secondaryButtonClassName}>
          {t('common.search')}
        </button>
        <FilterSelect
          id="user-role-filter"
          label={t('console.admin.users.roleFilter')}
          value={roleFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...USER_ROLES.map((role) => ({
              value: role,
              label: t(`console.roles.${role}`),
            })),
          ]}
          onChange={(value) => setRoleFilter(value as '' | UserRole)}
        />
        <FilterSelect
          id="user-status-filter"
          label={t('console.admin.users.statusFilter')}
          value={statusFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...USER_STATUSES.map((status) => ({
              value: status,
              label: t(`console.admin.users.userStatus.${status}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as '' | UserStatus)}
        />
      </form>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {users === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {users !== null && users.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-5 text-sm text-ink-muted shadow-card">
          {t('console.admin.users.empty')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(users ?? []).map((account) => {
          const actions = userActions(account, self?.id ?? null);
          const isRider = account.role === 'rider';
          const temporaryRow = isRider
            ? temporaryDeleted.find((rider) => rider.userId === account.id)
            : undefined;
          const pendingRequest = isRider
            ? deletionRequests.find((item) => item.riderUserId === account.id)
            : undefined;
          const moveBlockers =
            pendingRequest === undefined ? [] : temporaryMoveBlockers(pendingRequest.blockers);
          const isDetail = detail !== null && detail.id === account.id;
          return (
            <li key={account.id} className="console-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{account.fullName}</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {t(`console.roles.${account.role}`)}
                    {' · '}
                    {fmt.digits(account.phoneMasked)}
                    {' · '}
                    {account.lastLoginAt !== null
                      ? t('console.admin.users.lastLogin', {
                          time: fmt.timestamp(account.lastLoginAt),
                        })
                      : t('console.admin.users.neverLoggedIn')}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {t('console.admin.common.createdAt', {
                      time: fmt.timestamp(account.createdAt),
                    })}
                  </p>
                </div>
                <StatusBadge
                  tone={
                    temporaryRow !== undefined
                      ? 'danger'
                      : account.status === 'active'
                        ? 'ok'
                        : account.status === 'suspended'
                          ? 'danger'
                          : 'warn'
                  }
                >
                  {temporaryRow !== undefined
                    ? t('console.riderAdmin.tabs.temporaryDeleted')
                    : t(`console.admin.users.userStatus.${account.status}`)}
                </StatusBadge>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <ActionButton
                  label={t(
                    isDetail ? 'console.admin.common.hideDetails' : 'console.admin.common.details',
                  )}
                  onClick={() => {
                    if (isDetail) setDetail(null);
                    else void openDetail(account.id);
                  }}
                />
                {temporaryRow !== undefined ? (
                  <>
                    <ActionButton
                      label={t('console.riderAdmin.restore')}
                      onClick={() =>
                        setDecision({
                          kind: 'restore',
                          user: account,
                          temporaryDeleted: temporaryRow,
                        })
                      }
                    />
                    <ActionButton
                      danger
                      label={t('console.riderAdmin.permanentDelete')}
                      disabled={!canPermanentlyDelete(temporaryRow.blockers)}
                      title={
                        canPermanentlyDelete(temporaryRow.blockers)
                          ? undefined
                          : t('console.riderAdmin.permanentDeleteBlocked')
                      }
                      onClick={() =>
                        setDecision({
                          kind: 'permanent-delete',
                          user: account,
                          temporaryDeleted: temporaryRow,
                        })
                      }
                    />
                  </>
                ) : (
                  <>
                    {actions.statusAction !== null ? (
                      <ActionButton
                        danger={actions.statusAction === 'suspend'}
                        label={t(
                          actions.statusAction === 'suspend'
                            ? 'console.admin.users.suspend'
                            : 'console.admin.users.reactivate',
                        )}
                        onClick={() =>
                          setDecision({
                            kind: actions.statusAction === 'suspend' ? 'suspend' : 'reactivate',
                            user: account,
                          })
                        }
                      />
                    ) : null}
                    {isRider && actions.canAnonymise ? (
                      <ActionButton
                        danger
                        label={t('console.riderAdmin.moveToTemporaryDeleted')}
                        disabled={moveBlockers.length > 0}
                        title={
                          moveBlockers.length > 0
                            ? t('console.riderAdmin.deletionApproveBlocked')
                            : undefined
                        }
                        onClick={() => setDecision({ kind: 'temporary-delete', user: account })}
                      />
                    ) : null}
                    {!isRider && actions.canAnonymise ? (
                      <ActionButton
                        danger
                        label={t('console.admin.users.anonymise')}
                        onClick={() => setDecision({ kind: 'anonymise', user: account })}
                      />
                    ) : null}
                  </>
                )}
              </div>
              {temporaryRow !== undefined ? (
                <>
                  <p className="mt-2 text-sm text-ink-muted">
                    {t('console.riderAdmin.temporaryDeletedNote')}
                  </p>
                  <DeletionBlockerList blockers={temporaryRow.blockers} />
                  {!canPermanentlyDelete(temporaryRow.blockers) ? (
                    <p className="mt-2 text-sm font-medium text-accent-800">
                      {t('console.riderAdmin.permanentDeleteBlocked')}
                    </p>
                  ) : null}
                </>
              ) : pendingRequest !== undefined ? (
                <>
                  <p className="mt-2 text-sm text-ink-muted">
                    {t('console.riderAdmin.deletionPendingNote')}
                  </p>
                  <DeletionBlockerList
                    blockers={moveBlockers}
                    title={t('console.riderAdmin.deletionMoveBlockersTitle')}
                  />
                </>
              ) : null}
              {actions.protectedAccount ? (
                <p className="mt-2 text-sm text-ink-muted">
                  {t('console.admin.users.protectedNote')}
                </p>
              ) : null}

              {decision !== null && decision.user.id === account.id ? (
                <DecisionConfirm
                  title={t(
                    decision.kind === 'anonymise'
                      ? 'console.admin.users.anonymiseTitle'
                      : decision.kind === 'temporary-delete'
                        ? 'console.riderAdmin.moveToTemporaryDeletedTitle'
                        : decision.kind === 'restore'
                          ? 'console.riderAdmin.restoreTitle'
                          : decision.kind === 'permanent-delete'
                            ? 'console.riderAdmin.permanentDeleteTitle'
                            : decision.kind === 'suspend'
                              ? 'console.admin.users.confirmSuspendTitle'
                              : 'console.admin.users.confirmReactivateTitle',
                    { name: account.fullName },
                  )}
                  help={t(
                    decision.kind === 'anonymise'
                      ? 'console.admin.users.anonymiseHelp'
                      : decision.kind === 'temporary-delete'
                        ? 'console.riderAdmin.moveToTemporaryDeletedHelp'
                        : decision.kind === 'restore'
                          ? 'console.riderAdmin.restoreHelp'
                          : decision.kind === 'permanent-delete'
                            ? 'console.riderAdmin.permanentDeleteHelp'
                            : decision.kind === 'suspend'
                              ? 'console.admin.users.confirmSuspendHelp'
                              : 'console.admin.users.confirmReactivateHelp',
                  )}
                  confirmLabel={t(
                    decision.kind === 'anonymise'
                      ? 'console.admin.users.anonymiseConfirm'
                      : decision.kind === 'temporary-delete'
                        ? 'console.riderAdmin.moveToTemporaryDeleted'
                        : decision.kind === 'restore'
                          ? 'console.riderAdmin.restore'
                          : decision.kind === 'permanent-delete'
                            ? 'console.riderAdmin.permanentDelete'
                            : decision.kind === 'suspend'
                              ? 'console.admin.users.suspend'
                              : 'console.admin.users.reactivate',
                  )}
                  danger={decision.kind !== 'reactivate' && decision.kind !== 'restore'}
                  reason={
                    decision.kind === 'temporary-delete' || decision.kind === 'restore'
                      ? 'optional'
                      : 'required'
                  }
                  confirmDisabled={
                    (decision.kind === 'temporary-delete' && moveBlockers.length > 0) ||
                    (decision.kind === 'permanent-delete' &&
                      decision.temporaryDeleted !== undefined &&
                      !canPermanentlyDelete(decision.temporaryDeleted.blockers))
                  }
                  typeToConfirm={
                    decision.kind === 'anonymise' || decision.kind === 'permanent-delete'
                      ? {
                          label: t('console.admin.users.anonymiseTypeLabel', {
                            name: account.fullName,
                          }),
                          expected: account.fullName,
                        }
                      : undefined
                  }
                  onConfirm={decide}
                  onCancel={() => setDecision(null)}
                />
              ) : null}

              {detailErrorFor === account.id && !isDetail ? (
                <div className="mt-4">
                  <ErrorState error={detailError} onRetry={() => void openDetail(account.id)} />
                </div>
              ) : null}
              {isDetail && detail !== null ? (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <h3 className="font-bold">{t('console.admin.users.detailTitle')}</h3>
                  <ErrorState error={detailError} onRetry={() => void openDetail(account.id)} />
                  <DetailRows
                    rows={[
                      {
                        label: t('console.admin.users.email'),
                        value:
                          detail.email !== null
                            ? `${detail.email} (${t(detail.emailVerified ? 'console.admin.users.verified' : 'console.admin.users.notVerified')})`
                            : t('console.admin.users.noEmail'),
                      },
                      {
                        label: t('console.admin.users.phoneMasked'),
                        value: `${fmt.digits(detail.phoneMasked)} (${t(detail.phoneVerified ? 'console.admin.users.verified' : 'console.admin.users.notVerified')})`,
                      },
                      {
                        label: t('console.admin.users.language'),
                        value: detail.preferredLanguage,
                      },
                      {
                        label: t('console.admin.users.walletBalance'),
                        value: fmt.money(detail.walletBalance),
                      },
                      {
                        label: `${t('console.admin.users.orderCounts')} — ${t('console.admin.users.asCustomer')}`,
                        value: countsLine(detail.orderCounts.asCustomer),
                      },
                      {
                        label: `${t('console.admin.users.orderCounts')} — ${t('console.admin.users.asStore')}`,
                        value: countsLine(detail.orderCounts.asStore),
                      },
                      {
                        label: `${t('console.admin.users.orderCounts')} — ${t('console.admin.users.asRider')}`,
                        value: countsLine(detail.orderCounts.asRider),
                      },
                    ]}
                  />
                  {detail.stores.length > 0 ? (
                    <div>
                      <h4 className="text-sm font-bold">{t('console.admin.users.storesTitle')}</h4>
                      <ul className="mt-1 space-y-1 text-sm">
                        {detail.stores.map((store) => (
                          <li key={store.id}>
                            {pickLocalized(locale, store.nameEn, store.nameNe)}
                            {' · '}
                            {t(`console.admin.stores.status.${store.status}`)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {detail.staffOf.length > 0 ? (
                    <div>
                      <h4 className="text-sm font-bold">{t('console.admin.users.staffOfTitle')}</h4>
                      <ul className="mt-1 space-y-1 text-sm">
                        {detail.staffOf.map((link) => (
                          <li key={link.storeId}>
                            {pickLocalized(locale, link.storeNameEn, link.storeNameNe)}
                            {' · '}
                            {t(`console.roles.${link.role}`)}
                            {' · '}
                            {t(`console.admin.stores.status.${link.storeStatus}`)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {detail.rider !== null ? (
                    <div>
                      <h4 className="text-sm font-bold">{t('console.admin.users.riderTitle')}</h4>
                      <p className="mt-1 text-sm">
                        {t(`console.admin.kyc.kycStatus.${detail.rider.kycStatus}`)}
                        {' · '}
                        {t(`console.admin.kyc.vehicleType.${detail.rider.vehicleType}`)}
                        {' · '}
                        {t('console.admin.kyc.deliveries', {
                          count: fmt.digits(String(detail.rider.totalDeliveries)),
                        })}
                      </p>
                    </div>
                  ) : null}
                </div>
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
