import { Injectable } from '@nestjs/common';
import type { BatchStatus, ProductUnit } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `stock_batches` statements T3.09 needs.
 *
 * Database facts that shape this module (0001/0002):
 *
 *   - **No `deleted_at`, no `created_at`/`updated_at`** — only
 *     `received_at`. DELETE therefore discards (`status =
 *     'discarded'`, returning the row; the variants pattern), and
 *     `order_items.batch_id` keeps referencing the row it picked
 *     from. There is no audit trigger on the table, so batch events
 *     are API-written (`batch.create/update/expire`).
 *   - `app_backend` holds full CRUD on the table: 0002 revokes
 *     writes on `inventory`, the ledgers and wallets, but not on
 *     `stock_batches` — batches are visibility, not stock (G8), so
 *     no definer function is needed. The CHECKs
 *     (`quantity > 0`, `chk_remaining_le_quantity`,
 *     `chk_batch_dates`) are the race backstop, mapped to 422.
 *   - Dates are selected `::text`: `pg` would otherwise parse a
 *     `DATE` into a JavaScript `Date` at local midnight, and a
 *     calendar date must cross the wire as the calendar date it is.
 *   - List order is expiry order — `COALESCE(expiry_date,
 *     'infinity')`, then `received_at`, then `id` — so undated
 *     batches sort last and the keyset predicate is a plain row
 *     comparison (a NULL in the compared tuple would make it
 *     evaluate to NULL and silently end the walk). The cursor
 *     carries `received_at` formatted in SQL with microsecond
 *     precision, because a JS `Date` truncates to milliseconds
 *     (the pagination convention).
 *
 * Every read joins through the product to the store in the path, so
 * a batch (or product) id from another store is simply not found
 * (cross-store 404), and a soft-deleted product's batches are gone
 * from every API view with it.
 */

export interface BatchStoreRow extends Row {
  id: string;
  owner_id: string;
  status: 'pending' | 'approved' | 'suspended' | 'closed';
  staff_role: 'manager' | 'staff' | null;
}

export interface BatchRow extends Row {
  id: string;
  product_id: string;
  batch_number: string | null;
  /** NUMERIC(12,3) as a string, e.g. '25.500'. */
  quantity: string;
  remaining_qty: string;
  /** NUMERIC(12,2) as a string, e.g. '42.50'. */
  cost_price: string | null;
  /** `YYYY-MM-DD` (selected `::text`), never a JS Date. */
  harvest_date: string | null;
  expiry_date: string | null;
  status: BatchStatus;
  supplier_name: string | null;
  received_at: Date;
  /** `received_at` with microseconds, for the keyset cursor. */
  received_at_cursor: string;
}

export interface NearExpiryRow extends BatchRow {
  name_en: string;
  name_ne: string;
  base_unit: ProductUnit;
}

/** Writable batch fields, already validated. Decimals/dates are wire strings. */
export interface BatchFields {
  batchNumber?: string | null;
  quantity?: string;
  remainingQty?: string;
  costPrice?: string | null;
  harvestDate?: string | null;
  expiryDate?: string | null;
  supplierName?: string | null;
  status?: BatchStatus;
}

const BATCH_COLUMNS = `b.id, b.product_id, b.batch_number, b.quantity,
  b.remaining_qty, b.cost_price, b.harvest_date::text AS harvest_date,
  b.expiry_date::text AS expiry_date, b.status, b.supplier_name,
  b.received_at,
  to_char(b.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS received_at_cursor`;

const BATCH_FROM = `FROM stock_batches b
  JOIN products p ON p.id = b.product_id`;

/** The same columns unqualified, for `INSERT ... RETURNING`. */
const BATCH_COLUMNS_PLAIN = `id, product_id, batch_number, quantity,
  remaining_qty, cost_price, harvest_date::text AS harvest_date,
  expiry_date::text AS expiry_date, status, supplier_name, received_at,
  to_char(received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS received_at_cursor`;

