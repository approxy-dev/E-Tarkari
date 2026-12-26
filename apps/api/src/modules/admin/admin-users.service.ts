import { Injectable } from '@nestjs/common';
import {
  KYC_STATUSES,
  RIDER_STATUSES,
  STORE_STATUSES,
  USER_ROLES,
  VEHICLE_TYPES,
  type KycStatus,
  type RiderStatus,
  type StoreStatus,
  type UserRole,
  type VehicleType,
} from '@etarkari/shared/enums';
// Value imports for injected classes: decorator metadata (ADR 0002).
import { SessionService } from '../../auth/session.service.js';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AdminAnonymiseUserBody,
  AdminAnonymiseUserResponse,
  AdminPermanentDeleteBody,
  AdminRestoreTemporaryDeleteBody,
  AdminRestoreTemporaryDeleteResponse,
  AdminRiderDeletionRequestDecision,
  AdminRiderDeletionRequestItem,
  AdminRiderDeletionRequestListQuery,
  AdminRiderDeletionRequestListResponse,
  AdminTemporaryDeleteBody,
  AdminTemporaryDeleteResponse,
  AdminUserDetail,
  AdminUserListQuery,
  AdminUserOrderCounts,
  AdminUserStatusBody,
  AdminUserStatusResponse,
  AdminUserSummary,
  RejectRiderDeletionRequestBody,
  RiderDeletionRequestStatus,
  TemporaryDeletedRiderListResponse,
} from '../../openapi/schemas/users.schema.js';
import { UsersRepository, type UserRow } from '../users/users.repository.js';
import {
  AdminUsersRepository,
  type AdminUserDetailRow,
  type AdminUserListRow,
} from './admin-users.repository.js';
import {
  classifyAdminUserSearch,
  judgeAnonymisationBlockers,
  judgeWorkingBlockers,
  maskPhoneLast4,
  WORKING_BLOCKERS,
  type AnonymisationBlocker,
} from './admin-users.rules.js';

