import { Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type {
  CreateMovementBody,
  CreateMovementResponse,
  InventoryItemResponse,
  InventoryListQuery,
  MovementListQuery,
  MovementResponse,
  UpdateThresholdBody,
} from '../../openapi/schemas/inventory.schema.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { quantityToMilli } from '../products/variant-rules.js';
import { movementSignViolations } from './inventory-rules.js';
import {
  InventoryRepository,
  type InventoryItemRow,
  type InventoryStoreRow,
  type MovementRow,
} from './inventory.repository.js';

/**
 * Store inventory (T3.08): stock positions, store-written movements,
 * the low-stock threshold, and movement history.
 *
 * Audience: reads are admin, the owner, or any staff of the store
 * (plain staff count stock); writes — movements and the threshold —
 * are admin, owner or **manager**, plain staff get 403 (the store
 * was listed to them), and a cross-store probe gets the ownership
 * 404 on every verb, including a product id under the wrong store.
 * Nothing is public: exact stock is the store's business, shoppers
 * keep the products `inStock` flag. Writes are allowed in any store
 * status and on an inactive product (stocking before approval /
 * activation, the products pattern); only a missing/deleted store
 * or product refuses. History additionally keeps soft-deleted
 * products' movements — the ledger outlives the catalog entry.
 *
 * Stock itself is never written here. A movement is one INSERT into
 * the append-only ledger and the `apply_inventory_movement` trigger
 * maintains `inventory` under its row lock; a movement that would
 * drive on-hand below zero or below `reserved_qty` fails the
 * inventory CHECKs and surfaces as 409 `OUT_OF_STOCK` via
 * `db-error-mapper`, never a 500 and never a pre-check race. The
 * threshold goes through the 0006 `set_low_stock_threshold`
 * SECURITY DEFINER function (ADR 0021), which re-verifies the
 * actor's store membership inside the database; direct `inventory`
 * writes stay revoked (0002).
 *
 * Audit: a movement writes **no** `audit_logs` row — the ledger row
 * itself is the audit trail (append-only, `created_by`, note,
 * timestamp), and a second row would be a duplicate that can only
 * disagree. The threshold has no ledger, so it is API-audited
 * (`inventory.threshold_update`, entity `inventory`, entity id the
 * product) inside the write transaction; a no-op PATCH writes
 * nothing. There is no audit trigger on `inventory` to duplicate.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InventoryAuditContext {
  ip?: string | null;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly db: DbService,
    private readonly repo: InventoryRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  // ---- reads (admin / owner / any staff) -------------------------------------

  async list(
    caller: AuthenticatedUser,
    storeId: string,
    query: InventoryListQuery,
  ): Promise<CursorPage<InventoryItemResponse>> {
    await this.assertReadable(caller, storeId);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ s: number; n: string; id: string }>(query.cursor, {
            s: 'number',
            n: 'string',
            id: 'string',
          });
    if (cursor !== null && !UUID_SHAPE.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.listItems(storeId, {
      cursor,
      fetchLimit: limit + 1,
      lowStock: query.lowStock,
    });
    return cursorPage(rows, limit, toInventoryItemResponse, (row) => ({
      s: row.sort_order,
      n: row.name_en,
      id: row.product_id,
    }));
  }

  async get(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
  ): Promise<InventoryItemResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    const row = await this.repo.findItem(storeId, productId);
    if (row === null) throw Errors.notFound('product');
    return toInventoryItemResponse(row);
  }

  async listMovements(
    caller: AuthenticatedUser,
    storeId: string,
    query: MovementListQuery,
  ): Promise<CursorPage<MovementResponse>> {
    await this.assertReadable(caller, storeId);
    if (query.productId !== undefined) {
      // A filter naming another store's product is the cross-store
      // 404, not an empty page that confirms the id exists nowhere
      // here. Soft-deleted products of this store keep their history.
      const inStore = await this.repo.productInStore(null, storeId, query.productId, false);
      if (!inStore) throw Errors.notFound('product');
    }
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ id: string }>(query.cursor, { id: 'string' });
    if (cursor !== null && !/^\d+$/.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.listMovements(storeId, {
      productId: query.productId,
      reason: query.reason,
      cursorId: cursor?.id ?? null,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toMovementResponse, (row) => ({ id: row.id }));
  }

  // ---- writes (admin / owner / manager) ---------------------------------------

  /**
   * Records one store movement and returns it with the balances the
   * trigger produced, read back in the same transaction.
   *
   * The store row is deliberately **not** locked here (unlike the
   * catalog writes): receiving stock for many products must not
   * serialize on one store row, and it does not need to — the
   * trigger's UPDATE locks the product's inventory row, which is
   * the serialization point that makes parallel movements against
   * one product safe and the `OUT_OF_STOCK` answer true. Access is
   * re-checked inside the transaction; a staff removal racing the
   * insert can at worst attribute one movement to the just-removed
   * manager (`created_by` names them), it cannot move another
   * store's stock.
   */
  async createMovement(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateMovementBody,
  ): Promise<CreateMovementResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();

    return this.db.withTx(caller.id, async (client) => {
      const store = await this.repo.findStoreTx(client, storeId, caller.id);
      this.assertWritable(caller, store);
      const inStore = await this.repo.productInStore(client, storeId, body.productId, true);
      if (!inStore) throw Errors.notFound('product');

      const violations = movementSignViolations(body.reason, body.quantity);
      if (violations.length > 0) throw Errors.validation(violations);

      // T7.06: crossing into low stock alerts owner + all staff,
      // judged against the state before this movement.
      const lowStockBefore = await this.notifications.lowStockSnapshot(client, [body.productId]);
      const movement = await this.repo.insertMovement(client, storeId, {
        productId: body.productId,
        reason: body.reason,
        quantity: body.quantity,
        note: body.note ?? null,
        createdBy: caller.id,
      });
      const item = await this.repo.findItemTx(client, storeId, body.productId);
      if (item === null) throw new Error('inventory row vanished in its transaction');
      await this.notifications.notifyLowStockCrossings(
        client,
        lowStockBefore,
        `movement-${movement.id}`,
      );
      return { movement: toMovementResponse(movement), inventory: toInventoryItemResponse(item) };
    });
  }

  /**
   * Sets the low-stock threshold — the only inventory PATCH. The
   * store row is locked (a config write, low frequency, the catalog
   * pattern) and the 0006 definer function re-verifies membership
   * from `app.user_id` before writing the one column. A threshold
   * spelled differently but equal (`"5"` over `"5.000"`) is a no-op:
   * no function call, no audit row.
   */
  async updateThreshold(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    body: UpdateThresholdBody,
    context: InventoryAuditContext = {},
  ): Promise<InventoryItemResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.repo.lockStore(client, storeId, caller.id);
      this.assertWritable(caller, store);
      const current = await this.repo.findItemTx(client, storeId, productId);
      if (current === null) throw Errors.notFound('product');
      if (
        quantityToMilli(body.lowStockThreshold) === quantityToMilli(current.low_stock_threshold)
      ) {
        return current;
      }
      const { previous_threshold } = await this.repo.setThreshold(
        client,
        storeId,
        productId,
        body.lowStockThreshold,
      );
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.inventoryThresholdUpdate,
        entityType: 'inventory',
        entityId: productId,
        oldData: { storeId, lowStockThreshold: previous_threshold },
        data: { storeId, lowStockThreshold: body.lowStockThreshold },
        ip: context.ip ?? null,
      });
      const updated = await this.repo.findItemTx(client, storeId, productId);
      if (updated === null) throw new Error('inventory row vanished in its transaction');
      // T7.06: raising the threshold past on-hand is a crossing
      // too; `current` is the before-state.
      await this.notifications.notifyLowStockCrossings(
        client,
        [
          {
            productId,
            storeId,
            productNameEn: current.name_en,
            productNameNe: current.name_ne,
            quantityOnHand: current.quantity_on_hand,
            lowStock: current.low_stock,
          },
        ],
        `threshold-${updated.updated_at.toISOString()}`,
      );
      return updated;
    });
    return toInventoryItemResponse(row);
  }

  // ---- internals -----------------------------------------------------------------

  /** Route roles already enforce this; the service repeats it for future callers. */
  private assertWriteRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  /** Admin, owner or any staff may read; everyone else the ownership 404. */
  private async assertReadable(caller: AuthenticatedUser, storeId: string): Promise<void> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    const store = await this.repo.findStore(storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role !== null) {
      return;
    }
    ownershipFailure();
  }

  /** Admin, owner or manager may write; plain staff 403, anyone else 404. */
  private assertWritable(
    caller: AuthenticatedUser,
    store: InventoryStoreRow | null,
  ): asserts store is InventoryStoreRow {
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }
}

/** Row to wire shape, field by field — never a spread of the row. Decimals stay strings. */
export function toInventoryItemResponse(row: InventoryItemRow): InventoryItemResponse {
  return {
    productId: row.product_id,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    baseUnit: row.base_unit,
    isActive: row.is_active,
    quantityOnHand: row.quantity_on_hand,
    reservedQty: row.reserved_qty,
    availableQty: row.available_qty,
    lowStockThreshold: row.low_stock_threshold,
    lowStock: row.low_stock,
    inStock: row.in_stock,
    updatedAt: row.updated_at.toISOString(),
  };
}

export function toMovementResponse(row: MovementRow): MovementResponse {
  return {
    id: row.id,
    productId: row.product_id,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    reason: row.reason,
    quantity: row.qty_change,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
  };
}
