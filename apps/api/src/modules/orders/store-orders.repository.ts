import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { StoreOrdersCursor } from './store-orders.rules.js';

/**
 * Store order operations statements (T4.09). Every statement is
 * scoped by `store_id`, so another store's order id is simply
 * absent (the cross-store 404), and every write runs under the
 * order row lock the service takes first — the serialisation
 * point against a concurrent customer cancel (T4.08), a second
 * staff member's transition, and a weigh racing `ready`.
 *
 * The DB does the consequential work, verified not
 * reimplemented: `enforce_order_transition` judges the
 * transition, blocks accepting an unpaid online order and
 * refuses `ready` with an unweighed line; `fill_order_item`
 * judges the weighing tolerance; `recalc_order_subtotals` +
 * `orders_derive_total` re-derive the money from the weighed
 * quantities (discount clamped); `order_status_effects`
 * releases stock/coupon and queues refunds on reject, and
 * converts the reservation to a sale at the weighed quantity —
 * queueing the prepaid weight-adjustment refund — on ready;
 * `log_order_status` writes history with the actor from
 * `app.user_id` (set by `withTx`).
 */

/** The live store plus the caller's staff role in it (the inventory pattern). */
export interface StoreOrderStoreRow extends Row {
  id: string;
  owner_id: string;
  staff_role: 'manager' | 'staff' | null;
}

/** One queue card row. */
export interface StoreOrderSummaryRow extends Row {
  id: string;
  order_number: string;
  status: string;
  payment_method: string;
  payment_status: string;
  total: string;
  item_count: number;
  recipient_name: string;
  placed_at: string;
  /** `placed_at` with microseconds, for the keyset cursor. */
  placed_at_cursor: string;
  /** 0 in the pending band, 1 otherwise — the queue's first sort key. */
  priority: number;
  scheduled_for: string | null;
}

/** One order in full for the store detail. */
export interface StoreOrderDetailRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  status: string;
  payment_method: string;
  payment_status: string;
  subtotal: string;
  discount_total: string;
  delivery_fee: string;
  delivery_discount: string;
  tax_total: string;
  packaging_fee: string;
  total: string;
  offer_id: string | null;
  offer_code: string | null;
  delivery_address_id: string | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_address_text: string;
  latitude: number;
  longitude: number;
  delivery_instructions: string | null;
  delivery_distance_m: number | null;
  cancellation_reason: string | null;
  cancelled_by: string | null;
  placed_at: string;
  scheduled_for: string | null;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  total_adjusted_at: string | null;
  updated_at: string;
}

/** One history transition with its actor. */
export interface StoreOrderHistoryRow extends Row {
  from_status: string | null;
  to_status: string;
  changed_by: string | null;
  at: string;
}

/** The locked order row a write judges. */
export interface LockedStoreOrderRow extends Row {
  status: string;
  payment_method: string;
  payment_status: string;
  total: string;
}

/** The line being weighed, before the update. */
export interface WeighItemRow extends Row {
  id: string;
  variant_id: string;
  quantity: string;
  quantity_fulfilled: string | null;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const DETAIL_SELECT = `
  SELECT o.id, o.order_number::text AS order_number, o.store_id,
         o.customer_id, cu.full_name AS customer_name, cu.phone AS customer_phone,
         o.status, o.payment_method, o.payment_status,
         o.subtotal::text AS subtotal,
         o.discount_total::text AS discount_total,
         o.delivery_fee::text AS delivery_fee,
         o.delivery_discount::text AS delivery_discount,
         o.tax_total::text AS tax_total,
         o.packaging_fee::text AS packaging_fee,
         o.total::text AS total, o.offer_id, f.code AS offer_code,
         o.delivery_address_id,
         o.recipient_name, o.recipient_phone, o.delivery_address_text,
         ST_Y(o.delivery_location::geometry) AS latitude,
         ST_X(o.delivery_location::geometry) AS longitude,
         o.delivery_instructions, o.delivery_distance_m,
         o.cancellation_reason, o.cancelled_by,
         to_char(o.placed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS placed_at,
         to_char(o.scheduled_for AT TIME ZONE 'UTC', ${ISO_UTC}) AS scheduled_for,
         to_char(o.accepted_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS accepted_at,
         to_char(o.ready_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS ready_at,
         to_char(o.picked_up_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS picked_up_at,
         to_char(o.delivered_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS delivered_at,
         to_char(o.cancelled_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS cancelled_at,
         to_char(o.total_adjusted_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS total_adjusted_at,
         to_char(o.updated_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS updated_at
    FROM orders o
    JOIN users cu ON cu.id = o.customer_id
    LEFT JOIN offers f ON f.id = o.offer_id`;

const STORE_SELECT = `
  SELECT s.id, s.owner_id, ss.role AS staff_role
    FROM stores s
    LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
   WHERE s.id = $1 AND s.deleted_at IS NULL`;

@Injectable()
export class StoreOrdersRepository {
  constructor(private readonly db: DbService) {}

