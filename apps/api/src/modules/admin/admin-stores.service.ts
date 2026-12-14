import { Inject, Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService, type AuditAction } from '../../common/audit/audit.service.js';
import {
  NotificationService,
  type NotificationTemplateKey,
} from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value imports for injected classes: decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type {
  AdminStoreListQuery,
  AdminStoreResponse,
  ApproveStoreBody,
  CloseStoreBody,
  SuspendStoreBody,
  UpdateStoreCommissionBody,
} from '../../openapi/schemas/stores.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { toStoreResponse } from '../stores/stores.service.js';
import { AdminStoresRepository, type AdminStoreRow } from './admin-stores.repository.js';
import {
  STORE_TRANSITIONS,
  canTransition,
  type StoreTransitionAction,
} from './admin-stores.rules.js';

/** Shape check only; a malformed id is a nonexistent store, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cursor timestamp shape `created_at_cursor` mints (microseconds, UTC). */
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const NOTIFICATION_TEMPLATE: Readonly<Record<StoreTransitionAction, NotificationTemplateKey>> = {
  approve: 'storeApproved',
  suspend: 'storeSuspended',
  close: 'storeClosed',
};

const AUDIT_ACTION: Readonly<Record<StoreTransitionAction, AuditAction>> = {
  approve: AUDIT_ACTIONS.storeApprove,
  suspend: AUDIT_ACTIONS.storeSuspend,
  close: AUDIT_ACTIONS.storeClose,
};

/**
 * Admin store approval (T3.10): the approval queue, the detail read,
 * the three status transitions and the commission edit.
 *
 * The state machine lives in `admin-stores.rules.ts` (no DB state
 * machine for stores) and is enforced here under the store row lock,
 * so two admins deciding at once serialize: the second sees the
 * first's committed status and gets the conflict, never a double
 * decision. Illegal transitions — same-state repeats included —
 * answer 409 `STORE_STATUS_CONFLICT` with `fromStatus`/`toStatus`
 * params.
 *
 * Audit, reconciled with the trigger (phase3-notes §10): a status
 * flip fires `audit_row_change()` as `stores.update` (entity
 * `stores`, full old/new row, actor from `app.user_id`) and that row
 * cannot carry a reason. The API therefore writes the decision row —
 * `store.approve` / `store.suspend` / `store.close` (entity
 * `store`, from/to status, the reason) — in the same transaction.
 * Two rows, non-overlapping payloads: the trigger snapshots state,
 * the API row records the decision. Suppressing or renaming the
 * trigger row from the API would need a GUC the trigger trusts,
 * which would let any application SQL forge audit action names;
 * that trade is refused. Commission edits write no API row at all:
 * the trigger's `stores.update` already carries old/new rate, and
 * there is no reason to record (roadmap: "audited by trigger").
 *
 * The owner and managers are notified of each transition in the
 * deciding transaction (T7.06); the reason stays in the audit row
 * and the console, never in a pushed body.
 */
@Injectable()
export class AdminStoresService {
  constructor(
    private readonly db: DbService,
    private readonly repo: AdminStoresRepository,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly notifications: NotificationService,
  ) {}

