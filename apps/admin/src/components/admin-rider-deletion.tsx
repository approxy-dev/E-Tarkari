'use client';

import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  approveRiderDeletionRequest,
  canApproveDeletionRequest,
  canPermanentlyDelete,
  listRiderDeletionRequests,
  listTemporaryDeletedRiders,
  permanentDeleteUser,
  permanentOnlyBlockers,
  rejectRiderDeletionRequest,
  restoreTemporaryDeletedUser,
  riderIsWorking,
  temporaryDeleteUser,
  temporaryMoveBlockers,
  KNOWN_BLOCKER_CODES,
  type DeletionBlocker,
  type RiderAdmin360Like,
  type RiderDeletionRequestItem,
  type TemporaryDeletedRider,
} from '../lib/rider-deletion';
import { ActionButton, DecisionConfirm } from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { EmptyState, ErrorState, LoadingState } from './states';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Rider two-stage deletion surfaces (Boss policy, 2026-12-26).
 *
 * Stage one — Temporary Deleted: riders request deletion here
 * (they can never self-delete), an admin approves to move them
 * to Temporary Deleted, or moves an active rider directly from
 * the rider detail / users list. There they get no rides,
 * assignments or packages, and an admin can Restore them. A
 * working/active/reserved rider cannot be moved.
 *
 * Stage two — permanent deletion exists ONLY in the Temporary
 * Deleted section, blocked while COD cash remains with the
 * rider, the rider is working, or earnings/payouts are unpaid.
 * No active-rider surface offers a direct permanent delete.
 *
 * Temporary deactivation (suspend/reactivate) is the separate
 * reversible stopgap, labelled as such everywhere.
 */

/** Server-named blockers, localised by code, prose verbatim. */
export function DeletionBlockerList({
  blockers,
}: {
  blockers: readonly DeletionBlocker[];
  title?: string;
}) {
  const { t } = useI18n();
  if (blockers.length === 0) return null;
  const seen = new Set<string>();
  const labels = blockers
    .map((blocker) => ({
      code: blocker.code,
      label:
        blocker.code !== null && KNOWN_BLOCKER_CODES.has(blocker.code)
          ? t(`console.riderAdmin.deletionBlocker.${blocker.code}`)
          : (blocker.message ?? blocker.code ?? ''),
    }))
    .filter(({ label }) => label !== '' && !seen.has(label) && seen.add(label));
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {labels.map(({ code, label }) => (
        <MetaChip key={label} tone={code === 'cod_remaining' ? 'cod' : 'danger'}>
          {label}
        </MetaChip>
      ))}
    </div>
  );
}

type RequestDecision = { kind: 'approve' | 'reject'; item: RiderDeletionRequestItem } | null;

