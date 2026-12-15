import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { OrdersCursor } from './orders.rules.js';

/**
 * Order-placement reads and writes (T4.07) and the customer
 * reads + cancel (T4.08). Placement runs all inside the placing
 * transaction. The DB does the heavy lifting the schema promises:
 * `orders_derive_total` prices the delivery and refuses a closed
 * store / inactive customer / unserviceable point,
 * `fill_order_item` snapshots each line and judges its quantity
 * rules, `reserve_item_stock` reserves under the inventory row
 * lock, `guard_offer_redemption` consumes the usage under the
 * offer row lock, `apply_wallet_txn` debits the wallet, and the
 * deferred `orders_validate_money` checks the final money at
 * COMMIT. This file only issues the statements in the order the
 * roadmap fixes; the service decides what may be attempted.
 *
 * There is deliberately no COD payment insert: the DB creates the
 * paid COD payment at delivery (`order_status_effects`), when the
 * cash exists. A wallet order inserts its paid payment here,
 * beside the ledger debit, so `recompute_payment_status` marks
 * the order paid in the same transaction.
 */

/** The locked customer row placement judges and snapshots from. */
export interface LockedCustomerRow extends Row {
  status: string;
  full_name: string;
  phone: string;
  deleted_at: Date | null;
}

/** The saved address placement snapshots onto the order. */
export interface AddressSnapshotRow extends Row {
  recipient_name: string | null;
  recipient_phone: string | null;
  address_text: string;
  latitude: number;
  longitude: number;
}

/** An order as the placement response (and a replay) renders it. */
export interface PlacedOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  delivery_address_id: string | null;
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
  /** The applied offer's code; null for none or an auto-applied sale. */
  offer_code: string | null;
  delivery_instructions: string | null;
  /** Epoch milliseconds, for the replay fingerprint. */
  scheduled_for_ms: string | null;
  scheduled_for: string | null;
  placed_at: string;
}

/** One `order_items` snapshot row. */
export interface PlacedOrderItemRow extends Row {
  id: string;
  variant_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  quantity: string;
  quantity_fulfilled: string | null;
  unit_price: string;
  original_unit_price: string | null;
  flash_deal_id: string | null;
  flash_deal_qty: string | null;
  discount_amount: string;
  line_total: string;
  is_returnable: boolean;
  is_refundable: boolean;
  return_window_hours: number;
}

const ORDER_SELECT = `
  SELECT o.id, o.order_number::text AS order_number, o.store_id,
         o.delivery_address_id, o.status, o.payment_method,
         o.payment_status, o.subtotal::text AS subtotal,
         o.discount_total::text AS discount_total,
         o.delivery_fee::text AS delivery_fee,
         o.delivery_discount::text AS delivery_discount,
         o.tax_total::text AS tax_total,
         o.packaging_fee::text AS packaging_fee,
         o.total::text AS total, o.offer_id, f.code AS offer_code,
         o.delivery_instructions,
         (extract(epoch FROM o.scheduled_for) * 1000)::bigint::text
           AS scheduled_for_ms,
         to_char(o.scheduled_for AT TIME ZONE 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS scheduled_for,
         to_char(o.placed_at AT TIME ZONE 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS placed_at
    FROM orders o
    LEFT JOIN offers f ON f.id = o.offer_id`;

/** One order as the customer list renders it (T4.08). */
export interface OrderSummaryRow extends Row {
  id: string;
  order_number: string;
  status: string;
  payment_method: string;
  payment_status: string;
  total: string;
  item_count: number;
  placed_at: string;
  /** `placed_at` with microseconds, for the keyset cursor. */
  placed_at_cursor: string;
  scheduled_for: string | null;
  store_id: string;
  store_slug: string;
  store_name_en: string;
  store_name_ne: string;
  store_logo_url: string | null;
  store_phone: string;
}

/** One order in full for the customer detail (T4.08). */
export interface OrderDetailRow extends OrderSummaryRow {
  delivery_address_id: string | null;
  subtotal: string;
  discount_total: string;
  delivery_fee: string;
  delivery_discount: string;
  tax_total: string;
  packaging_fee: string;
  offer_id: string | null;
  offer_code: string | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_address_text: string;
  latitude: number;
  longitude: number;
  delivery_instructions: string | null;
  delivery_distance_m: number | null;
  cancellation_reason: string | null;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  updated_at: string;
}

