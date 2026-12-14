import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { ReturnsCursor } from './returns.rules.js';

/**
 * The return statements (T5.06): the claim insert, the customer
 * list and store queue, the detail read, the status transitions,
 * and the two completion writes (the `refunds` row, the
 * replacement order).
 *
 * Ownership is a WHERE clause, not a load-then-compare: customer
 * reads filter `customer_id = $caller`, store reads join the
 * order and filter its `store_id`, so another customer's return
 * and a nonexistent id are the same empty result.
 *
 * The claimed amount is not a column: it derives from the frozen
 * order snapshot (line totals, coupon, fulfilled quantities) by
 * `returns.rules.ts`, so the claim lines travel with every read
 * and the figure can never disagree with the order it claims
 * against. Completion recomputes it under the return row lock and
 * writes it onto the refund row, which is where it becomes a
 * stored fact.
 */

/** One return with its order/customer/settlement facts. */
export interface ReturnRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  customer_id: string;
  customer_full_name: string;
  customer_phone: string;
  status: string;
  reason: string;
  description: string | null;
  resolution: string;
  subtotal: string;
  discount_total: string;
  refund_id: string | null;
  replacement_order_id: string | null;
  replacement_order_number: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
  item_count: number;
  photo_count: number;
  /** Original-order snapshot a replacement order copies. */
  delivery_address_id: string | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_address_text: string;
  latitude: number;
  longitude: number;
  delivery_instructions: string | null;
}

/** One claimed line with the snapshot facts the amount derives from. */
export interface ClaimLineRow extends Row {
  return_request_id: string;
  order_item_id: string;
  variant_id: string;
  product_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  /** Claimed quantity, 3dp. */
  quantity: string;
  /** Delivered quantity (`quantity_fulfilled`, else ordered), 3dp. */
  quantity_fulfilled: string;
  unit_price: string;
  line_total: string;
}

/** The order a claim judges, locked for the claim transaction. */
export interface ClaimOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  status: string;
  delivered_at: Date | null;
  subtotal: string;
  discount_total: string;
}

/** One order line as claim validation judges it. */
export interface ClaimableItemRow extends Row {
  id: string;
  variant_id: string;
  product_id: string;
  product_name_en: string;
  quantity_fulfilled: string;
  line_total: string;
  is_returnable: boolean;
  is_refundable: boolean;
  return_window_hours: number;
  /** Quantity already claimed by live (not rejected/cancelled) returns, 3dp. */
  already_claimed: string;
}