/** Pending rider deletion requests: approve → Temporary Deleted, or reject. */
export function RiderDeletionRequestsSection() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [items, setItems] = useState<RiderDeletionRequestItem[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [decision, setDecision] = useState<RequestDecision>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await listRiderDeletionRequests('pending'));
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold">{t('console.riderAdmin.deletionTitle')}</h2>
      </div>
      <SavedNote show={saved !== null} message={saved ?? ''} />
      <ErrorState error={error} onRetry={() => void load()} />
      {items === null ? (
        error === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState>{t('console.riderAdmin.deletionEmpty')}</EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const moveBlockers = temporaryMoveBlockers(item.blockers);
            const laterBlockers = permanentOnlyBlockers(item.blockers);
            const approvable = canApproveDeletionRequest(item.blockers);
            return (
              <li
                key={item.id}
                className="rounded-[18px] border border-line bg-surface shadow-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-bold">{item.riderName}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <MetaChip>{fmt.digits(item.phone)}</MetaChip>
                    </div>
                  </div>
                  <StatusBadge tone="warn">
                    {t('console.riderAdmin.deletionStatus.pending')}
                  </StatusBadge>
                </div>
                <DeletionBlockerList blockers={[...moveBlockers, ...laterBlockers]} />
                <div className="mt-4 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.riderAdmin.deletionApprove')}
                    disabled={!approvable}
                    title={approvable ? undefined : t('console.riderAdmin.deletionApproveBlocked')}
                    onClick={() => setDecision({ kind: 'approve', item })}
                  />
                  <ActionButton
                    danger
                    label={t('console.riderAdmin.deletionReject')}
                    onClick={() => setDecision({ kind: 'reject', item })}
                  />
                </div>
                {decision !== null && decision.item.id === item.id ? (
                  <DecisionConfirm
                    title={t(
                      decision.kind === 'approve'
                        ? 'console.riderAdmin.deletionApproveTitle'
                        : 'console.riderAdmin.deletionRejectTitle',
                      { name: item.riderName },
                    )}
                    help={t(
                      decision.kind === 'approve'
                        ? 'console.riderAdmin.deletionApproveHelp'
                        : 'console.riderAdmin.deletionRejectHelp',
                    )}
                    confirmLabel={t(
                      decision.kind === 'approve'
                        ? 'console.riderAdmin.deletionApprove'
                        : 'console.riderAdmin.deletionReject',
                    )}
                    danger={decision.kind === 'reject'}
                    reason={decision.kind === 'reject' ? 'required' : 'none'}
                    confirmDisabled={decision.kind === 'approve' && !approvable}
                    onCancel={() => setDecision(null)}
                    onConfirm={async ({ reason }) => {
                      if (decision.kind === 'approve') {
                        await approveRiderDeletionRequest(item.id);
                        setSaved(t('console.riderAdmin.deletionSavedApproved'));
                      } else {
                        await rejectRiderDeletionRequest(item.id, reason);
                        setSaved(t('console.riderAdmin.deletionSavedRejected'));
                      }
                      setDecision(null);
                      await load();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type TemporaryDecision = { kind: 'restore' | 'permanent'; rider: TemporaryDeletedRider } | null;

/**
 * Temporary Deleted section: Restore, and the ONLY permanent
 * delete in the console for riders (blockers shown + disabling).
 */
export function TemporaryDeletedRidersSection() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [items, setItems] = useState<TemporaryDeletedRider[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [decision, setDecision] = useState<TemporaryDecision>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await listTemporaryDeletedRiders());
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold">{t('console.riderAdmin.temporaryDeletedTitle')}</h2>
      </div>
      <SavedNote show={saved !== null} message={saved ?? ''} />
      <ErrorState error={error} onRetry={() => void load()} />
      {items === null ? (
        error === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState>{t('console.riderAdmin.temporaryDeletedEmpty')}</EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((rider) => {
            const deletable = canPermanentlyDelete(rider.blockers);
            return (
              <li
                key={rider.id}
                className="rounded-[18px] border border-line bg-surface shadow-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-bold">{rider.fullName}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <MetaChip>{fmt.digits(rider.phone)}</MetaChip>
                    </div>
                  </div>
                  <StatusBadge tone="danger">
                    {t('console.riderAdmin.tabs.temporaryDeleted')}
                  </StatusBadge>
                </div>
                <DeletionBlockerList blockers={rider.blockers} />
                <div className="mt-4 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.riderAdmin.restore')}
                    onClick={() => setDecision({ kind: 'restore', rider })}
                  />
                  <ActionButton
                    danger
                    label={t('console.riderAdmin.permanentDelete')}
                    disabled={!deletable}
                    title={deletable ? undefined : t('console.riderAdmin.permanentDeleteBlocked')}
                    onClick={() => setDecision({ kind: 'permanent', rider })}
                  />
                </div>
                {decision !== null && decision.rider.id === rider.id ? (
                  <DecisionConfirm
                    title={t(
                      decision.kind === 'restore'
                        ? 'console.riderAdmin.restoreTitle'
                        : 'console.riderAdmin.permanentDeleteTitle',
                      { name: rider.fullName },
                    )}
                    help={t(
                      decision.kind === 'restore'
                        ? 'console.riderAdmin.restoreHelp'
                        : 'console.riderAdmin.permanentDeleteHelp',
                    )}
                    confirmLabel={t(
                      decision.kind === 'restore'
                        ? 'console.riderAdmin.restore'
                        : 'console.riderAdmin.permanentDelete',
                    )}
                    danger={decision.kind === 'permanent'}
                    reason={decision.kind === 'permanent' ? 'required' : 'optional'}
                    typeToConfirm={
                      decision.kind === 'permanent'
                        ? {
                            label: t('console.admin.users.anonymiseTypeLabel', {
                              name: rider.fullName,
                            }),
                            expected: rider.fullName,
                          }
                        : undefined
                    }
                    confirmDisabled={decision.kind === 'permanent' && !deletable}
                    onCancel={() => setDecision(null)}
                    onConfirm={async ({ reason }) => {
                      if (decision.kind === 'restore') {
                        await restoreTemporaryDeletedUser(rider.userId, reason);
                        setSaved(t('console.riderAdmin.restoreSaved', { name: rider.fullName }));
                      } else {
                        await permanentDeleteUser(rider.userId, reason);
                        setSaved(
                          t('console.riderAdmin.permanentDeleteSaved', {
                            name: rider.fullName,
                          }),
                        );
                      }
                      setDecision(null);
                      await load();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type AccountDecision = 'deactivate' | 'reactivate' | 'temporary-delete' | null;

/**
 * Account actions on an ACTIVE rider (Rider Admin detail):
 * temporary deactivate/reactivate (reversible) and Move to
 * Temporary Deleted (stage one, disabled while online/working/
 * reserved). Deliberately no permanent delete here.
 */
export function RiderAccountActions({
  rider,
  onMovedToTemporaryDeleted,
}: {
  rider: RiderAdmin360Like;
  onMovedToTemporaryDeleted: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [accountStatus, setAccountStatus] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [decision, setDecision] = useState<AccountDecision>(null);

  const loadStatus = useCallback(async () => {
    setStatusError(null);
    try {
      const detail = await getApiClient().operations.adminGetUser({
        path: { id: rider.userId },
      });
      setAccountStatus(detail.status);
    } catch (caught) {
      setStatusError(renderApiError(caught, locale));
    }
  }, [locale, rider.userId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const working = riderIsWorking(rider);
  const codHeld = Number(rider.codHeld) > 0;
  const suspended = accountStatus === 'suspended';

  return (
    <section className="rounded-[18px] border border-line bg-surface shadow-card space-y-3 p-5">
      <h3 className="console-section-title">{t('console.riderAdmin.accountActionsTitle')}</h3>
      {accountStatus !== null ? (
        <div className="flex flex-wrap gap-1.5">
          <MetaChip tone={suspended ? 'danger' : 'ok'}>
            {t('console.riderAdmin.accountStatusLabel')}:{' '}
            {t(`console.admin.users.userStatus.${accountStatus}`)}
          </MetaChip>
          <MetaChip tone="cod">
            {t('console.riderAdmin.col.codHeld')}: {fmt.money(rider.codHeld)}
          </MetaChip>
        </div>
      ) : null}
      <SavedNote show={saved !== null} message={saved ?? ''} />
      <ErrorState error={statusError} onRetry={() => void loadStatus()} />
      <div className="flex flex-wrap gap-2">
        {accountStatus !== null ? (
          <ActionButton
            danger={!suspended}
            label={t(
              suspended
                ? 'console.admin.users.reactivate'
                : 'console.riderAdmin.temporaryDeactivate',
            )}
            onClick={() => setDecision(suspended ? 'reactivate' : 'deactivate')}
          />
        ) : null}
        <ActionButton
          danger
          label={t('console.riderAdmin.moveToTemporaryDeleted')}
          disabled={working}
          title={working ? t('console.riderAdmin.moveToTemporaryDeletedBlockedWorking') : undefined}
          onClick={() => setDecision('temporary-delete')}
        />
      </div>
      {working || codHeld ? (
        <div className="flex flex-wrap gap-2">
          {working ? (
            <MetaChip tone="danger">{t('console.riderAdmin.deletionBlocker.working')}</MetaChip>
          ) : null}
          {codHeld ? (
            <MetaChip tone="cod">
              {t('console.riderAdmin.deletionBlocker.cod_remaining')} · {fmt.money(rider.codHeld)}
            </MetaChip>
          ) : null}
        </div>
      ) : null}
      {decision === 'deactivate' || decision === 'reactivate' ? (
        <DecisionConfirm
          title={t(
            decision === 'deactivate'
              ? 'console.riderAdmin.temporaryDeactivateTitle'
              : 'console.admin.users.confirmReactivateTitle',
            { name: rider.fullName },
          )}
          help={t(
            decision === 'deactivate'
              ? 'console.riderAdmin.temporaryDeactivateHelp'
              : 'console.admin.users.confirmReactivateHelp',
          )}
          confirmLabel={t(
            decision === 'deactivate'
              ? 'console.riderAdmin.temporaryDeactivate'
              : 'console.admin.users.reactivate',
          )}
          danger={decision === 'deactivate'}
          reason="required"
          onCancel={() => setDecision(null)}
          onConfirm={async ({ reason }) => {
            await getApiClient().operations.adminUpdateUserStatus({
              path: { id: rider.userId },
              body: {
                status: decision === 'deactivate' ? 'suspended' : 'active',
                reason,
              },
            });
            setSaved(
              t(
                decision === 'deactivate'
                  ? 'console.riderAdmin.temporaryDeactivateSaved'
                  : 'console.riderAdmin.reactivateSaved',
                { name: rider.fullName },
              ),
            );
            setDecision(null);
            await loadStatus();
          }}
        />
      ) : null}
      {decision === 'temporary-delete' ? (
        <DecisionConfirm
          title={t('console.riderAdmin.moveToTemporaryDeletedTitle', { name: rider.fullName })}
          help={t('console.riderAdmin.moveToTemporaryDeletedHelp')}
          confirmLabel={t('console.riderAdmin.moveToTemporaryDeleted')}
          danger
          reason="optional"
          confirmDisabled={working}
          onCancel={() => setDecision(null)}
          onConfirm={async ({ reason }) => {
            await temporaryDeleteUser(rider.userId, reason);
            setDecision(null);
            await onMovedToTemporaryDeleted(
              t('console.riderAdmin.moveToTemporaryDeletedSaved', { name: rider.fullName }),
            );
          }}
        />
      ) : null}
    </section>
  );
}