  /** The approval queue (or any status slice), oldest first, keyset-paginated. */
  async list(
    caller: AuthenticatedUser,
    query: AdminStoreListQuery,
  ): Promise<CursorPage<AdminStoreResponse>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ c: string; id: string }>(query.cursor, { c: 'string', id: 'string' });
    if (cursor !== null && !(CURSOR_TIMESTAMP.test(cursor.c) && UUID_SHAPE.test(cursor.id))) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.list(query.status, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => this.toAdminStore(row, caller),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  async get(caller: AuthenticatedUser, storeId: string): Promise<AdminStoreResponse> {
    this.assertAdmin(caller);
    const row = UUID_SHAPE.test(storeId) ? await this.repo.findById(storeId) : null;
    if (row === null) throw Errors.notFound('store');
    return this.toAdminStore(row, caller);
  }

  /** pending/suspended/closed → approved. Stamps approver; never opens the store. */
  approve(
    caller: AuthenticatedUser,
    storeId: string,
    body: ApproveStoreBody,
    context: { ip?: string | null },
  ): Promise<AdminStoreResponse> {
    return this.transition(caller, storeId, 'approve', body.reason, context);
  }

  /** approved → suspended, forcing `is_open` false. Reason required (schema). */
  suspend(
    caller: AuthenticatedUser,
    storeId: string,
    body: SuspendStoreBody,
    context: { ip?: string | null },
  ): Promise<AdminStoreResponse> {
    return this.transition(caller, storeId, 'suspend', body.reason, context);
  }

  /** pending/approved/suspended → closed, forcing `is_open` false. Reason required. */
  close(
    caller: AuthenticatedUser,
    storeId: string,
    body: CloseStoreBody,
    context: { ip?: string | null },
  ): Promise<AdminStoreResponse> {
    return this.transition(caller, storeId, 'close', body.reason, context);
  }

  /**
   * Sets the commission rate in any status (a rate can be agreed
   * before approval). Trigger-audited when the rate actually
   * changes; the current rate is a no-op success.
   */
  async updateCommission(
    caller: AuthenticatedUser,
    storeId: string,
    body: UpdateStoreCommissionBody,
  ): Promise<AdminStoreResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(storeId)) throw Errors.notFound('store');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, storeId);
      if (current === null) throw Errors.notFound('store');
      const updated = await this.repo.updateCommission(client, storeId, body.commissionRate);
      if (updated === null) throw Errors.notFound('store');
      return updated;
    });
    return this.toAdminStore(row, caller);
  }

  private async transition(
    caller: AuthenticatedUser,
    storeId: string,
    action: StoreTransitionAction,
    reason: string | undefined,
    context: { ip?: string | null },
  ): Promise<AdminStoreResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(storeId)) throw Errors.notFound('store');
    const rule = STORE_TRANSITIONS[action];
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, storeId);
      if (current === null) throw Errors.notFound('store');
      if (!canTransition(action, current.status)) {
        throw new AppError('STORE_STATUS_CONFLICT', {
          fromStatus: current.status,
          toStatus: rule.to,
        });
      }
      const updated = await this.repo.transition(client, storeId, action, rule.from, caller.id);
      if (updated === null) {
        // The locked check passed but the UPDATE predicate refused:
        // the row moved under us anyway. Same answer as an illegal
        // transition from the status we read.
        throw new AppError('STORE_STATUS_CONFLICT', {
          fromStatus: current.status,
          toStatus: rule.to,
        });
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTION[action],
        entityType: 'store',
        entityId: storeId,
        oldData: { status: current.status, isOpen: current.is_open },
        data: {
          fromStatus: current.status,
          toStatus: rule.to,
          ...(reason === undefined ? {} : { reason }),
        },
        ip: context.ip ?? null,
      });
      // T7.06 (see header). Keyed by the transition stamp: a
      // store can be suspended, re-approved and suspended again,
      // and each decision notifies once.
      const recipients = await this.notifications.storeUserIds(client, storeId, 'managers');
      await this.notifications.enqueueMany(
        client,
        recipients.map((userId) => ({
          userId,
          templateKey: NOTIFICATION_TEMPLATE[action],
          params: { storeNameEn: updated.name_en, storeNameNe: updated.name_ne },
          dedupeKey: `store.${action}:${storeId}:${updated.updated_at.toISOString()}`,
          data: { entityType: 'store', entityId: storeId, storeId },
        })),
      );
      return updated;
    });
    return this.toAdminStore(row, caller);
  }

  /** Defence in depth: the global RolesGuard already said admin-only. */
  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }

  private toAdminStore(row: AdminStoreRow, caller: AuthenticatedUser): AdminStoreResponse {
    return {
      ...toStoreResponse(row, caller, this.storage),
      owner: {
        id: row.owner_id,
        fullName: row.owner_full_name,
        phone: row.owner_phone,
        status: row.owner_status,
      },
      productCount: row.product_count,
      staffCount: row.staff_count,
    };
  }
}