  /** The live store + caller's staff role, or null when missing/deleted. */
  async findStore(storeId: string, callerId: string): Promise<StoreOrderStoreRow | null> {
    return this.db.queryOne<StoreOrderStoreRow>(STORE_SELECT, [storeId, callerId]);
  }

  /** As {@link findStore}, inside a write transaction. */
  async findStoreTx(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<StoreOrderStoreRow | null> {
    const { rows } = await client.query<StoreOrderStoreRow>(STORE_SELECT, [storeId, callerId]);
    return rows[0] ?? null;
  }

  /**
   * One keyset page of the store queue: `pending` band first,
   * oldest placed first inside each band, optionally one status
   * (which collapses the bands to plain oldest-first). Scoped by
   * `store_id` in the statement.
   */
  async listQueue(
    storeId: string,
    options: { status: string | null; cursor: StoreOrdersCursor | null; fetchLimit: number },
  ): Promise<StoreOrderSummaryRow[]> {
    return this.db.query<StoreOrderSummaryRow>(
      `SELECT o.id, o.order_number::text AS order_number, o.status,
              o.payment_method, o.payment_status, o.total::text AS total,
              (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id)
                AS item_count,
              o.recipient_name,
              to_char(o.placed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS placed_at,
              to_char(o.placed_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS placed_at_cursor,
              CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END AS priority,
              to_char(o.scheduled_for AT TIME ZONE 'UTC', ${ISO_UTC}) AS scheduled_for
         FROM orders o
        WHERE o.store_id = $1
          AND ($2::order_status IS NULL OR o.status = $2::order_status)
          AND ($3::int IS NULL
               OR (CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END,
                   o.placed_at, o.id) > ($3::int, $4::timestamptz, $5::uuid))
        ORDER BY priority, o.placed_at, o.id
        LIMIT $6`,
      [
        storeId,
        options.status,
        options.cursor?.p ?? null,
        options.cursor?.t ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /**
   * The store's order in full, or null — another store's order
   * and a missing id are the one 404. Transaction client when
   * the caller re-reads its own write, else the pool.
   */
  async findStoreOrderDetail(
    storeId: string,
    orderId: string,
    client?: TxClient,
  ): Promise<StoreOrderDetailRow | null> {
    const sql = `${DETAIL_SELECT} WHERE o.id = $1 AND o.store_id = $2`;
    if (client !== undefined) {
      const { rows } = await client.query<StoreOrderDetailRow>(sql, [orderId, storeId]);
      return rows[0] ?? null;
    }
    return this.db.queryOne<StoreOrderDetailRow>(sql, [orderId, storeId]);
  }

  /** An order's transitions with actors, oldest first. */
  async statusHistory(orderId: string, client?: TxClient): Promise<StoreOrderHistoryRow[]> {
    const sql = `SELECT from_status, to_status, changed_by,
                        to_char(created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS at
                   FROM order_status_history
                  WHERE order_id = $1
                  ORDER BY created_at, id`;
    if (client !== undefined) {
      const { rows } = await client.query<StoreOrderHistoryRow>(sql, [orderId]);
      return rows;
    }
    return this.db.query<StoreOrderHistoryRow>(sql, [orderId]);
  }

  /**
   * Locks the store's order row for the writing transaction —
   * whoever locks first decides against a concurrent customer
   * cancel, a second transition, or a weigh. Null is the
   * cross-store/missing 404.
   */
  async lockStoreOrder(
    client: TxClient,
    storeId: string,
    orderId: string,
  ): Promise<LockedStoreOrderRow | null> {
    const { rows } = await client.query<LockedStoreOrderRow>(
      `SELECT status, payment_method, payment_status, total::text AS total
         FROM orders
        WHERE id = $1 AND store_id = $2
        FOR UPDATE`,
      [orderId, storeId],
    );
    return rows[0] ?? null;
  }

  /**
   * Moves the locked order to its next status. The status
   * predicate repeats the service's judgement as the backstop:
   * anything but one updated row is the same
   * `INVALID_ORDER_STATE` the locked check would have thrown.
   * Reject additionally stamps `cancelled_by` and the required
   * `cancellation_reason` (the DB CHECK demands the reason;
   * `cancelled_at` is the transition trigger's stamp). Every
   * other effect — timestamps, stock, coupon, refunds, history
   * — is the triggers'.
   */
  async transition(
    client: TxClient,
    order: {
      orderId: string;
      storeId: string;
      fromStatus: string;
      toStatus: string;
      actorId: string;
      reason: string | null;
    },
  ): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE orders
          SET status = $4::order_status,
              cancelled_by = CASE WHEN $4 = 'rejected' THEN $5::uuid
                                  ELSE cancelled_by END,
              cancellation_reason = CASE WHEN $4 = 'rejected' THEN $6
                                         ELSE cancellation_reason END
        WHERE id = $1 AND store_id = $2 AND status = $3::order_status`,
      [order.orderId, order.storeId, order.fromStatus, order.toStatus, order.actorId, order.reason],
    );
    return rowCount ?? 0;
  }

  /** The line being weighed, scoped to the order; null is the 404. */
  async findItem(client: TxClient, orderId: string, itemId: string): Promise<WeighItemRow | null> {
    const { rows } = await client.query<WeighItemRow>(
      `SELECT id, variant_id, quantity::text AS quantity,
              quantity_fulfilled::text AS quantity_fulfilled
         FROM order_items
        WHERE id = $1 AND order_id = $2`,
      [itemId, orderId],
    );
    return rows[0] ?? null;
  }

  /**
   * Sets the weighed quantity. `fill_order_item` judges the
   * tolerance, the generated `line_total` follows, and the
   * statement trigger re-derives subtotal/total (discount
   * clamped) in the same transaction. The order row lock the
   * service holds makes the before/after audit values stable.
   */
  async weighItem(
    client: TxClient,
    orderId: string,
    itemId: string,
    quantityFulfilled: string,
  ): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE order_items
          SET quantity_fulfilled = $3::numeric
        WHERE id = $1 AND order_id = $2`,
      [itemId, orderId, quantityFulfilled],
    );
    return rowCount ?? 0;
  }

  /** The order's current total, re-read after a weigh re-derived it. */
  async orderTotal(client: TxClient, orderId: string): Promise<string> {
    const { rows } = await client.query<{ total: string }>(
      `SELECT total::text AS total FROM orders WHERE id = $1`,
      [orderId],
    );
    return rows[0]!.total;
  }

  /**
   * Stamps `total_adjusted_at` when weighing changed the total —
   * the column's stated purpose, which no trigger maintains.
   * Latest adjustment wins; the audit trail keeps every step.
   */
  async markTotalAdjusted(client: TxClient, orderId: string): Promise<void> {
    await client.query(`UPDATE orders SET total_adjusted_at = now() WHERE id = $1`, [orderId]);
  }

  /**
   * The `weight_tolerance_pct` platform setting as stored JSON,
   * read inside the weighing transaction; absent is null and
   * the rules apply the seeded default (5), mirroring the DB's
   * `setting_num('weight_tolerance_pct', 5)`.
   */
  async weightToleranceSetting(client: TxClient): Promise<unknown> {
    const { rows } = await client.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'weight_tolerance_pct'`,
    );
    return rows[0]?.value ?? null;
  }
}