/** One `order_status_history` transition, actor deliberately absent. */
export interface OrderHistoryRow extends Row {
  from_status: string | null;
  to_status: string;
  at: string;
}

/** One refund row against an order, with its routing facts (T5.07). */
export interface OrderRefundRow extends Row {
  id: string;
  payment_id: string | null;
  return_request_id: string | null;
  /** Linked payment's method, else the order's (the T5.05 derivation). */
  method: string;
  /** The settling return's resolution, for the destination derivation. */
  resolution: string | null;
  amount: string;
  status: string;
  reason: string | null;
  created_at: string;
  processed_at: string | null;
}

/**
 * The payment-summary aggregates (T5.07), summed in SQL from
 * `payments`/`refunds` — the DB owns money, the service only
 * derives net/due presentation figures from these.
 */
export interface PaymentSummaryRow extends Row {
  paid_amount: string;
  refunded_amount: string;
  pending_refund_amount: string;
  paid_cod: string;
  paid_wallet: string;
  paid_esewa: string;
  paid_khalti: string;
}

/** One source-order line as reorder judges it against the live catalog. */
export interface ReorderLineRow {
  variant_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  quantity: string;
  unit_price: string;
  current_unit_price: string;
  store_live: boolean;
  is_live: boolean;
  variant_store_matches: boolean;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  available_units: string;
}

/** The caller's order as a reorder source, lines included (T5.07). */
export interface ReorderSourceRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  status: string;
  replacement_return_id: string | null;
  lines: ReorderLineRow[];
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const SUMMARY_COLUMNS = `
  o.id, o.order_number::text AS order_number, o.status,
  o.payment_method, o.payment_status, o.total::text AS total,
  (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id)
    AS item_count,
  to_char(o.placed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS placed_at,
  to_char(o.placed_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS placed_at_cursor,
  to_char(o.scheduled_for AT TIME ZONE 'UTC', ${ISO_UTC}) AS scheduled_for,
  s.id AS store_id, s.slug AS store_slug, s.name_en AS store_name_en,
  s.name_ne AS store_name_ne, s.logo_url AS store_logo_url,
  s.phone AS store_phone`;

const DETAIL_SELECT = `
  SELECT ${SUMMARY_COLUMNS},
         o.delivery_address_id,
         o.subtotal::text AS subtotal,
         o.discount_total::text AS discount_total,
         o.delivery_fee::text AS delivery_fee,
         o.delivery_discount::text AS delivery_discount,
         o.tax_total::text AS tax_total,
         o.packaging_fee::text AS packaging_fee,
         o.offer_id, f.code AS offer_code,
         o.recipient_name, o.recipient_phone, o.delivery_address_text,
         ST_Y(o.delivery_location::geometry) AS latitude,
         ST_X(o.delivery_location::geometry) AS longitude,
         o.delivery_instructions, o.delivery_distance_m,
         o.cancellation_reason,
         to_char(o.accepted_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS accepted_at,
         to_char(o.ready_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS ready_at,
         to_char(o.picked_up_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS picked_up_at,
         to_char(o.delivered_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS delivered_at,
         to_char(o.cancelled_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS cancelled_at,
         to_char(o.updated_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS updated_at
    FROM orders o
    JOIN stores s ON s.id = o.store_id
    LEFT JOIN offers f ON f.id = o.offer_id`;

