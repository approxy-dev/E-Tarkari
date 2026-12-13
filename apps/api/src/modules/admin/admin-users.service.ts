import { Injectable } from '@nestjs/common';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
// Value imports for injected classes: decorator metadata (ADR 0002).
import { SessionService } from '../../auth/session.service.js';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { DbService } from '../../db/db.service.js';
import type {
  AdminUserStatusBody,
  AdminUserStatusResponse,
} from '../../openapi/schemas/users.schema.js';
import { UsersRepository } from '../users/users.repository.js';

/** Shape check only; a malformed id is a nonexistent user, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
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
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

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