/** The live store + the caller's staff role, for the access decision. */
export interface ReturnStoreRow extends Row {
  id: string;
  owner_id: string;
  staff_role: 'manager' | 'staff' | null;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const RETURN_SELECT = `
  SELECT rr.id, rr.order_id, o.order_number::text AS order_number,
         o.store_id, rr.customer_id, u.full_name AS customer_full_name,
         u.phone AS customer_phone, rr.status::text AS status,
         rr.reason::text AS reason, rr.description,
         rr.resolution::text AS resolution,
         o.subtotal::text AS subtotal,
         o.discount_total::text AS discount_total,
         rf.id AS refund_id,
         repl.id AS replacement_order_id,
         repl.order_number::text AS replacement_order_number,
         rr.reviewed_by,
         to_char(rr.reviewed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS reviewed_at,
         rr.review_note,
         to_char(rr.created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
         to_char(rr.updated_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS updated_at,
         to_char(rr.created_at AT TIME ZONE 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor,
         (SELECT count(*)::int FROM return_request_items ri
           WHERE ri.return_request_id = rr.id) AS item_count,
         (SELECT count(*)::int FROM return_request_photos rp
           WHERE rp.return_request_id = rr.id) AS photo_count,
         o.delivery_address_id, o.recipient_name, o.recipient_phone,
         o.delivery_address_text,
         ST_Y(o.delivery_location::geometry) AS latitude,
         ST_X(o.delivery_location::geometry) AS longitude,
         o.delivery_instructions
    FROM return_requests rr
    JOIN orders o ON o.id = rr.order_id
    JOIN users u ON u.id = rr.customer_id
    LEFT JOIN LATERAL (
      SELECT id FROM refunds WHERE return_request_id = rr.id
       ORDER BY created_at DESC, id DESC LIMIT 1
    ) rf ON true
    LEFT JOIN orders repl ON repl.replacement_return_id = rr.id`;

const CLAIM_LINES_SELECT = `
  SELECT ri.return_request_id, ri.order_item_id, oi.variant_id,
         pv.product_id, oi.product_name_en, oi.product_name_ne,
         oi.variant_name_en, oi.variant_name_ne, oi.unit::text AS unit,
         ri.quantity::text AS quantity,
         COALESCE(oi.quantity_fulfilled, oi.quantity)::text
           AS quantity_fulfilled,
         oi.unit_price::text AS unit_price,
         oi.line_total::text AS line_total
    FROM return_request_items ri
    JOIN order_items oi ON oi.id = ri.order_item_id
    JOIN product_variants pv ON pv.id = oi.variant_id`;

@Injectable()
export class ReturnsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The caller's order, locked. The lock serialises one order's
   * claims: `guard_return_item` sums prior claims without locking,
   * so two concurrent claims could both pass the cumulative cap —
   * under this lock the second reads the first's committed claim.
   * Null when the order is missing or another customer's (the one
   * ownership 404).
   */
  async lockOwnedOrder(
    client: TxClient,
    orderId: string,
    customerId: string,
  ): Promise<ClaimOrderRow | null> {
    const { rows } = await client.query<ClaimOrderRow>(
      `SELECT id, order_number::text AS order_number, store_id,
              status::text AS status, delivered_at,
              subtotal::text AS subtotal,
              discount_total::text AS discount_total
         FROM orders
        WHERE id = $1 AND customer_id = $2
        FOR UPDATE`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * The named lines of this order, with the quantity live claims
   * already hold against each — the cumulative cap's input,
   * mirroring `guard_return_item`'s sum (rejected/cancelled claims
   * free their quantities).
   */
  async claimableItems(
    client: TxClient,
    orderId: string,
    orderItemIds: readonly string[],
  ): Promise<ClaimableItemRow[]> {
    const { rows } = await client.query<ClaimableItemRow>(
      `SELECT oi.id, oi.variant_id, pv.product_id, oi.product_name_en,
              COALESCE(oi.quantity_fulfilled, oi.quantity)::text
                AS quantity_fulfilled,
              oi.line_total::text AS line_total,
              oi.is_returnable, oi.is_refundable, oi.return_window_hours,
              COALESCE((
                SELECT SUM(x.quantity)
                  FROM return_request_items x
                  JOIN return_requests r ON r.id = x.return_request_id
                 WHERE x.order_item_id = oi.id
                   AND r.status NOT IN ('rejected', 'cancelled')
              ), 0)::text AS already_claimed
         FROM order_items oi
         JOIN product_variants pv ON pv.id = oi.variant_id
        WHERE oi.order_id = $1 AND oi.id = ANY($2::uuid[])`,
      [orderId, orderItemIds],
    );
    return rows;
  }

  /** Inserts the claim in `requested`; the items/photos follow in the same transaction. */
  async insertReturn(
    client: TxClient,
    input: {
      orderId: string;
      customerId: string;
      reason: string;
      resolution: string;
      description: string | null;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO return_requests (order_id, customer_id, reason, resolution, description)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [input.orderId, input.customerId, input.reason, input.resolution, input.description],
    );
    return rows[0]!.id;
  }

  /**
   * All claimed lines in one statement. `guard_return_item` judges
   * each row (window, eligibility, cumulative quantity) — the
   * service's pre-checks answer with params first, the guard is
   * the race backstop and its prose maps to the same code.
   */
  async insertReturnItems(
    client: TxClient,
    returnId: string,
    items: readonly { orderItemId: string; quantity: string }[],
  ): Promise<void> {
    const values = items.map((_, i) => `($1, $${i * 2 + 2}, $${i * 2 + 3})`).join(', ');
    await client.query(
      `INSERT INTO return_request_items (return_request_id, order_item_id, quantity)
       VALUES ${values}`,
      [returnId, ...items.flatMap((item) => [item.orderItemId, item.quantity])],
    );
  }

  /**
   * Attaches evidence by file key (the table's shape). The keys
   * come from upload rows the service already verified as the
   * caller's own confirmed `return_photo` uploads, in this
   * transaction.
   */
  async insertReturnPhotos(
    client: TxClient,
    returnId: string,
    fileKeys: readonly string[],
  ): Promise<void> {
    if (fileKeys.length === 0) return;
    const values = fileKeys.map((_, i) => `($1, $${i + 2})`).join(', ');
    await client.query(
      `INSERT INTO return_request_photos (return_request_id, file_key) VALUES ${values}`,
      [returnId, ...fileKeys],
    );
  }

  /** One keyset page of the customer's returns, newest first. */
  async listCustomer(
    customerId: string,
    status: string | undefined,
    cursor: ReturnsCursor | null,
    fetchLimit: number,
  ): Promise<ReturnRow[]> {
    return this.db.query<ReturnRow>(
      `${RETURN_SELECT}
        WHERE rr.customer_id = $1
          AND ($2::return_status IS NULL OR rr.status = $2)
          AND ($3::timestamptz IS NULL
               OR (rr.created_at, rr.id) < ($3::timestamptz, $4::uuid))
        ORDER BY rr.created_at DESC, rr.id DESC
        LIMIT $5`,
      [customerId, status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** One keyset page of the store queue, oldest first — worked front to back. */
  async listStore(
    storeId: string,
    status: string | undefined,
    cursor: ReturnsCursor | null,
    fetchLimit: number,
  ): Promise<ReturnRow[]> {
    return this.db.query<ReturnRow>(
      `${RETURN_SELECT}
        WHERE o.store_id = $1
          AND ($2::return_status IS NULL OR rr.status = $2)
          AND ($3::timestamptz IS NULL
               OR (rr.created_at, rr.id) > ($3::timestamptz, $4::uuid))
        ORDER BY rr.created_at ASC, rr.id ASC
        LIMIT $5`,
      [storeId, status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /**
   * One keyset page of the global admin queue (T7.04), oldest
   * first — the store queue without the store scope, plus an
   * optional store filter. `status='requested'` here is exactly
   * the `returns` count in `GET /admin/queues`.
   */
  async listAdmin(
    filters: { status?: string; storeId?: string },
    cursor: ReturnsCursor | null,
    fetchLimit: number,
  ): Promise<ReturnRow[]> {
    return this.db.query<ReturnRow>(
      `${RETURN_SELECT}
        WHERE ($1::return_status IS NULL OR rr.status = $1)
          AND ($2::uuid IS NULL OR o.store_id = $2)
          AND ($3::timestamptz IS NULL
               OR (rr.created_at, rr.id) > ($3::timestamptz, $4::uuid))
        ORDER BY rr.created_at ASC, rr.id ASC
        LIMIT $5`,
      [
        filters.status ?? null,
        filters.storeId ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** One return scoped to its customer, or null (missing and another customer's alike). */
  async findForCustomer(
    returnId: string,
    customerId: string,
    client?: TxClient,
  ): Promise<ReturnRow | null> {
    const sql = `${RETURN_SELECT} WHERE rr.id = $1 AND rr.customer_id = $2`;
    if (client === undefined) return this.db.queryOne<ReturnRow>(sql, [returnId, customerId]);
    const { rows } = await client.query<ReturnRow>(sql, [returnId, customerId]);
    return rows[0] ?? null;
  }

  /** One return scoped to its store, or null. */
  async findForStore(
    returnId: string,
    storeId: string,
    client?: TxClient,
  ): Promise<ReturnRow | null> {
    const sql = `${RETURN_SELECT} WHERE rr.id = $1 AND o.store_id = $2`;
    if (client === undefined) return this.db.queryOne<ReturnRow>(sql, [returnId, storeId]);
    const { rows } = await client.query<ReturnRow>(sql, [returnId, storeId]);
    return rows[0] ?? null;
  }

  /**
   * One return scoped to its store, locked for the decision
   * transaction: a second reviewer's transition waits, then reads
   * the decided status and conflicts — completion in particular
   * can never write two refund rows or two replacement orders
   * (the unique replacement index is the second lock).
   */
  async lockForStore(
    client: TxClient,
    returnId: string,
    storeId: string,
  ): Promise<ReturnRow | null> {
    const { rows } = await client.query<ReturnRow>(
      `${RETURN_SELECT} WHERE rr.id = $1 AND o.store_id = $2 FOR UPDATE OF rr`,
      [returnId, storeId],
    );
    return rows[0] ?? null;
  }

  /** Claim lines for a page/detail of returns, name-ordered within each return. */
  async claimLines(returnIds: readonly string[], client?: TxClient): Promise<ClaimLineRow[]> {
    if (returnIds.length === 0) return [];
    const sql = `${CLAIM_LINES_SELECT}
        WHERE ri.return_request_id = ANY($1::uuid[])
        ORDER BY ri.return_request_id, oi.product_name_en,
                 oi.variant_name_en, ri.order_item_id`;
    if (client === undefined) return this.db.query<ClaimLineRow>(sql, [returnIds]);
    const { rows } = await client.query<ClaimLineRow>(sql, [returnIds]);
    return rows;
  }

  /**
   * Evidence photos as upload ids: the photo table stores file
   * keys, the wire carries ids (download is by id, owner/admin).
   * A key whose upload row is gone answers a null id — the photo
   * stays private and undownloadable rather than leaking its key.
   */
  async photos(returnId: string, client?: TxClient): Promise<Array<{ upload_id: string | null }>> {
    const sql = `SELECT fu.id AS upload_id
         FROM return_request_photos rp
         LEFT JOIN file_uploads fu ON fu.storage_key = rp.file_key
        WHERE rp.return_request_id = $1
        ORDER BY rp.created_at, rp.id`;
    if (client === undefined) return this.db.query(sql, [returnId]);
    const { rows } = await client.query<{ upload_id: string | null }>(sql, [returnId]);
    return rows;
  }

  /** The live store + caller's staff role, or null when missing/deleted. */
  async findStore(storeId: string, callerId: string): Promise<ReturnStoreRow | null> {
    return this.db.queryOne<ReturnStoreRow>(
      `SELECT s.id, s.owner_id, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** As {@link findStore}, inside a write transaction. */
  async findStoreTx(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<ReturnStoreRow | null> {
    const { rows } = await client.query<ReturnStoreRow>(
      `SELECT s.id, s.owner_id, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  /**
   * A review decision (`approve`/`reject`): status-predicated,
   * stamping reviewer, time and note. False when the predicate
   * refused — the race backstop behind the locked-row check.
   */
  async reviewTransition(
    client: TxClient,
    input: {
      returnId: string;
      fromStatuses: readonly string[];
      toStatus: string;
      reviewedBy: string;
      reviewNote: string | null;
    },
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE return_requests
          SET status = $3::return_status, reviewed_by = $4,
              reviewed_at = now(), review_note = $5
        WHERE id = $1 AND status = ANY($2::return_status[])
        RETURNING id`,
      [input.returnId, input.fromStatuses, input.toStatus, input.reviewedBy, input.reviewNote],
    );
    return rows.length === 1;
  }

  /** A walk transition (schedule-pickup/receive/complete): status-predicated. */
  async statusTransition(
    client: TxClient,
    returnId: string,
    fromStatuses: readonly string[],
    toStatus: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE return_requests SET status = $3::return_status
        WHERE id = $1 AND status = ANY($2::return_status[])
        RETURNING id`,
      [returnId, fromStatuses, toStatus],
    );
    return rows.length === 1;
  }

  /**
   * Queues the settlement refund. `payment_id` is left to
   * `guard_refund_amount`, which links the earliest paid payment
   * with room and enforces the paid cap — exceeding it raises the
   * mapped `PAYMENT_AMOUNT_MISMATCH` and rolls completion back,
   * leaving the return uncompleted. The refund starts `pending`;
   * an admin processes it (T5.05), which is when money moves.
   */
  async insertRefund(
    client: TxClient,
    input: { orderId: string; returnId: string; amount: string; reason: string },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO refunds (order_id, return_request_id, amount, reason)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [input.orderId, input.returnId, input.amount, input.reason],
    );
    return rows[0]!.id;
  }

  /**
   * Inserts the zero-total replacement order (0010): the original
   * order's delivery snapshot, the note naming the return, COD at
   * zero, no delivery code (the customer did not place this order
   * and never sees a code for it), and an idempotency key derived
   * from the return so a replayed completion cannot mint a second
   * order even outside the row lock. Fee/discount/total are the
   * triggers' to derive and waive.
   */
  async insertReplacementOrder(
    client: TxClient,
    order: {
      id: string;
      returnId: string;
      storeId: string;
      customerId: string;
      addressId: string | null;
      recipientName: string;
      recipientPhone: string;
      deliveryAddressText: string;
      latitude: number;
      longitude: number;
      deliveryInstructions: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO orders
         (id, store_id, customer_id, delivery_address_id,
          recipient_name, recipient_phone, delivery_address_text,
          delivery_location, delivery_instructions,
          payment_method, payment_status, idempotency_key,
          replacement_return_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               ST_SetSRID(ST_MakePoint($9, $8), 4326)::geography,
               $10, 'cod', 'pending', $11, $12)`,
      [
        order.id,
        order.storeId,
        order.customerId,
        order.addressId,
        order.recipientName,
        order.recipientPhone,
        order.deliveryAddressText,
        order.latitude,
        order.longitude,
        order.deliveryInstructions,
        `replacement:${order.returnId}`,
        order.returnId,
      ],
    );
  }

  /**
   * Replacement lines in one statement, product-sorted by the
   * caller so concurrent completions lock inventory in the same
   * order. `fill_order_item` snapshots and discounts each line to
   * zero; `reserve_item_stock` reserves like a normal order —
   * insufficient stock refuses completion whole.
   */
  async insertReplacementItems(
    client: TxClient,
    orderId: string,
    items: readonly { variantId: string; quantity: string }[],
  ): Promise<void> {
    const values = items.map((_, i) => `($1, $${i * 2 + 2}, $${i * 2 + 3})`).join(', ');
    await client.query(
      `INSERT INTO order_items (order_id, variant_id, quantity) VALUES ${values}`,
      [orderId, ...items.flatMap((item) => [item.variantId, item.quantity])],
    );
  }
}
