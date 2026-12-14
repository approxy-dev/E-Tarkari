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
import { DbService } from '../../db/db.service.js';
import type {
  AdminAnonymiseUserBody,
  AdminAnonymiseUserResponse,
  AdminUserDetail,
  AdminUserListQuery,
  AdminUserOrderCounts,
  AdminUserStatusBody,
  AdminUserStatusResponse,
  AdminUserSummary,
} from '../../openapi/schemas/users.schema.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  AdminUsersRepository,
  type AdminUserDetailRow,
  type AdminUserListRow,
} from './admin-users.repository.js';
import {
  classifyAdminUserSearch,
  judgeAnonymisationBlockers,
  maskPhoneLast4,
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
 *     and activating an unverified account would bypass verification.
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
   * then every open-work/money blocker at once as 409
   * `ACCOUNT_ANONYMISATION_BLOCKED` with `params.blockers`
   * comma-joined (the KYC_DOCUMENTS_INCOMPLETE precedent for a
   * list inside the error envelope) plus a `fields` entry per
   * blocker so the console can point at each.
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

      const facts = await this.adminRepo.anonymisationFacts(client, targetId);
      const blockers = judgeAnonymisationBlockers(facts);
      if (blockers.length > 0) {
        throw new AppError('ACCOUNT_ANONYMISATION_BLOCKED', {
          blockers: blockers.join(','),
          fields: blockers.map((blocker) => ({
            field: `blockers.${blocker}`,
            rule: 'anonymisation_blocked',
          })),
        });
      }

      // Linkages first (the OTP scrub needs the phone being
      // erased), then the shared customer-deletion composition:
      // addresses, device tokens, sessions, and finally the
      // account row itself.
      const scrub = await this.adminRepo.scrubLinkages(client, targetId, target.phone);
      const deletedAddresses = await this.repo.scrubAddressesForDeletion(client, targetId);
      const deletedDeviceTokens = await this.repo.deleteDeviceTokens(client, targetId);
      const revoked = await this.sessions.revokeAllForUserInTx(client, targetId);
      const anonymised = await this.adminRepo.anonymiseUserRow(client, targetId);
      if (!anonymised) throw new AppError('ACCOUNT_STATUS_CONFLICT');

      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.userAnonymise,
        entityType: 'user',
        entityId: targetId,
        oldData: { status: target.status, role: target.role },
        data: {
          reason: body.reason,
          role: target.role,
          previousStatus: target.status,
          ...scrub,
          deletedAddresses,
          deletedDeviceTokens,
          revokedTokens: revoked.revokedTokens,
        },
        ip: context.ip ?? null,
      });

      return {
        response: {
          id: targetId,
          role: checkedEnum(USER_ROLES, target.role, 'role', targetId) as UserRole,
          status: 'deleted' as const,
        } satisfies AdminAnonymiseUserResponse,
        familyIds: revoked.familyIds,
      };
    });

    await this.sessions.denySessions(familyIds);
    return response;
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

      const previousStatus = target.status;
      const updated = await this.repo.updateStatus(client, targetId, body.status);
      if (updated === null) throw new AppError('ACCOUNT_STATUS_CONFLICT');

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
