import { Injectable } from '@nestjs/common';
import type { InventoryReason, ProductUnit, StoreInventoryReason } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The inventory statements T3.08 needs.
 *
 * Two database facts shape this module (0001/0002):
 *
 *   - `inventory` is written only by the `apply_inventory_movement`
 *     trigger (and, for `low_stock_threshold` alone, the 0006
 *     SECURITY DEFINER function). `app_backend` holds no
 *     INSERT/UPDATE/DELETE on it, so there is deliberately no
 *     balance-writing statement here to write.
 *   - A movement is one INSERT into the append-only
 *     `inventory_movements` ledger; the trigger updates the balance
 *     in the same transaction, locking the inventory row as it does
 *     (an UPDATE's row lock), which is what serializes parallel
 *     movements against one product. The CHECKs on `inventory`
 *     (`quantity_on_hand >= 0`, `chk_reserved_le_onhand`) then decide
 *     `OUT_OF_STOCK` under that lock — the API never pre-checks a
 *     balance it would have to race.
 *
 * Every read is scoped through `products.store_id`, so a product id
 * from another store is simply not found (cross-store 404).
 */

export interface InventoryStoreRow extends Row {
  id: string;
  owner_id: string;
  status: 'pending' | 'approved' | 'suspended' | 'closed';
  staff_role: 'manager' | 'staff' | null;
}

export interface InventoryItemRow extends Row {
  product_id: string;
  name_en: string;
  name_ne: string;
  base_unit: ProductUnit;
  is_active: boolean;
  sort_order: number;
  quantity_on_hand: string;
  reserved_qty: string;
  available_qty: string;
  low_stock_threshold: string;
  low_stock: boolean;
  in_stock: boolean;
  updated_at: Date;
}

export interface MovementRow extends Row {
  /** BIGSERIAL: `pg` returns it as a string, and it stays one. */
  id: string;
  product_id: string;
  name_en: string;
  name_ne: string;
  reason: InventoryReason;
  qty_change: string;
  note: string | null;
  created_by: string | null;
  created_at: Date;
}

const ITEM_COLUMNS = `p.id AS product_id, p.name_en, p.name_ne, p.base_unit,
  p.is_active, p.sort_order,
  i.quantity_on_hand, i.reserved_qty,
  (i.quantity_on_hand - i.reserved_qty) AS available_qty,
  i.low_stock_threshold,
  (i.low_stock_threshold > 0 AND i.quantity_on_hand <= i.low_stock_threshold) AS low_stock,
  (i.quantity_on_hand - i.reserved_qty) > 0 AS in_stock,
  i.updated_at`;

const ITEM_FROM = `FROM products p
  JOIN inventory i ON i.product_id = p.id`;

const MOVEMENT_COLUMNS = `m.id, m.product_id, p.name_en, p.name_ne, m.reason,
  m.qty_change, m.note, m.created_by, m.created_at`;

@Injectable()
export class InventoryRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The live store plus the caller's staff role in it (null when the
   * caller is not staff), or null when the store is missing/deleted.
   * The products pattern: one query decides read/write access, the
   * service interprets it.
   */
  async findStore(storeId: string, callerId: string): Promise<InventoryStoreRow | null> {
    return this.db.queryOne<InventoryStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** As {@link findStore}, inside a write transaction (no lock — see service). */
  async findStoreTx(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<InventoryStoreRow | null> {
    const { rows } = await client.query<InventoryStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  /** As {@link findStore}, locking the store row for the threshold transaction. */
  async lockStore(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<InventoryStoreRow | null> {
    const { rows } = await client.query<InventoryStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL
        FOR UPDATE OF s`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  /**
   * One keyset page of the store's live products (inactive included —
   * a management surface) in shelf order, with stock positions.
   */
  async listItems(
    storeId: string,
    options: {
      cursor: { s: number; n: string; id: string } | null;
      fetchLimit: number;
      /** T3.09 console low-stock list: true = only low, false = only not-low. */
      lowStock?: boolean;
    },
  ): Promise<InventoryItemRow[]> {
    return this.db.query<InventoryItemRow>(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
        WHERE p.store_id = $1 AND p.deleted_at IS NULL
          AND ($6::boolean IS NULL
               OR (i.low_stock_threshold > 0
                   AND i.quantity_on_hand <= i.low_stock_threshold) = $6::boolean)
          AND ($2::int IS NULL OR (p.sort_order, p.name_en, p.id) > ($2::int, $3::text, $4::uuid))
        ORDER BY p.sort_order ASC, p.name_en ASC, p.id ASC
        LIMIT $5`,
      [
        storeId,
        options.cursor?.s ?? null,
        options.cursor?.n ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
        options.lowStock ?? null,
      ],
    );
  }

  /** One live product's stock position in this store, or null. */
  async findItem(storeId: string, productId: string): Promise<InventoryItemRow | null> {
    return this.db.queryOne<InventoryItemRow>(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
        WHERE p.store_id = $1 AND p.id = $2 AND p.deleted_at IS NULL`,
      [storeId, productId],
    );
  }

  /** As {@link findItem}, inside the caller's transaction. */
  async findItemTx(
    client: TxClient,
    storeId: string,
    productId: string,
  ): Promise<InventoryItemRow | null> {
    const { rows } = await client.query<InventoryItemRow>(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
        WHERE p.store_id = $1 AND p.id = $2 AND p.deleted_at IS NULL`,
      [storeId, productId],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether a product belongs to this store. `liveOnly` for writes
   * and detail reads (a soft-deleted product is gone); history
   * passes false, because the ledger outlives the catalog entry.
   */
  async productInStore(
    client: TxClient | null,
    storeId: string,
    productId: string,
    liveOnly: boolean,
  ): Promise<boolean> {
    const sql = `SELECT 1 AS found FROM products
        WHERE store_id = $1 AND id = $2 AND ($3::boolean = false OR deleted_at IS NULL)
        LIMIT 1`;
    const params = [storeId, productId, liveOnly];
    if (client === null) {
      const row = await this.db.queryOne<{ found: number }>(sql, params);
      return row !== null;
    }
    const { rows } = await client.query<{ found: number }>(sql, params);
    return rows.length === 1;
  }

  /**
   * Inserts one ledger row; the trigger applies it to `inventory`
   * before this returns (or refuses the whole transaction with the
   * CHECK that maps to `OUT_OF_STOCK`). `created_by` is the caller.
   * Reserved stock is unreachable: store reasons never name the
   * reservation branch of the trigger.
   */
  async insertMovement(
    client: TxClient,
    storeId: string,
    fields: {
      productId: string;
      reason: StoreInventoryReason;
      quantity: string;
      note: string | null;
      createdBy: string;
    },
  ): Promise<MovementRow> {
    const { rows } = await client.query<MovementRow>(
      `WITH inserted AS (
         INSERT INTO inventory_movements(product_id, reason, qty_change, note, created_by)
         VALUES ($2, $3, $4, $5, $6)
         RETURNING id, product_id, reason, qty_change, note, created_by, created_at
       )
       SELECT m.id, m.product_id, p.name_en, p.name_ne, m.reason,
              m.qty_change, m.note, m.created_by, m.created_at
         FROM inserted m
         JOIN products p ON p.id = m.product_id AND p.store_id = $1`,
      [storeId, fields.productId, fields.reason, fields.quantity, fields.note, fields.createdBy],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into inventory_movements returned no row');
    return row;
  }

  /**
   * One keyset page of movement history, newest first in ledger
   * order (`id` descending — see 0006 for why the cursor is the id,
   * not `created_at`). Includes database-written order movements and
   * movements of soft-deleted products of this store.
   */
  async listMovements(
    storeId: string,
    options: {
      productId?: string;
      reason?: InventoryReason;
      cursorId: string | null;
      fetchLimit: number;
    },
  ): Promise<MovementRow[]> {
    return this.db.query<MovementRow>(
      `SELECT ${MOVEMENT_COLUMNS}
         FROM inventory_movements m
         JOIN products p ON p.id = m.product_id
        WHERE p.store_id = $1
          AND ($2::uuid IS NULL OR m.product_id = $2::uuid)
          AND ($3::inventory_reason IS NULL OR m.reason = $3::inventory_reason)
          AND ($4::bigint IS NULL OR m.id < $4::bigint)
        ORDER BY m.id DESC
        LIMIT $5`,
      [
        storeId,
        options.productId ?? null,
        options.reason ?? null,
        options.cursorId,
        options.fetchLimit,
      ],
    );
  }

  /**
   * Sets the low-stock threshold through the 0006 SECURITY DEFINER
   * function — the only inventory write `app_backend` may make, and
   * only for an actor the function itself verifies (admin, owner or
   * manager of this store, from `app.user_id`). Returns the previous
   * threshold for the audit row.
   */
  async setThreshold(
    client: TxClient,
    storeId: string,
    productId: string,
    threshold: string,
  ): Promise<{ previous_threshold: string; low_stock_threshold: string }> {
    const { rows } = await client.query<{
      previous_threshold: string;
      low_stock_threshold: string;
    }>(
      `SELECT previous_threshold, low_stock_threshold
          FROM set_low_stock_threshold($1::uuid, $2::uuid, $3::numeric)`,
      [storeId, productId, threshold],
    );
    const row = rows[0];
    if (!row) throw new Error('set_low_stock_threshold returned no row');
    return row;
  }
}
