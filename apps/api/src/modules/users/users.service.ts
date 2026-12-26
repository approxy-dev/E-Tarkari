import { Injectable } from '@nestjs/common';
import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AccountStatus,
  type UserRole,
} from '@etarkari/shared/enums';
// Value imports for injected classes: decorator metadata erases type-only
// imports and Nest then cannot resolve the dependency at boot (ADR 0002).
import { SessionService } from '../../auth/session.service.js';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { DbService } from '../../db/db.service.js';
import type {
  CreateRiderDeletionRequestBody,
  ProfileResponse,
  RiderDeletionRequest,
  RiderDeletionRequestCreated,
  RiderDeletionRequestState,
  RiderDeletionRequestStatus,
  UpdateProfileBody,
} from '../../openapi/schemas/users.schema.js';
import { UsersRepository, type RiderDeletionRequestRow, type UserRow } from './users.repository.js';

/**
 * The caller's own profile and account deletion (T2.15).
 *
 * Authorization is the global guard chain's (`@AnyRole` for the profile,
 * `@Roles('customer')` for deletion, `@Roles('rider')` for deletion
 * requests); the checks repeated here are defence
 * in depth for internal callers, in the same spirit as the console-role
 * checks `ConsoleAuthService` keeps. Everything is scoped by the caller's
 * id from the verified token — no method here accepts a target user id, so
 * there is no parameter a client could aim at somebody else's account.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: UsersRepository,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  /**
   * `GET /me`. The full phone is returned because it is the caller's own —
   * the one place masking would only inconvenience the owner.
   *
   * A token whose account row is gone (deleted after issuance, before the
   * deny entry landed) answers 401, not 404: the session is what is
   * invalid, and the client’s next step is to sign in again.
   */
  async getProfile(caller: AuthenticatedUser): Promise<ProfileResponse> {
    const row = await this.repo.findLiveById(caller.id);
    if (row === null) throw Errors.unauthorized();
    return toProfile(row);
  }

  /**
   * `PATCH /me`.
   *
   * The row is locked before the email comparison so two concurrent patches
   * cannot both decide "unchanged" against a stale value. Sending the
   * current email back — in any capitalisation — is not a change and does
   * not clear verification; a genuinely new email (or `null`) does. A
   * duplicate live email surfaces as `EMAIL_TAKEN` from the partial unique
   * index via the DB error mapper, which is also the race arbiter.
   *
   * No manual audit row: the audit trigger fires only on
   * status/phone/deleted changes, and a profile edit carries personal data
   * (name, email) that does not belong in a long-lived audit trail.
   */
  async updateProfile(
    caller: AuthenticatedUser,
    body: UpdateProfileBody,
  ): Promise<ProfileResponse> {
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockLiveById(client, caller.id);
      if (current === null) throw Errors.unauthorized();

      const emailUnchanged =
        body.email !== undefined &&
        body.email !== null &&
        current.email !== null &&
        current.email.toLowerCase() === body.email;
      const clearingAbsentEmail = body.email === null && current.email === null;

      const updated = await this.repo.updateProfile(client, caller.id, {
        fullName: body.fullName,
        preferredLanguage: body.preferredLanguage,
        // `undefined` = leave the column and its verification alone.
        email: emailUnchanged || clearingAbsentEmail ? undefined : body.email,
      });
      if (updated === null) throw Errors.unauthorized();
      return updated;
    });
    return toProfile(row);
  }

  /**
   * `DELETE /me` — account deletion, CUSTOMER self-service only.
   * A rider cannot self-delete: they ask via
   * `POST /me/deletion-request` and only an admin may approve
   * (and only once no work/money is open — COD, online/busy,
   * active delivery, reserved package, unpaid earnings, open
   * payout). Owners, staff and admins likewise go through admin
   * anonymisation (ADR 0023): a store's settlement state is not
   * the owner's alone to erase.
   *
   * One transaction, in this order: lock the user row (serialising
   * against address mutations, profile patches and a second
   * delete), refuse while work or money is still open, anonymise
   * the user, scrub addresses, delete device tokens, notifications
   * and favourites, revoke every session, and write the
   * `user.delete_account` audit row carrying the counts. The
   * refusals are a non-terminal order, then money in motion
   * (pending refund / open return, T11.09). Order history is
   * deliberately untouched — it is accounting record, and its
   * delivery snapshot stands on its own. The partial unique
   * indexes then let the same phone (and email) register a fresh
   * account.
   *
   * The deny-list is written **after** commit, per revoked family,
   * before answering: the cache is not transactional, so writing
   * it inside could deny a user whose deletion rolled back, and
   * the response must not return while the caller's access token
   * still works.
   *
   * One residual race is not closable from this side: the
   * order-insert trigger refuses a deleted customer, but it reads
   * the row without a lock, so an insert that reads "active" just
   * before this transaction commits can still land against the
   * deleted account once its foreign key check unblocks. Order
   * placement (Phase 3) must lock the customer row and check its
   * status in the placement transaction; noted in
   * phase2-notes §20.
   */
  async deleteAccount(caller: AuthenticatedUser, context: { ip?: string | null }): Promise<void> {
    // Defence in depth behind `@Roles('customer')`: a rider (or
    // owner/staff/admin) reaching here is refused before any
    // database work — riders request deletion, admins decide.
    if (caller.role !== 'customer') throw Errors.forbidden();

    const familyIds = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockLiveById(client, caller.id);
      if (current === null) throw Errors.unauthorized();
      // The locked row, not the token, decides: a token minted
      // before a role change must not delete a rider account.
      if (current.role !== 'customer') throw Errors.forbidden();

      if (await this.repo.hasActiveOrders(client, caller.id)) {
        throw new AppError('ACCOUNT_HAS_ACTIVE_ORDERS');
      }
      // Money in motion on finished orders blocks too (T11.09): a
      // pending refund or open return would otherwise land in a
      // wallet nobody can sign into. Same refusal shape as the
      // admin anonymisation path (ADR 0023), blockers named.
      const money = await this.repo.deletionMoneyBlockers(client, caller.id);
      const blockers = [
        ...(money.pendingRefunds > 0 ? ['pending_refund'] : []),
        ...(money.openReturns > 0 ? ['open_return'] : []),
      ];
      if (blockers.length > 0) {
        throw new AppError('ACCOUNT_ANONYMISATION_BLOCKED', {
          blockers: blockers.join(','),
          fields: blockers.map((blocker) => ({
            field: `blockers.${blocker}`,
            rule: 'anonymisation_blocked',
          })),
        });
      }

      const anonymised = await this.repo.anonymiseForDeletion(client, caller.id);
      if (!anonymised) throw Errors.unauthorized();
      const deletedAddresses = await this.repo.scrubAddressesForDeletion(client, caller.id);
      const deletedDeviceTokens = await this.repo.deleteDeviceTokens(client, caller.id);
      const deletedNotifications = await this.repo.deleteNotifications(client, caller.id);
      const deletedFavorites = await this.repo.deleteFavorites(client, caller.id);
      const { revokedTokens, familyIds: revokedFamilies } =
        await this.sessions.revokeAllForUserInTx(client, caller.id);

      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.userDeleteAccount,
        entityType: 'user',
        entityId: caller.id,
        data: {
          role: current.role,
          deletedAddresses,
          deletedDeviceTokens,
          deletedNotifications,
          deletedFavorites,
          revokedTokens,
        },
        ip: context.ip ?? null,
      });
      return revokedFamilies;
    });

    await this.sessions.denySessions(familyIds);
  }

  /**
   * `POST /me/deletion-request` — a rider asks an admin to delete
   * their account (0035). Idempotent: while a request is pending,
   * asking again returns that same request (201 either way, so
   * the client has one success shape) and writes nothing — no
   * second row, no second audit entry, and the original reason
   * stands. The user-row lock serialises concurrent asks; the
   * partial unique index is the backstop.
   */
  async createDeletionRequest(
    caller: AuthenticatedUser,
    body: CreateRiderDeletionRequestBody,
    context: { ip?: string | null },
  ): Promise<RiderDeletionRequestCreated> {
    if (caller.role !== 'rider') throw Errors.forbidden();
    return this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockLiveById(client, caller.id);
      if (current === null) throw Errors.unauthorized();
      if (current.role !== 'rider') throw Errors.forbidden();

      const existing = await this.repo.findPendingDeletionRequest(client, caller.id);
      if (existing !== null) return toDeletionRequestCreated(existing);

      const created = await this.repo.insertDeletionRequest(client, caller.id, body.reason ?? null);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderDeletionRequest,
        entityType: 'rider_deletion_request',
        entityId: created.id,
        // The free-text reason stays out of the audit trail: it
        // may carry exactly the personal data a later approval
        // erases. The request row itself holds it for the admin.
        data: { riderUserId: caller.id, hasReason: body.reason !== undefined },
        ip: context.ip ?? null,
      });
      return toDeletionRequestCreated(created);
    });
  }

  /** `GET /me/deletion-request` — the rider's latest request, or null. */
  async getDeletionRequest(caller: AuthenticatedUser): Promise<RiderDeletionRequestState> {
    if (caller.role !== 'rider') throw Errors.forbidden();
    const latest = await this.repo.findLatestDeletionRequest(caller.id);
    return { request: latest === null ? null : toDeletionRequest(latest) };
  }

  /**
   * `DELETE /me/deletion-request` — withdraw the pending request.
   * 404 when none is pending (never asked, or already decided):
   * a double-cancel is a client bug worth seeing, not a silent
   * success. The row stays as `cancelled` history.
   */
  async cancelDeletionRequest(
    caller: AuthenticatedUser,
    context: { ip?: string | null },
  ): Promise<void> {
    if (caller.role !== 'rider') throw Errors.forbidden();
    await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockLiveById(client, caller.id);
      if (current === null) throw Errors.unauthorized();
      if (current.role !== 'rider') throw Errors.forbidden();
      const cancelled = await this.repo.cancelPendingDeletionRequest(client, caller.id);
      if (cancelled === null) throw Errors.notFound('rider_deletion_request');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderDeletionRequestCancel,
        entityType: 'rider_deletion_request',
        entityId: cancelled.id,
        data: { riderUserId: caller.id },
        ip: context.ip ?? null,
      });
    });
  }
}