/** Shape check only; a malformed id is a nonexistent user, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Admin user management: list/search, detail and anonymisation
 * (T7.01, ADR 0023) beside the T2.15 status PATCH below.
 *
 * The reads never return the full phone (masked last-4, list
 * and detail alike) and never select credential material; the
 * detail adds linkage summaries and order counts, the minimum
 * support needs to judge an account before suspending or
 * anonymising it. Deleted accounts are absent from both reads.
 *
 * Anonymisation is admin-mediated for EVERY role — customer
 * self-delete (`DELETE /me`) stays the customer's own path,
 * this is the platform's erasure path for owners, riders,
 * staff and customers who ask support. It is refused, with
 * every blocker named at once, while work or money is open;
 * when clear it scrubs identity, closes stores, expires rider
 * KYC, removes credential material, revokes sessions and
 * audits `user.anonymise`, all in one transaction under the
 * user-row lock (deny-list after commit, the T2.15 pattern).
 * Admins cannot anonymise themselves or another admin — the
 * same lockout prevention as suspend; admin removal stays an
 * out-of-band DB procedure.
 *
 * Riders are TWO-STAGE (0035): a rider cannot self-delete, only
 * request it (`/me/deletion-request`); approving the request —
 * or an admin-initiated delete — moves them to temporary-deleted
 * (the trash section: suspended, forced offline, sessions
 * revoked, login blocked, nothing erased, restorable), and
 * permanent delete is only possible from there. A working rider
 * (online/busy, active delivery, reserved package) cannot even
 * move to temporary delete; remaining COD, unpaid earnings or
 * an open payout may move to temporary but block permanent.
 * `POST /admin/users/:id/anonymise` on a rider therefore refuses
 * unless they are already temporary-deleted — there is no
 * one-step rider erasure. Suspend stays the reversible
 * temporary deactivate for a rider who must keep working later.
 *
 * `PATCH /admin/users/:id/status` (T2.15): suspend or reactivate an account.
 *
 * The refusals, in the order they are decided:
 *
 *   - non-admin caller → 403 (the global `RolesGuard` already said so; the
 *     repeat is defence in depth for internal callers);
 *   - targeting yourself → 403 `FORBIDDEN`, whatever the requested status:
 *     an admin must not be able to suspend — or quietly reactivate — their
 *     own account through this endpoint;
 *   - malformed, missing or deleted target → 404 `NOT_FOUND`;
 *   - suspending another admin → 403 `FORBIDDEN` (lockout prevention; the
 *     spec reserves that for a DB procedure). Reactivating an admin is
 *     allowed: it can only undo a suspension done out of band;
 *   - a `pending_verification` target → 409 `ACCOUNT_STATUS_CONFLICT`:
 *     this endpoint moves accounts between `active` and `suspended` only,
 *     and activating an unverified account would bypass verification;
 *   - a temporary-deleted rider → 409 `ACCOUNT_STATUS_CONFLICT`:
 *     restore (`POST /admin/users/:id/restore-temporary-delete`) is
 *     the only way back from the trash section.
 *
 * Suspending a rider also forces them offline and cancels
 * unaccepted dispatch offers (the temporary deactivate);
 * reactivating never flips them back online.
 *
 * Moving to the status the account already has is a success, not a
 * conflict — but it is still audited with the supplied reason, because the
 * admin asserted a decision and the trail should show it. Suspending
 * revokes every session inside the same transaction as the status change
 * and the audit row; the per-family deny entries are written after commit,
 * before answering, so the target's next request is a 401. Reactivation
 * writes no deny entry and clears none: the families ended at suspension
 * stay denied individually, and a fresh login mints a new family that was
 * never denied.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: UsersRepository,
    private readonly adminRepo: AdminUsersRepository,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  /** `GET /admin/users` — keyset page, newest first, phone masked. */
  async list(
    caller: AuthenticatedUser,
    query: AdminUserListQuery,
  ): Promise<CursorPage<AdminUserSummary>> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const search = query.query === undefined ? undefined : classifyAdminUserSearch(query.query);
    if (search?.kind === 'tooShortPhoneSuffix') {
      throw Errors.validation([{ field: 'query', rule: 'phone_suffix_too_short' }]);
    }
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ c: string; id: string }>(query.cursor, { c: 'string', id: 'string' });
    const rows = await this.adminRepo.list(
      { role: query.role, status: query.status, search },
      cursor,
      limit + 1,
    );
    return cursorPage(rows, limit, toSummary, (row) => ({ c: row.created_at_cursor, id: row.id }));
  }

  /** `GET /admin/users/:id` — profile, linkage, counts; no secrets. */
  async get(caller: AuthenticatedUser, targetId: string): Promise<AdminUserDetail> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');
    const row = await this.adminRepo.findDetail(targetId);
    if (row === null) throw Errors.notFound('user');
    const [counts, stores, staffOf, rider] = await Promise.all([
      this.adminRepo.orderCounts(targetId),
      this.adminRepo.ownedStores(targetId),
      this.adminRepo.staffStores(targetId),
      this.adminRepo.riderLink(targetId),
    ]);
    const byCapacity = (capacity: 'customer' | 'store' | 'rider'): AdminUserOrderCounts => {
      const found = counts.find((entry) => entry.capacity === capacity);
      return {
        total: found?.total ?? 0,
        open: found?.open ?? 0,
        delivered: found?.delivered ?? 0,
      };
    };
    return {
      ...toSummary(row),
      email: row.email,
      phoneVerified: row.phone_verified_at !== null,
      emailVerified: row.email_verified_at !== null,
      walletBalance: row.wallet_balance,
      temporaryDeletedAt: row.temporary_deleted_at?.toISOString() ?? null,
      temporaryDeletedReason: row.temporary_deleted_reason,
      orderCounts: {
        asCustomer: byCapacity('customer'),
        asStore: byCapacity('store'),
        asRider: byCapacity('rider'),
      },
      stores: stores.map((store) => ({
        id: store.id,
        nameEn: store.name_en,
        nameNe: store.name_ne,
        slug: store.slug,
        status: checkedEnum(STORE_STATUSES, store.status, 'store status', store.id) as StoreStatus,
        isOpen: store.is_open,
      })),
      staffOf: staffOf.map((link) => ({
        storeId: link.store_id,
        storeNameEn: link.store_name_en,
        storeNameNe: link.store_name_ne,
        storeStatus: checkedEnum(
          STORE_STATUSES,
          link.store_status,
          'store status',
          link.store_id,
        ) as StoreStatus,
        role: checkedEnum(['manager', 'staff'] as const, link.role, 'staff role', link.store_id) as
          'manager' | 'staff',
      })),
      rider:
        rider === null
          ? null
          : {
              id: rider.id,
              kycStatus: checkedEnum(
                KYC_STATUSES,
                rider.kyc_status,
                'kyc status',
                rider.id,
              ) as KycStatus,
              status: checkedEnum(
                RIDER_STATUSES,
                rider.status,
                'rider status',
                rider.id,
              ) as RiderStatus,
              vehicleType: checkedEnum(
                VEHICLE_TYPES,
                rider.vehicle_type,
                'vehicle type',
                rider.id,
              ) as VehicleType,
              totalDeliveries: rider.total_deliveries,
              ratingAvg: rider.rating_avg,
            },
    };
  }

  /**
   * `POST /admin/users/:id/anonymise` (ADR 0023). Refusals, in
   * order: non-admin/self/other-admin 403, missing/deleted 404,
   * a rider who is not temporary-deleted 409 (two-stage, 0035 —
   * temporary-delete first), then every open-work/money blocker
   * at once as 409 `ACCOUNT_ANONYMISATION_BLOCKED` with
   * `params.blockers` comma-joined (the KYC_DOCUMENTS_INCOMPLETE
   * precedent for a list inside the error envelope) plus a
   * `fields` entry per blocker so the console can point at each.
   */
  async anonymise(
    caller: AuthenticatedUser,
    targetId: string,
    body: AdminAnonymiseUserBody,
    context: { ip?: string | null },
  ): Promise<AdminAnonymiseUserResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (targetId === caller.id) throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');

    const { response, familyIds } = await this.db.withTx(caller.id, async (client) => {
      const target = await this.repo.lockLiveById(client, targetId);
      if (target === null) throw Errors.notFound('user');
      if (target.role === 'admin') throw Errors.forbidden();
      if (target.role === 'rider' && target.temporary_deleted_at == null) {
        // No one-step rider erasure: stage 1 (temporary delete)
        // first, permanent only from the trash section.
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      return this.anonymiseInTx(client, caller, target, body.reason, context.ip ?? null);
    });

    await this.sessions.denySessions(familyIds);
    return response;
  }

  /**
   * The permanent-erasure composition, inside the caller's
   * transaction with the target row locked: judge every blocker,
   * scrub linkages, addresses and device tokens, revoke
   * sessions, anonymise the row, audit `user.anonymise`. Shared
   * by `anonymise` and rider `permanentDelete` so stage 2 is
   * exactly the proven scrub, never a second implementation.
   */
  private async anonymiseInTx(
    client: TxClient,
    caller: AuthenticatedUser,
    target: UserRow,
    reason: string,
    ip: string | null,
    extraAuditData: Record<string, unknown> = {},
  ): Promise<{ response: AdminAnonymiseUserResponse; familyIds: string[] }> {
    const facts = await this.adminRepo.anonymisationFacts(client, target.id);
    const blockers = judgeAnonymisationBlockers(facts);
    if (blockers.length > 0) throw blockedError(blockers);

    // Linkages first (the OTP scrub needs the phone being
    // erased), then the shared customer-deletion composition:
    // addresses, device tokens, sessions, and finally the
    // account row itself.
    const scrub = await this.adminRepo.scrubLinkages(client, target.id, target.phone);
    const deletedAddresses = await this.repo.scrubAddressesForDeletion(client, target.id);
    const deletedDeviceTokens = await this.repo.deleteDeviceTokens(client, target.id);
    const revoked = await this.sessions.revokeAllForUserInTx(client, target.id);
    const anonymised = await this.adminRepo.anonymiseUserRow(client, target.id);
    if (!anonymised) throw new AppError('ACCOUNT_STATUS_CONFLICT');

    await this.audit.record(client, {
      actorUserId: caller.id,
      action: AUDIT_ACTIONS.userAnonymise,
      entityType: 'user',
      entityId: target.id,
      oldData: { status: target.status, role: target.role },
      data: {
        reason,
        role: target.role,
        previousStatus: target.status,
        ...extraAuditData,
        ...scrub,
        deletedAddresses,
        deletedDeviceTokens,
        revokedTokens: revoked.revokedTokens,
      },
      ip,
    });

    return {
      response: {
        id: target.id,
        role: checkedEnum(USER_ROLES, target.role, 'role', target.id) as UserRole,
        status: 'deleted' as const,
      } satisfies AdminAnonymiseUserResponse,
      familyIds: revoked.familyIds,
    };
  }

  /**
   * Stage 1 inside the caller's transaction, target row locked
   * and already judged (rider, not trashed, not working): force
   * offline, mark temporary-deleted, revoke sessions, audit.
   * Nothing is erased — restore reverses this exactly.
   */
  private async temporaryDeleteInTx(
    client: TxClient,
    caller: AuthenticatedUser,
    target: UserRow,
    reason: string,
    via: 'admin' | 'deletion_request',
    ip: string | null,
  ): Promise<{ row: UserRow; familyIds: string[] }> {
    const offline = await this.repo.forceRiderOffline(client, target.id);
    const row = await this.repo.temporaryDeleteUser(client, target.id, caller.id, reason);
    if (row === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');
    const revoked = await this.sessions.revokeAllForUserInTx(client, target.id);
    await this.audit.record(client, {
      actorUserId: caller.id,
      action: AUDIT_ACTIONS.riderTemporaryDelete,
      entityType: 'user',
      entityId: target.id,
      oldData: { status: target.status },
      data: {
        reason,
        via,
        previousStatus: target.status,
        forcedOffline: offline.forcedOffline,
        assignmentsCancelled: offline.assignmentsCancelled,
        revokedTokens: revoked.revokedTokens,
      },
      ip,
    });
    return { row, familyIds: revoked.familyIds };
  }

  /**
   * Refuses temporary delete while the rider is working —
   * online/busy, active delivery, reserved package — naming
   * exactly those blockers. COD/unpaid/payout do not block
   * stage 1 and are not named here.
   */
  private async requireNotWorking(client: TxClient, targetId: string): Promise<void> {
    const facts = await this.adminRepo.anonymisationFacts(client, targetId);
    const blockers = judgeWorkingBlockers(facts);
    if (blockers.length > 0) throw blockedError(blockers);
  }

  /**
   * `POST /admin/users/:id/temporary-delete` — admin-initiated
   * stage 1. Rider only; a working rider is refused (409,
   * working blockers named); an already-trashed rider is a 409
   * (restore or permanently delete instead).
   */
  async temporaryDelete(
    caller: AuthenticatedUser,
    targetId: string,
    body: AdminTemporaryDeleteBody,
    context: { ip?: string | null },
  ): Promise<AdminTemporaryDeleteResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (targetId === caller.id) throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');

    const { response, familyIds } = await this.db.withTx(caller.id, async (client) => {
      const target = await this.repo.lockLiveById(client, targetId);
      if (target === null) throw Errors.notFound('user');
      if (target.role !== 'rider') throw new AppError('ACCOUNT_STATUS_CONFLICT');
      if (target.temporary_deleted_at != null) {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      if (target.status !== 'active' && target.status !== 'suspended') {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      await this.requireNotWorking(client, targetId);
      const { row, familyIds: revokedFamilies } = await this.temporaryDeleteInTx(
        client,
        caller,
        target,
        body.reason ?? 'Temporary delete by admin',
        'admin',
        context.ip ?? null,
      );
      return {
        response: {
          id: row.id,
          role: 'rider' as const,
          status: 'suspended' as const,
          temporaryDeletedAt: (row.temporary_deleted_at as Date).toISOString(),
          temporaryDeletedReason: row.temporary_deleted_reason as string,
        } satisfies AdminTemporaryDeleteResponse,
        familyIds: revokedFamilies,
      };
    });

    await this.sessions.denySessions(familyIds);
    return response;
  }

  /**
   * `POST /admin/users/:id/restore-temporary-delete` — undo
   * stage 1: account active, marker cleared, rider stays
   * offline, old sessions stay revoked (fresh login).
   */
  async restoreTemporaryDelete(
    caller: AuthenticatedUser,
    targetId: string,
    body: AdminRestoreTemporaryDeleteBody,
    context: { ip?: string | null },
  ): Promise<AdminRestoreTemporaryDeleteResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (targetId === caller.id) throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');

    return this.db.withTx(caller.id, async (client) => {
      const target = await this.repo.lockLiveById(client, targetId);
      if (target === null) throw Errors.notFound('user');
      if (target.role !== 'rider' || target.temporary_deleted_at == null) {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      const restored = await this.repo.restoreTemporaryDeletedUser(client, targetId);
      if (restored === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderRestoreTemporaryDelete,
        entityType: 'user',
        entityId: targetId,
        oldData: { status: 'suspended', temporaryDeleted: true },
        data: { reason: body.reason ?? 'Restored by admin' },
        ip: context.ip ?? null,
      });
      return { id: targetId, role: 'rider' as const, status: 'active' as const };
    });
  }

  /**
   * `GET /admin/temporary-deleted-riders` — the trash section,
   * each rider with the live blockers that still stop permanent
   * delete (COD, unpaid earnings, open payout, …).
   */
  async listTemporaryDeleted(
    caller: AuthenticatedUser,
  ): Promise<TemporaryDeletedRiderListResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const rows = await this.adminRepo.listTemporaryDeletedRiders(100);
    const blockers = await this.permanentBlockersFor(
      caller.id,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        riderName: row.full_name,
        phoneMasked: maskPhoneLast4(row.phone),
        temporaryDeletedAt: row.temporary_deleted_at.toISOString(),
        temporaryDeletedBy: row.temporary_deleted_by,
        temporaryDeletedReason: row.temporary_deleted_reason,
        reason: row.temporary_deleted_reason,
        blockers: blockers.get(row.id) ?? [],
      })),
    };
  }

  /**
   * `POST /admin/users/:id/permanent-delete` — stage 2, only
   * from temporary-deleted. A rider who is not trashed is a 409
   * (temporary-delete first); COD/work/money still open is a
   * 409 naming every blocker; clear means the proven
   * anonymisation scrub, history retained anonymised. A pending
   * deletion request flips to approved in the same transaction.
   */
  async permanentDelete(
    caller: AuthenticatedUser,
    targetId: string,
    body: AdminPermanentDeleteBody,
    context: { ip?: string | null },
  ): Promise<AdminAnonymiseUserResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (targetId === caller.id) throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');

    const { response, familyIds } = await this.db.withTx(caller.id, async (client) => {
      const target = await this.repo.lockLiveById(client, targetId);
      if (target === null) throw Errors.notFound('user');
      if (target.role !== 'rider' || target.temporary_deleted_at == null) {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      const permanentReason = body.reason ?? 'Permanent delete by admin';
      const result = await this.anonymiseInTx(
        client,
        caller,
        target,
        permanentReason,
        context.ip ?? null,
        { via: 'permanent_delete' },
      );
      const requestApproved = await this.adminRepo.approvePendingDeletionRequest(
        client,
        targetId,
        caller.id,
      );
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderPermanentDelete,
        entityType: 'user',
        entityId: targetId,
        data: { reason: permanentReason, deletionRequestApproved: requestApproved },
        ip: context.ip ?? null,
      });
      return result;
    });

    await this.sessions.denySessions(familyIds);
    return response;
  }

  /**
   * `GET /admin/rider-deletion-requests?status=` — the request
   * queue, newest first. Pending items carry live blockers:
   * `blockers` stops approval (working only), `permanentBlockers`
   * would stop stage 2. Decided/cancelled items carry neither.
   */
  async listDeletionRequests(
    caller: AuthenticatedUser,
    query: AdminRiderDeletionRequestListQuery,
  ): Promise<AdminRiderDeletionRequestListResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const rows = await this.adminRepo.listDeletionRequests(query.status, 100);
    const pendingIds = rows
      .filter((row) => row.status === 'pending')
      .map((row) => row.rider_user_id);
    const permanent = await this.permanentBlockersFor(caller.id, pendingIds);
    const items: AdminRiderDeletionRequestItem[] = rows.map((row) => {
      const permanentBlockers = permanent.get(row.rider_user_id) ?? [];
      return {
        id: row.id,
        riderUserId: row.rider_user_id,
        riderName: row.rider_name,
        phoneMasked: maskPhoneLast4(row.rider_phone),
        reason: row.reason,
        status: checkedEnum(
          ['pending', 'approved', 'rejected', 'cancelled'] as const,
          row.status,
          'deletion request status',
          row.id,
        ) as RiderDeletionRequestStatus,
        createdAt: row.created_at.toISOString(),
        reviewedAt: row.reviewed_at?.toISOString() ?? null,
        reviewReason: row.review_reason,
        blockers: permanentBlockers.filter((blocker) =>
          (WORKING_BLOCKERS as readonly string[]).includes(blocker),
        ),
        permanentBlockers,
      };
    });
    return { items };
  }

  /**
   * Live permanent-delete blockers per user, in one read-only
   * snapshot. A list is a snapshot, not a judgement to act on,
   * so the rider row is not locked (`lockRider: false` — also
   * refused inside a read-only transaction); approve/permanent
   * re-judge under lock.
   */
  private async permanentBlockersFor(
    actorId: string,
    userIds: string[],
  ): Promise<Map<string, AnonymisationBlocker[]>> {
    const unique = [...new Set(userIds)];
    const result = new Map<string, AnonymisationBlocker[]>();
    if (unique.length === 0) return result;
    await this.db.withTx(
      actorId,
      async (client) => {
        for (const userId of unique) {
          const facts = await this.adminRepo.anonymisationFacts(client, userId, {
            lockRider: false,
          });
          result.set(userId, judgeAnonymisationBlockers(facts));
        }
      },
      { readOnly: true },
    );
    return result;
  }

  /**
   * `POST /admin/rider-deletion-requests/:id/approve` — stage 1:
   * the rider moves to temporary-deleted (not permanent). A
   * working rider is refused 409 naming the working blockers
   * and the request stays pending; COD/unpaid/payout do not
   * block approval. Approving when the rider is already
   * temporary-deleted (admin trashed them directly) just records
   * the decision.
   */
  async approveDeletionRequest(
    caller: AuthenticatedUser,
    requestId: string,
    context: { ip?: string | null },
  ): Promise<AdminRiderDeletionRequestDecision> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (!UUID_SHAPE.test(requestId)) throw Errors.notFound('rider_deletion_request');

    const { response, familyIds } = await this.db.withTx(caller.id, async (client) => {
      const request = await this.adminRepo.lockDeletionRequest(client, requestId);
      if (request === null) throw Errors.notFound('rider_deletion_request');
      if (request.status !== 'pending') throw new AppError('ACCOUNT_STATUS_CONFLICT');
      const target = await this.repo.lockLiveById(client, request.rider_user_id);
      if (target === null || target.role !== 'rider') {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }

      let temporaryDeletedAt = target.temporary_deleted_at;
      let revokedFamilies: string[] = [];
      if (temporaryDeletedAt === null) {
        if (target.status !== 'active' && target.status !== 'suspended') {
          throw new AppError('ACCOUNT_STATUS_CONFLICT');
        }
        await this.requireNotWorking(client, target.id);
        const moved = await this.temporaryDeleteInTx(
          client,
          caller,
          target,
          'Rider deletion request approved',
          'deletion_request',
          context.ip ?? null,
        );
        temporaryDeletedAt = moved.row.temporary_deleted_at;
        revokedFamilies = moved.familyIds;
      }

      const decided = await this.adminRepo.markDeletionRequestReviewed(
        client,
        requestId,
        'approved',
        caller.id,
        null,
      );
      if (decided === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderDeletionRequestApprove,
        entityType: 'rider_deletion_request',
        entityId: requestId,
        data: { riderUserId: target.id },
        ip: context.ip ?? null,
      });
      return {
        response: {
          id: decided.id,
          riderUserId: decided.rider_user_id,
          status: 'approved' as const,
          reviewedAt: (decided.reviewed_at as Date).toISOString(),
          reviewReason: null,
          temporaryDeletedAt: (temporaryDeletedAt as Date).toISOString(),
        } satisfies AdminRiderDeletionRequestDecision,
        familyIds: revokedFamilies,
      };
    });

    await this.sessions.denySessions(familyIds);
    return response;
  }

  /** `POST /admin/rider-deletion-requests/:id/reject` — reason required, rider sees it. */
  async rejectDeletionRequest(
    caller: AuthenticatedUser,
    requestId: string,
    body: RejectRiderDeletionRequestBody,
    context: { ip?: string | null },
  ): Promise<AdminRiderDeletionRequestDecision> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (!UUID_SHAPE.test(requestId)) throw Errors.notFound('rider_deletion_request');

    return this.db.withTx(caller.id, async (client) => {
      const request = await this.adminRepo.lockDeletionRequest(client, requestId);
      if (request === null) throw Errors.notFound('rider_deletion_request');
      if (request.status !== 'pending') throw new AppError('ACCOUNT_STATUS_CONFLICT');
      const decided = await this.adminRepo.markDeletionRequestReviewed(
        client,
        requestId,
        'rejected',
        caller.id,
        body.reason,
      );
      if (decided === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderDeletionRequestReject,
        entityType: 'rider_deletion_request',
        entityId: requestId,
        data: { riderUserId: request.rider_user_id, reason: body.reason },
        ip: context.ip ?? null,
      });
      return {
        id: decided.id,
        riderUserId: decided.rider_user_id,
        status: 'rejected' as const,
        reviewedAt: (decided.reviewed_at as Date).toISOString(),
        reviewReason: decided.review_reason,
        temporaryDeletedAt: null,
      } satisfies AdminRiderDeletionRequestDecision;
    });
  }

  async updateStatus(
    caller: AuthenticatedUser,
    targetId: string,
    body: AdminUserStatusBody,
    context: { ip?: string | null },
  ): Promise<AdminUserStatusResponse> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (targetId === caller.id) throw Errors.forbidden();
    if (!UUID_SHAPE.test(targetId)) throw Errors.notFound('user');

    const { response, familyIds } = await this.db.withTx(caller.id, async (client) => {
      const target = await this.repo.lockLiveById(client, targetId);
      if (target === null) throw Errors.notFound('user');
      if (body.status === 'suspended' && target.role === 'admin') throw Errors.forbidden();
      if (target.status !== 'active' && target.status !== 'suspended') {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }
      // A temporary-deleted rider is not suspended-or-active
      // through here: restore is its own endpoint, so the trash
      // marker can never be bypassed by a status PATCH.
      if (target.temporary_deleted_at != null) {
        throw new AppError('ACCOUNT_STATUS_CONFLICT');
      }

      const previousStatus = target.status;
      const updated = await this.repo.updateStatus(client, targetId, body.status);
      if (updated === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');

      // Suspending a rider is the temporary deactivate: force
      // them offline (and cancel unaccepted offers) in the same
      // transaction, so dispatch stops offering work to a rider
      // who cannot sign in. Reactivation is reversible and does
      // not flip them back online — they go online themselves.
      const offline =
        body.status === 'suspended' && target.role === 'rider'
          ? await this.repo.forceRiderOffline(client, targetId)
          : null;

      const revoked =
        body.status === 'suspended'
          ? await this.sessions.revokeAllForUserInTx(client, targetId)
          : { revokedTokens: 0, familyIds: [] as string[] };

      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.userStatusChange,
        entityType: 'user',
        entityId: targetId,
        oldData: { status: previousStatus },
        data: {
          reason: body.reason,
          previousStatus,
          status: body.status,
          ...(offline === null
            ? {}
            : {
                forcedOffline: offline.forcedOffline,
                assignmentsCancelled: offline.assignmentsCancelled,
              }),
          revokedTokens: revoked.revokedTokens,
        },
        ip: context.ip ?? null,
      });

      if (!USER_ROLES.includes(updated.role as UserRole)) {
        throw Errors.internal(
          `user ${updated.id} has role ${JSON.stringify(updated.role)}, not in USER_ROLES`,
        );
      }
      return {
        response: {
          id: updated.id,
          role: updated.role as UserRole,
          status: body.status,
        } satisfies AdminUserStatusResponse,
        familyIds: revoked.familyIds,
      };
    });

    await this.sessions.denySessions(familyIds);
    return response;
  }
}