/**
 * Field-to-column allowlist for the partial update. Identifiers come
 * only from this constant map, never from caller input (roadmap §3
 * rule 2); values are always bind parameters.
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof BatchFields, string]> = [
  ['batchNumber', 'batch_number'],
  ['quantity', 'quantity'],
  ['remainingQty', 'remaining_qty'],
  ['costPrice', 'cost_price'],
  ['harvestDate', 'harvest_date'],
  ['expiryDate', 'expiry_date'],
  ['supplierName', 'supplier_name'],
  ['status', 'status'],
];

@Injectable()
export class BatchesRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The live store plus the caller's staff role in it (null when the
   * caller is not staff), or null when the store is missing/deleted.
   * The inventory pattern: one query decides read/write access, the
   * service interprets it.
   */
  async findStore(storeId: string, callerId: string): Promise<BatchStoreRow | null> {
    return this.db.queryOne<BatchStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** As {@link findStore}, locking the store row for a write transaction. */
  async lockStore(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<BatchStoreRow | null> {
    const { rows } = await client.query<BatchStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL
        FOR UPDATE OF s`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  /** Whether a live product belongs to this store (inactive counts; deleted does not). */
  async productInStore(storeId: string, productId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ found: number }>(
      `SELECT 1 AS found FROM products
        WHERE store_id = $1 AND id = $2 AND deleted_at IS NULL
        LIMIT 1`,
      [storeId, productId],
    );
    return row !== null;
  }

  /** The live product of this store, locked for a write; null is the cross-store 404. */
  async lockProduct(
    client: TxClient,
    storeId: string,
    productId: string,
  ): Promise<{ id: string } | null> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM products
        WHERE store_id = $1 AND id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [storeId, productId],
    );
    return rows[0] ?? null;
  }

  /**
   * One keyset page of a product's batches in expiry order (soonest
   * first, undated last, then received order), optionally one status.
   */
  async list(
    storeId: string,
    productId: string,
    options: {
      status?: BatchStatus;
      cursor: { e: string; r: string; id: string } | null;
      fetchLimit: number;
    },
  ): Promise<BatchRow[]> {
    return this.db.query<BatchRow>(
      `SELECT ${BATCH_COLUMNS} ${BATCH_FROM}
        WHERE p.store_id = $1 AND b.product_id = $2 AND p.deleted_at IS NULL
          AND ($3::batch_status IS NULL OR b.status = $3::batch_status)
          AND ($4::text IS NULL
               OR (COALESCE(b.expiry_date, 'infinity'::date), b.received_at, b.id)
                  > ($4::date, $5::timestamptz, $6::uuid))
        ORDER BY COALESCE(b.expiry_date, 'infinity'::date) ASC,
                 b.received_at ASC, b.id ASC
        LIMIT $7`,
      [
        storeId,
        productId,
        options.status ?? null,
        options.cursor?.e ?? null,
        options.cursor?.r ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /** One batch of this store's live product, or null. Cross-store ids are not found. */
  async findById(storeId: string, productId: string, batchId: string): Promise<BatchRow | null> {
    return this.db.queryOne<BatchRow>(
      `SELECT ${BATCH_COLUMNS} ${BATCH_FROM}
        WHERE p.store_id = $1 AND b.product_id = $2 AND b.id = $3
          AND p.deleted_at IS NULL`,
      [storeId, productId, batchId],
    );
  }

  /** One batch of this product, locked for the transaction. */
  async lockById(client: TxClient, productId: string, batchId: string): Promise<BatchRow | null> {
    const { rows } = await client.query<BatchRow>(
      `SELECT ${BATCH_COLUMNS} FROM stock_batches b
        WHERE b.product_id = $1 AND b.id = $2
        FOR UPDATE OF b`,
      [productId, batchId],
    );
    return rows[0] ?? null;
  }

  /**
   * One keyset page of the store's `available` batches expiring on
   * or before `horizon` (a Kathmandu calendar date; overdue batches
   * included and first), soonest expiry first, product named.
   * Soft-deleted products are excluded with their batches.
   */
  async listNearExpiry(
    storeId: string,
    options: {
      horizon: string;
      cursor: { e: string; id: string } | null;
      fetchLimit: number;
    },
  ): Promise<NearExpiryRow[]> {
    return this.db.query<NearExpiryRow>(
      `SELECT ${BATCH_COLUMNS}, p.name_en, p.name_ne, p.base_unit ${BATCH_FROM}
        WHERE p.store_id = $1 AND p.deleted_at IS NULL
          AND b.status = 'available'
          AND b.expiry_date IS NOT NULL
          AND b.expiry_date <= $2::date
          AND ($3::text IS NULL OR (b.expiry_date, b.id) > ($3::date, $4::uuid))
        ORDER BY b.expiry_date ASC, b.id ASC
        LIMIT $5`,
      [
        storeId,
        options.horizon,
        options.cursor?.e ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  async insert(
    client: TxClient,
    productId: string,
    fields: Required<Pick<BatchFields, 'quantity' | 'remainingQty' | 'status'>> & BatchFields,
  ): Promise<BatchRow> {
    const { rows } = await client.query<BatchRow>(
      `INSERT INTO stock_batches
         (product_id, batch_number, quantity, remaining_qty, cost_price,
          harvest_date, expiry_date, status, supplier_name)
       VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric,
               $6::date, $7::date, $8::batch_status, $9)
       RETURNING ${BATCH_COLUMNS_PLAIN}`,
      [
        productId,
        fields.batchNumber ?? null,
        fields.quantity,
        fields.remainingQty,
        fields.costPrice ?? null,
        fields.harvestDate ?? null,
        fields.expiryDate ?? null,
        fields.status,
        fields.supplierName ?? null,
      ],
    );
    const inserted = rows[0];
    if (!inserted) throw new Error('INSERT into stock_batches returned no row');
    return inserted;
  }

  /**
   * Applies the present fields and returns the row. The caller holds
   * the store/product/batch locks and has already decided the change
   * is legal and non-empty.
   */
  async update(
    client: TxClient,
    productId: string,
    batchId: string,
    fields: BatchFields,
  ): Promise<BatchRow> {
    const assignments: string[] = [];
    const params: unknown[] = [productId, batchId];
    for (const [field, column] of UPDATE_COLUMNS) {
      const value = fields[field];
      if (value === undefined) continue;
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    }
    if (assignments.length > 0) {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE stock_batches SET ${assignments.join(', ')}
          WHERE product_id = $1 AND id = $2
          RETURNING id`,
        params,
      );
      if (!rows[0]) throw new Error('UPDATE stock_batches returned no row');
    }
    const row = await this.lockById(client, productId, batchId);
    if (!row) throw new Error('UPDATE stock_batches: row vanished under its lock');
    return row;
  }
}