/**
 * Row to wire shape, field by field — never a spread, so a column added to
 * the row cannot leak into the response by accident. Role and status are
 * checked against the shared enums rather than cast: a value outside them
 * means schema and code have drifted, and naming that beats returning a
 * role no client recognises.
 */
export function toProfile(row: UserRow): ProfileResponse {
  if (!USER_ROLES.includes(row.role as UserRole)) {
    throw Errors.internal(`user ${row.id} has role ${JSON.stringify(row.role)}, not in USER_ROLES`);
  }
  if (!ACCOUNT_STATUSES.includes(row.status as AccountStatus)) {
    throw Errors.internal(
      `user ${row.id} has status ${JSON.stringify(row.status)}, not in ACCOUNT_STATUSES`,
    );
  }
  if (row.preferred_language !== 'en' && row.preferred_language !== 'ne') {
    throw Errors.internal(
      `user ${row.id} has preferred_language ${JSON.stringify(row.preferred_language)}`,
    );
  }
  return {
    id: row.id,
    role: row.role as UserRole,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    preferredLanguage: row.preferred_language,
    status: row.status as AccountStatus,
    phoneVerified: row.phone_verified_at !== null,
  };
}

/** Request row to the create/idempotent-repeat wire shape. */
function toDeletionRequestCreated(row: RiderDeletionRequestRow): RiderDeletionRequestCreated {
  return {
    id: row.id,
    status: 'pending',
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
  };
}

/** Request row to wire shape, field by field (the `toProfile` pattern). */
export function toDeletionRequest(row: RiderDeletionRequestRow): RiderDeletionRequest {
  const statuses: readonly string[] = ['pending', 'approved', 'rejected', 'cancelled'];
  if (!statuses.includes(row.status)) {
    throw Errors.internal(
      `rider deletion request ${row.id} has status ${JSON.stringify(row.status)}`,
    );
  }
  return {
    id: row.id,
    status: row.status as RiderDeletionRequestStatus,
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    reviewReason: row.review_reason,
  };
}
