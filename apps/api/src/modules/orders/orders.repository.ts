import { Injectable } from '@nestjs/common';
import type { Row, TxClient } from '../../db/db.service.js';

/**
 * Order-placement reads and writes (T4.07), all inside the placing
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
  variant_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  quantity: string;
  unit_price: string;
  line_total: string;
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

@Injectable()
export class OrdersRepository {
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

  /** An order's snapshot lines, name-ordered (the service restores input order). */
  async orderItems(client: TxClient, orderId: string): Promise<PlacedOrderItemRow[]> {
    const { rows } = await client.query<PlacedOrderItemRow>(
      `SELECT variant_id, product_name_en, product_name_ne,
              variant_name_en, variant_name_ne, unit,
              quantity::text AS quantity, unit_price::text AS unit_price,
              line_total::text AS line_total
         FROM order_items
        WHERE order_id = $1
        ORDER BY product_name_en, variant_name_en, variant_id`,
      [orderId],
    );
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
      `INSERT INTO payments (order_id, method, amount, status, paid_at)
       VALUES ($1, 'wallet', $2, 'paid', now())`,
      [debit.orderId, debit.amount],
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
}