/**
 * Row to wire summary, field by field — never a spread, so a
 * column added to the row cannot leak by accident. Role, status
 * and language are checked against the shared enums rather
 * than cast: drift between schema and code should name itself,
 * not return a value no client recognises (the `toProfile`
 * pattern). The phone is masked here, the one place list and
 * detail both pass through.
 */
function toSummary(row: AdminUserListRow | AdminUserDetailRow): AdminUserSummary {
  const status = checkedEnum(
    ['pending_verification', 'active', 'suspended'] as const,
    row.status,
    'status',
    row.id,
  ) as AdminUserSummary['status'];
  return {
    id: row.id,
    role: checkedEnum(USER_ROLES, row.role, 'role', row.id) as UserRole,
    fullName: row.full_name,
    phoneMasked: maskPhoneLast4(row.phone),
    status,
    preferredLanguage: checkedEnum(
      ['en', 'ne'] as const,
      row.preferred_language,
      'preferred_language',
      row.id,
    ) as 'en' | 'ne',
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
  };
}

function checkedEnum<T extends readonly string[]>(
  values: T,
  value: string,
  label: string,
  id: string,
): T[number] {
  if (!(values as readonly string[]).includes(value)) {
    throw Errors.internal(`user ${id} has ${label} ${JSON.stringify(value)}, not in the enum`);
  }
  return value as T[number];
}

/** The 409 every deletion stage refuses with, blockers named all at once. */
function blockedError(blockers: AnonymisationBlocker[]): AppError {
  return new AppError('ACCOUNT_ANONYMISATION_BLOCKED', {
    blockers: blockers.join(','),
    fields: blockers.map((blocker) => ({
      field: `blockers.${blocker}`,
      rule: 'anonymisation_blocked',
    })),
  });
}
