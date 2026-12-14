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
import type { ProfileResponse, UpdateProfileBody } from '../../openapi/schemas/users.schema.js';
import { UsersRepository, type UserRow } from './users.repository.js';

/**
 * The caller's own profile and account deletion (T2.15).
 *
 * Authorization is the global guard chain's (`@AnyRole` for the profile,
 * `@Roles('customer')` for deletion); the checks repeated here are defence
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
   * `DELETE /me` — account deletion, customer only in Phase 2.
   *
   * One transaction, in this order: lock the user row (serialising against
   * address mutations, profile patches and a second delete), refuse while
   * a non-terminal order exists or money is still in motion (pending
   * refund / open return, T11.09), anonymise the user, scrub addresses,
   * delete device tokens, notifications and favourites, revoke every
   * session, and write the
   * `user.delete_account` audit row carrying the counts. Order history is
   * deliberately untouched — it is accounting record, and its delivery
   * snapshot stands on its own. The partial unique indexes then let the
   * same phone (and email) register a fresh account.
   *
   * The deny-list is written **after** commit, per revoked family, before
   * answering: the cache is not transactional, so writing it inside could
   * deny a user whose deletion rolled back, and the response must not
   * return while the caller's access token still works.
   *
   * One residual race is not closable from this side: the order-insert
   * trigger refuses a deleted customer, but it reads the row without a
   * lock, so an insert that reads "active" just before this transaction
   * commits can still land against the deleted account once its foreign
   * key check unblocks. Order placement (Phase 3) must lock the customer
   * row and check its status in the placement transaction; noted in
   * phase2-notes §20.
   */
  async deleteAccount(caller: AuthenticatedUser, context: { ip?: string | null }): Promise<void> {
    if (caller.role !== 'customer') throw Errors.forbidden();

    const familyIds = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockLiveById(client, caller.id);
      if (current === null) throw Errors.unauthorized();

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