@Injectable()
export class OrdersRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row for the transaction — the
   * serialisation point every customer mutation shares (cart,
   * favorites, addresses). It closes the Phase 2 deletion race (a
   * placement cannot slip past a concurrent account deletion),
   * serialises one customer's placements so a double-submit's
   * second transaction sees the first's order and replays it, and
   * carries the name/phone the address snapshot falls back to.
   * Null when the row is gone or not a customer.
   */
  async lockCustomer(client: TxClient, customerId: string): Promise<LockedCustomerRow | null> {
    const { rows } = await client.query<LockedCustomerRow>(
      `SELECT status, full_name, phone, deleted_at
         FROM users
        WHERE id = $1 AND role = 'customer'
        FOR UPDATE`,
      [customerId],
    );
    return rows[0] ?? null;
  }

  /** The order this customer already placed under this key, if any. */
  async findByIdempotencyKey(
    client: TxClient,
    customerId: string,
    idempotencyKey: string,
  ): Promise<PlacedOrderRow | null> {
    const { rows } = await client.query<PlacedOrderRow>(
      `${ORDER_SELECT}
        WHERE o.customer_id = $1 AND o.idempotency_key = $2`,
      [customerId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /** One order by id, as placed (the final read after every insert). */
  async findOrder(client: TxClient, orderId: string): Promise<PlacedOrderRow> {
    const { rows } = await client.query<PlacedOrderRow>(`${ORDER_SELECT} WHERE o.id = $1`, [
      orderId,
    ]);
    return rows[0]!;
  }

  /**
   * An order's snapshot lines, name-ordered (placement restores
   * input order; the detail renders this order). Pool read when
   * no transaction client is given (the detail read).
   */
  async orderItems(client: TxClient | undefined, orderId: string): Promise<PlacedOrderItemRow[]> {
    const sql = `SELECT id, variant_id, product_name_en, product_name_ne,
              variant_name_en, variant_name_ne, unit,
              quantity::text AS quantity,
              quantity_fulfilled::text AS quantity_fulfilled,
              unit_price::text AS unit_price,
              original_unit_price::text AS original_unit_price,
              flash_deal_id, flash_deal_qty::text AS flash_deal_qty,
              discount_amount::text AS discount_amount,
              line_total::text AS line_total,
              is_returnable, is_refundable, return_window_hours
         FROM order_items
        WHERE order_id = $1
        ORDER BY product_name_en, variant_name_en, variant_id`;
    if (client === undefined) return this.db.query<PlacedOrderItemRow>(sql, [orderId]);
    const { rows } = await client.query<PlacedOrderItemRow>(sql, [orderId]);
    return rows;
  }

  /**
   * The caller's saved address to snapshot, or null — another
   * customer's address, a deleted one and a missing id are the
   * one ownership 404.
   */
  async findOwnedAddress(
    client: TxClient,
    customerId: string,
    addressId: string,
  ): Promise<AddressSnapshotRow | null> {
    const { rows } = await client.query<AddressSnapshotRow>(
      `SELECT recipient_name, recipient_phone, address_text,
              ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude
         FROM addresses
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [addressId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * The `cod_enabled` platform setting, read inside the placing
   * transaction so a switch flipped mid-checkout is honoured. An
   * absent row is the seeded default (enabled); a present row
   * enables COD only when it is exactly JSON `true` — a malformed
   * value fails closed rather than silently offering cash.
   */
  async codEnabled(client: TxClient): Promise<boolean> {
    const { rows } = await client.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'cod_enabled'`,
    );
    if (rows.length === 0) return true;
    return rows[0]!.value === true;
  }

  /**
   * The `maintenance_mode` platform setting, read inside the
   * placing transaction (T7.02, the `codEnabled` pattern). Only
   * exactly JSON `true` is maintenance: an absent or malformed
   * row must not take the platform down — the opposite default
   * from COD, because a typo'd maintenance value refusing every
   * order is the worse failure.
   */
  async maintenanceMode(client: TxClient): Promise<boolean> {
    const { rows } = await client.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'maintenance_mode'`,
    );
    return rows.length > 0 && rows[0]!.value === true;
  }

  /** The customer's wallet balance; no wallet row yet is zero. */
  async walletBalance(client: TxClient, customerId: string): Promise<string> {
    const { rows } = await client.query<{ balance: string }>(
      `SELECT COALESCE(
                (SELECT balance FROM wallets WHERE user_id = $1), 0
              )::text AS balance`,
      [customerId],
    );
    return rows[0]!.balance;
  }

  /**
   * Inserts the order row. The id is app-generated so the delivery
   * code's HMAC can bind to it before the insert; the order number
   * is the sequence's. Subtotal/total/fee/distance are the DB's to
   * derive — only the discount fields the offer computation
   * decided travel in, with tax/packaging pinned to 0 (G12).
   */
  async insertOrder(
    client: TxClient,
    order: {
      id: string;
      storeId: string;
      customerId: string;
      addressId: string;
      recipientName: string;
      recipientPhone: string;
      deliveryAddressText: string;
      latitude: number;
      longitude: number;
      deliveryInstructions: string | null;
      scheduledFor: string | null;
      offerId: string | null;
      discountTotal: string;
      deliveryDiscount: string;
      paymentMethod: string;
      paymentStatus: string;
      deliveryCodeHash: string;
      idempotencyKey: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO orders
         (id, store_id, customer_id, delivery_address_id,
          recipient_name, recipient_phone, delivery_address_text,
          delivery_location, delivery_instructions, scheduled_for,
          offer_id, discount_total, delivery_discount,
          tax_total, packaging_fee, payment_method, payment_status,
          delivery_code_hash, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               ST_SetSRID(ST_MakePoint($9, $8), 4326)::geography,
               $10, $11, $12, $13, $14, 0, 0, $15, $16, $17, $18)`,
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
        order.scheduledFor,
        order.offerId,
        order.discountTotal,
        order.deliveryDiscount,
        order.paymentMethod,
        order.paymentStatus,
        order.deliveryCodeHash,
        order.idempotencyKey,
      ],
    );
  }

  /**
   * All lines in ONE multi-row statement: `recalc_order_subtotals`
   * then runs once over the complete set, and each row's
   * reservation trigger locks its inventory row. The caller sorts
   * by product so two placements sharing products lock inventory
   * in the same order instead of deadlocking each other.
   */
  async insertItems(
    client: TxClient,
    orderId: string,
    items: readonly { variantId: string; quantity: string }[],
  ): Promise<void> {
    const values = items.map((_, index) => `($1, $${index * 2 + 2}, $${index * 2 + 3})`).join(', ');
    await client.query(
      `INSERT INTO order_items (order_id, variant_id, quantity) VALUES ${values}`,
      [orderId, ...items.flatMap((item) => [item.variantId, item.quantity])],
    );
  }

  /**
   * Consumes the offer usage. `discountAmount` is the offer's
   * total benefit (goods discount, or the waived fee for free
   * delivery — phase4-notes §5.3); the guard row-locks the offer
   * and re-judges window/limits/first-order as the authority.
   */
  async insertRedemption(
    client: TxClient,
    redemption: { offerId: string; customerId: string; orderId: string; discountAmount: string },
  ): Promise<void> {
    await client.query(
      `INSERT INTO offer_redemptions (offer_id, customer_id, order_id, discount_amount)
       VALUES ($1, $2, $3, $4)`,
      [redemption.offerId, redemption.customerId, redemption.orderId, redemption.discountAmount],
    );
  }

  /**
   * Debits the wallet through the ledger — the only wallet write
   * the app role may make (`wallets` itself is revoked, 0002);
   * `apply_wallet_txn` applies it and refuses a negative balance,
   * rolling the whole placement back. The paid payment row beside
   * it is what marks the order paid and what a later refund
   * routes back to the wallet.
   */
  async debitWallet(
    client: TxClient,
    debit: { customerId: string; orderId: string; amount: string },
  ): Promise<void> {
    await client.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, order_id, created_by)
       VALUES ($1, -$2::numeric, 'order_payment', $3, $1)`,
      [debit.customerId, debit.amount, debit.orderId],
    );
    await client.query(
      `INSERT INTO payments (order_id, user_id, purpose, method, amount, status, paid_at)
       VALUES ($1, $3, 'order', 'wallet', $2, 'paid', now())`,
      [debit.orderId, debit.amount, debit.customerId],
    );
  }

  /**
   * Flips the placing cart to `converted`. The row was locked at
   * resolve time, so anything but exactly one active row is an
   * invariant break the caller surfaces, not a state to absorb.
   */
  async convertCart(client: TxClient, cartId: string): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE carts SET status = 'converted'
        WHERE id = $1 AND status = 'active'`,
      [cartId],
    );
    return rowCount ?? 0;
  }

  /**
   * One keyset page of the caller's orders, newest placed first,
   * optionally one status. Scoped by `customer_id` in the
   * statement, so another customer's orders are simply absent.
   */
  async listOrders(
    customerId: string,
    options: { status: string | null; cursor: OrdersCursor | null; fetchLimit: number },
  ): Promise<OrderSummaryRow[]> {
    return this.db.query<OrderSummaryRow>(
      `SELECT ${SUMMARY_COLUMNS}
         FROM orders o
         JOIN stores s ON s.id = o.store_id
        WHERE o.customer_id = $1
          AND ($2::order_status IS NULL OR o.status = $2::order_status)
          AND ($3::timestamptz IS NULL
               OR (o.placed_at, o.id) < ($3::timestamptz, $4::uuid))
        ORDER BY o.placed_at DESC, o.id DESC
        LIMIT $5`,
      [
        customerId,
        options.status,
        options.cursor?.t ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /**
   * The caller's order in full, or null — another customer's
   * order and a missing id are the one ownership 404. Takes the
   * transaction client when the caller is inside one (cancel
   * re-reads its own write), else reads on the pool.
   */
  async findOwnedOrderDetail(
    customerId: string,
    orderId: string,
    client?: TxClient,
  ): Promise<OrderDetailRow | null> {
    const sql = `${DETAIL_SELECT} WHERE o.id = $1 AND o.customer_id = $2`;
    if (client !== undefined) {
      const { rows } = await client.query<OrderDetailRow>(sql, [orderId, customerId]);
      return rows[0] ?? null;
    }
    return this.db.queryOne<OrderDetailRow>(sql, [orderId, customerId]);
  }

  /** An order's transitions, oldest first; the actor stays in the DB. */
  async statusHistory(orderId: string, client?: TxClient): Promise<OrderHistoryRow[]> {
    const sql = `SELECT from_status, to_status,
                        to_char(created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS at
                   FROM order_status_history
                  WHERE order_id = $1
                  ORDER BY created_at, id`;
    if (client !== undefined) {
      const { rows } = await client.query<OrderHistoryRow>(sql, [orderId]);
      return rows;
    }
    return this.db.query<OrderHistoryRow>(sql, [orderId]);
  }

  /**
   * An order's refunds, oldest first — the cancel-queued row
   * included. `method`/`resolution` are the routing facts the
   * destination derivation reads (T5.05's rule, reused in the
   * service): the linked payment's method, falling back to the
   * order's for an unlinked refund.
   */
  async refunds(orderId: string, client?: TxClient): Promise<OrderRefundRow[]> {
    const sql = `SELECT r.id, r.payment_id, r.return_request_id,
                        COALESCE(pay.method, o.payment_method)::text AS method,
                        rr.resolution::text AS resolution,
                        r.amount::text AS amount, r.status, r.reason,
                        to_char(r.created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
                        to_char(r.processed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS processed_at
                   FROM refunds r
                   JOIN orders o ON o.id = r.order_id
                   LEFT JOIN payments pay ON pay.id = r.payment_id
                   LEFT JOIN return_requests rr ON rr.id = r.return_request_id
                  WHERE r.order_id = $1
                  ORDER BY r.created_at, r.id`;
    if (client !== undefined) {
      const { rows } = await client.query<OrderRefundRow>(sql, [orderId]);
      return rows;
    }
    return this.db.query<OrderRefundRow>(sql, [orderId]);
  }

  /**
   * The payment-summary aggregates for one order (T5.07), one
   * statement: gross captured (the `recompute_payment_status`
   * status set) overall and split by method, processed refunds,
   * pending refunds. Top-up payments can never appear — they carry
   * no `order_id` — and `purpose = 'order'` says so explicitly.
   */
  async paymentSummary(orderId: string, client?: TxClient): Promise<PaymentSummaryRow> {
    const sql = `SELECT
        COALESCE(sum(p.amount) FILTER (
          WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric(12, 2)::text
          AS paid_amount,
        COALESCE(sum(p.amount) FILTER (
          WHERE p.method = 'cod'
            AND p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric(12, 2)::text
          AS paid_cod,
        COALESCE(sum(p.amount) FILTER (
          WHERE p.method = 'wallet'
            AND p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric(12, 2)::text
          AS paid_wallet,
        COALESCE(sum(p.amount) FILTER (
          WHERE p.method = 'esewa'
            AND p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric(12, 2)::text
          AS paid_esewa,
        COALESCE(sum(p.amount) FILTER (
          WHERE p.method = 'khalti'
            AND p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric(12, 2)::text
          AS paid_khalti,
        COALESCE((SELECT sum(amount) FROM refunds
                   WHERE order_id = $1 AND status = 'processed'), 0)::numeric(12, 2)::text
          AS refunded_amount,
        COALESCE((SELECT sum(amount) FROM refunds
                   WHERE order_id = $1 AND status = 'pending'), 0)::numeric(12, 2)::text
          AS pending_refund_amount
      FROM payments p
     WHERE p.order_id = $1 AND p.purpose = 'order'`;
    if (client !== undefined) {
      const { rows } = await client.query<PaymentSummaryRow>(sql, [orderId]);
      return rows[0]!;
    }
    const rows = await this.db.query<PaymentSummaryRow>(sql, [orderId]);
    return rows[0]!;
  }

  /**
   * The caller's order as a reorder source (T5.07), or null —
   * another customer's order and a missing id are the one
   * ownership 404. Snapshot lines (ordered quantity, snapshot
   * unit price) joined to the live catalog facts each line is
   * judged against, in one statement so the judgement is one
   * snapshot. No row lock: reorder mutates the cart, not the
   * order, and snapshot quantity/price are immutable; a
   * concurrent cancel does not change what may be reordered
   * (cancelled orders reorder deliberately).
   */
  async findOwnedReorderSource(
    client: TxClient,
    customerId: string,
    orderId: string,
  ): Promise<ReorderSourceRow | null> {
    const { rows } = await client.query<ReorderSourceRow>(
      `SELECT o.id, o.order_number::text AS order_number, o.store_id,
              o.status, o.replacement_return_id,
              COALESCE((
                SELECT jsonb_agg(line.item
                                 ORDER BY line.product_name_en,
                                          line.variant_name_en,
                                          line.variant_id)
                  FROM (
                    SELECT oi.product_name_en, oi.variant_name_en, oi.variant_id,
                           jsonb_build_object(
                             'variant_id', oi.variant_id,
                             'product_name_en', oi.product_name_en,
                             'product_name_ne', oi.product_name_ne,
                             'variant_name_en', oi.variant_name_en,
                             'variant_name_ne', oi.variant_name_ne,
                             'unit', oi.unit,
                             'quantity', oi.quantity::text,
                             'unit_price', oi.unit_price::text,
                             'current_unit_price', v.price::text,
                             'store_live', (s.status = 'approved'
                                            AND s.deleted_at IS NULL),
                             'is_live', (v.is_active AND p.is_active
                                         AND p.deleted_at IS NULL
                                         AND s.status = 'approved'
                                         AND s.deleted_at IS NULL),
                             'variant_store_matches', (p.store_id = o.store_id),
                             'allow_fractional', v.allow_fractional,
                             'min_order_qty', v.min_order_qty::text,
                             'qty_step', v.qty_step::text,
                             'max_order_qty', v.max_order_qty::text,
                             'available_units',
                               trim_scale(COALESCE(vs.available_units, 0))::text
                           ) AS item
                      FROM order_items oi
                      JOIN product_variants v ON v.id = oi.variant_id
                      JOIN products p ON p.id = v.product_id
                      JOIN stores s ON s.id = o.store_id
                      LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
                     WHERE oi.order_id = o.id
                  ) line
              ), '[]'::jsonb) AS lines
         FROM orders o
        WHERE o.id = $1 AND o.customer_id = $2`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * Locks the caller's order row for the cancelling transaction —
   * the serialisation point against a concurrent store transition
   * (T4.09) or a double-tapped cancel: whoever locks first
   * decides, the other re-reads the decided status. Null is the
   * ownership 404 (foreign and missing alike).
   */
  async lockOwnedOrder(
    client: TxClient,
    customerId: string,
    orderId: string,
  ): Promise<{ status: string; payment_method: string; total: string } | null> {
    const { rows } = await client.query<{
      status: string;
      payment_method: string;
      total: string;
    }>(
      `SELECT status, payment_method, total::text AS total
         FROM orders
        WHERE id = $1 AND customer_id = $2
        FOR UPDATE`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * Cancels the locked order. The status predicate repeats the
   * service's judgement as the backstop (the admin-store pattern):
   * anything but one updated row is the same
   * `INVALID_ORDER_STATE` the locked check would have thrown.
   * `cancelled_by` and `cancellation_reason` are the record
   * (G14: the history note stays null); `cancelled_at` is the
   * transition trigger's stamp. Everything else is the DB's:
   * `order_status_effects` releases the stock reservation and the
   * coupon usage and queues a pending refund for prepaid money,
   * and `log_order_status` writes the history row with the actor
   * from `app.user_id` (set by `withTx`).
   */
  async cancelOrder(
    client: TxClient,
    order: { orderId: string; customerId: string; reason: string },
  ): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE orders
          SET status = 'cancelled',
              cancelled_by = $2,
              cancellation_reason = $3
        WHERE id = $1
          AND status IN ('pending', 'accepted', 'preparing')`,
      [order.orderId, order.customerId, order.reason],
    );
    return rowCount ?? 0;
  }
}
