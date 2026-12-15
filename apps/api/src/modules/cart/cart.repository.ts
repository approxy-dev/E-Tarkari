import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import { flashDealLateral } from '../home-feed/flash-deal.js';

/**
 * The `carts`/`cart_items` statements (T4.04).
 *
 * The schema carries the shape: one active cart per (customer, store)
 * (`uq_active_cart`, partial on `status = 'active'`), one line per
 * variant per cart (`UNIQUE (cart_id, variant_id)`), the
 * `unit_price_at_add` snapshot, and `guard_item_store` refusing a
 * line whose variant belongs to another store. There are no totals
 * columns — totals are recomputed from current prices on every read
 * (the service), so they can never go stale in storage.
 *
 * "Live" is the catalog/favorites definition: variant active,
 * product active and not deleted, store approved and not deleted.
 * Admission (POST) requires it; rendering does not — a line whose
 * product was deactivated or whose store was suspended stays visible
 * with `available_units` 0 so the customer can see and remove it,
 * rather than the cart silently losing lines (contrast favorites,
 * which hide; a cart is pending money, not a saved list).
 *
 * Mutations run under the caller's user-row lock (`lockCustomer`,
 * the favorites/address pattern), which serialises one customer's
 * cart writes — parallel adds of the same variant merge instead of
 * racing the line unique — and then the cart row itself
 * (`lockActiveCart`), so the stale-cart job abandoning a cart and a
 * mutation touching it cannot interleave into a write on an
 * abandoned cart. Every item statement is scoped through the cart's
 * `customer_id`, so another customer's line is an empty result.
 */

/** One cart line joined live, as the view query's JSON objects carry it. */
export interface CartItemRow {
  id: string;
  variant_id: string;
  product_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  image_url: string | null;
  quantity: string;
  unit_price_at_add: string;
  current_unit_price: string;
  regular_unit_price: string;
  deal_id: string | null;
  deal_price: string | null;
  deal_ends_at: string | null;
  deal_remaining: string | null;
  current_mrp: string | null;
  available_units: string;
  is_live: boolean;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  added_at: string;
}

/** The active cart plus its lines, read in one statement. */
export interface CartViewRow extends Row {
  cart_id: string;
  store_id: string;
  status: string;
  created_at: Date;
  updated_at: Date;
  items: CartItemRow[];
  /** Store summary fields (T8.05 list read; the per-store envelope ignores them). */
  store_slug: string;
  store_name_en: string;
  store_name_ne: string;
  store_logo_url: string | null;
  store_status: string;
  store_open_now: boolean;
}

/** A variant as admission judges it: liveness, store, price, qty rules, stock. */
export interface CartVariantRow extends Row {
  variant_id: string;
  store_id: string;
  price: string;
  is_live: boolean;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  available_units: string;
}

/** An owned line as PATCH/DELETE judge it, with its cart and variant rules. */
export interface OwnedCartItemRow extends Row {
  item_id: string;
  cart_id: string;
  store_id: string;
  quantity: string;
  is_live: boolean;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  available_units: string;
}

/**
 * The cart view: cart row plus lines as one JSON aggregate, so a
 * read is a single statement snapshot — items, prices and stock from
 * the same instant, never a cart from before a concurrent mutation
 * beside lines from after it. Lines order by first added (then id),
 * the order a shopper built the cart in; increments do not move a
 * line. `available_units` is `v_variant_stock`'s, masked to 0 for a
 * non-live line: the view itself only filters variant/product
 * activity, so without the mask a suspended store's line would
 * advertise stock nobody can order.
 */
const CART_VIEW_SELECT = `
  SELECT c.id AS cart_id, c.store_id, c.status, c.created_at, c.updated_at,
         st.slug AS store_slug, st.name_en AS store_name_en,
         st.name_ne AS store_name_ne, st.logo_url AS store_logo_url,
         st.status AS store_status, store_is_open_now(st.id) AS store_open_now,
         COALESCE((
           SELECT jsonb_agg(line.item ORDER BY line.added_at ASC, line.item_id ASC)
             FROM (
               SELECT ci.id AS item_id, ci.added_at,
                      jsonb_build_object(
                        'id', ci.id,
                        'variant_id', ci.variant_id,
                        'product_id', p.id,
                        'product_name_en', p.name_en,
                        'product_name_ne', p.name_ne,
                        'variant_name_en', v.name_en,
                        'variant_name_ne', v.name_ne,
                        'unit', v.unit,
                        'image_url', p.image_url,
                        'quantity', ci.quantity::text,
                        'unit_price_at_add', ci.unit_price_at_add::text,
                        'current_unit_price', COALESCE(fd.deal_price, v.price::text),
                        'regular_unit_price', v.price::text,
                        'deal_id', fd.deal_id,
                        'deal_price', fd.deal_price,
                        'deal_ends_at', fd.deal_ends_at,
                        'deal_remaining', fd.deal_remaining,
                        'current_mrp', COALESCE(v.mrp::text, CASE WHEN fd.deal_id IS NULL THEN NULL ELSE v.price::text END),
                        'available_units',
                          trim_scale(CASE WHEN v.is_active AND p.is_active
                                               AND p.deleted_at IS NULL
                                               AND s.status = 'approved'
                                               AND s.deleted_at IS NULL
                                          THEN COALESCE(vs.available_units, 0)
                                          ELSE 0 END)::text,
                        'is_live', (v.is_active AND p.is_active
                                    AND p.deleted_at IS NULL
                                    AND s.status = 'approved'
                                    AND s.deleted_at IS NULL),
                        'allow_fractional', v.allow_fractional,
                        'min_order_qty', v.min_order_qty::text,
                        'qty_step', v.qty_step::text,
                        'max_order_qty', v.max_order_qty::text,
                        'added_at', ci.added_at
                      ) AS item
                 FROM cart_items ci
                 JOIN product_variants v ON v.id = ci.variant_id
                 JOIN products p ON p.id = v.product_id
                 JOIN stores s ON s.id = p.store_id
                 LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
                 ${flashDealLateral('v.id', 'p.store_id', 'v.price')}
                WHERE ci.cart_id = c.id
             ) line
         ), '[]'::jsonb) AS items
    FROM carts c
    JOIN stores st ON st.id = c.store_id
   WHERE c.status = 'active'`;

const VARIANT_SELECT = `
  SELECT v.id AS variant_id, p.store_id, COALESCE(fd.deal_price, v.price::text) AS price,
         (v.is_active AND p.is_active AND p.deleted_at IS NULL
          AND s.status = 'approved' AND s.deleted_at IS NULL) AS is_live,
         v.allow_fractional, v.min_order_qty::text AS min_order_qty,
         v.qty_step::text AS qty_step, v.max_order_qty::text AS max_order_qty,
         trim_scale(COALESCE(vs.available_units, 0))::text AS available_units
    FROM product_variants v
    JOIN products p ON p.id = v.product_id
    JOIN stores s ON s.id = p.store_id
    LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
    ${flashDealLateral('v.id', 'p.store_id', 'v.price')}`;

@Injectable()
export class CartRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row for the transaction, if it is still a
   * live customer (the favorites lock). Serialises the customer's
   * cart mutations and keeps them from racing account deletion.
   */
  async lockCustomer(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE id = $1 AND deleted_at IS NULL AND role = 'customer'
        FOR UPDATE`,
      [userId],
    );
    return rows.length === 1;
  }

  /** Whether the store is live (approved, not deleted) — the admission/empty-cart gate. */
  async isLiveStore(client: TxClient | null, storeId: string): Promise<boolean> {
    const rows = await this.query<{ found: number }>(
      client,
      `SELECT 1 AS found FROM stores
        WHERE id = $1 AND status = 'approved' AND deleted_at IS NULL`,
      [storeId],
    );
    return rows.length === 1;
  }

  /** The caller's active cart at a store with its lines, or null when none exists. */
  async findViewByStore(
    client: TxClient | null,
    customerId: string,
    storeId: string,
  ): Promise<CartViewRow | null> {
    const rows = await this.query<CartViewRow>(
      client,
      `${CART_VIEW_SELECT} AND c.customer_id = $1 AND c.store_id = $2`,
      [customerId, storeId],
    );
    return rows[0] ?? null;
  }

  /**
   * Every active cart the customer holds, most recently active
   * first (T8.05). One statement, same view shape as the per-store
   * read, so a listed cart and a read cart can never disagree.
   * Empty active carts are included — deleting the last line keeps
   * the cart, and the list is the complete answer; clients decide
   * what an empty cart means in their UI.
   */
  async findViewsByCustomer(customerId: string): Promise<CartViewRow[]> {
    return this.query<CartViewRow>(
      null,
      `${CART_VIEW_SELECT} AND c.customer_id = $1
        ORDER BY c.updated_at DESC, c.id ASC`,
      [customerId],
    );
  }

  /** The cart by id with its lines, inside a mutation transaction. */
  async findViewById(client: TxClient, cartId: string): Promise<CartViewRow | null> {
    const rows = await this.query<CartViewRow>(client, `${CART_VIEW_SELECT} AND c.id = $1`, [
      cartId,
    ]);
    return rows[0] ?? null;
  }

  /** The variant admission facts, or null when no such variant exists. */
  async findVariant(client: TxClient, variantId: string): Promise<CartVariantRow | null> {
    const { rows } = await client.query<CartVariantRow>(`${VARIANT_SELECT} WHERE v.id = $1`, [
      variantId,
    ]);
    return rows[0] ?? null;
  }

  /**
   * The caller's active cart id at a store, row-locked, or null.
   * Taken after the user-row lock; the cart lock is what the
   * stale-cart job's `UPDATE` contends with, so a cart being mutated
   * is never abandoned underneath the mutation (its `updated_at`
   * bump also moves it out of the job's predicate).
   */
  async lockActiveCart(
    client: TxClient,
    customerId: string,
    storeId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM carts
        WHERE customer_id = $1 AND store_id = $2 AND status = 'active'
        FOR UPDATE`,
      [customerId, storeId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Locks one cart row by id and returns its status, or null when
   * gone. PATCH/DELETE learn the cart from the line, then lock and
   * re-check `active` — the job may have abandoned it in between.
   */
  async lockCartById(client: TxClient, cartId: string): Promise<string | null> {
    const { rows } = await client.query<{ status: string }>(
      'SELECT status FROM carts WHERE id = $1 FOR UPDATE',
      [cartId],
    );
    return rows[0]?.status ?? null;
  }

  /** Creates the active cart. `uq_active_cart` is the backstop behind the user lock. */
  async createCart(client: TxClient, customerId: string, storeId: string): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO carts (customer_id, store_id) VALUES ($1, $2) RETURNING id`,
      [customerId, storeId],
    );
    return rows[0]!.id;
  }

  /** The existing line for a variant in this cart, if any (the increment target). */
  async findLine(
    client: TxClient,
    cartId: string,
    variantId: string,
  ): Promise<{ id: string; quantity: string } | null> {
    const { rows } = await client.query<{ id: string; quantity: string }>(
      'SELECT id, quantity::text AS quantity FROM cart_items WHERE cart_id = $1 AND variant_id = $2',
      [cartId, variantId],
    );
    return rows[0] ?? null;
  }

  /** Distinct lines in the cart, for the cap. Read under the locks. */
  async countLines(client: TxClient, cartId: string): Promise<number> {
    const { rows } = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM cart_items WHERE cart_id = $1',
      [cartId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /**
   * Inserts a new line with the current price as the
   * `unit_price_at_add` snapshot. `guard_item_store` re-checks the
   * variant's store against the cart's inside the database.
   */
  async insertLine(
    client: TxClient,
    cartId: string,
    variantId: string,
    quantity: string,
    unitPriceAtAdd: string,
    addedAtOffsetMs = 0,
  ): Promise<void> {
    // `addedAtOffsetMs` (reorder, T5.07): lines inserted in one
    // transaction share `now()`, so a bulk insert staggers
    // `added_at` by line index to keep the view's first-added
    // ordering the source order's line order instead of uuid order.
    await client.query(
      `INSERT INTO cart_items (cart_id, variant_id, quantity, unit_price_at_add, added_at)
       VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 millisecond'))`,
      [cartId, variantId, quantity, unitPriceAtAdd, addedAtOffsetMs],
    );
  }

  /**
   * Sets a line's quantity. Deliberately does not touch
   * `unit_price_at_add`: the snapshot is the first-add price, and
   * refreshing it on an increment or edit would erase the
   * `priceChanged` flag for units added before the move.
   */
  async setLineQuantity(client: TxClient, itemId: string, quantity: string): Promise<void> {
    await client.query('UPDATE cart_items SET quantity = $2 WHERE id = $1', [itemId, quantity]);
  }

  /** Removes one line by id (already ownership-checked by the caller). */
  async deleteLine(client: TxClient, itemId: string): Promise<void> {
    await client.query('DELETE FROM cart_items WHERE id = $1', [itemId]);
  }

  /**
   * The caller's line in an active cart, with the variant facts
   * PATCH validates against. Scoped by `customer_id` through the
   * cart: another customer's line, a line in an abandoned/converted
   * cart and a missing id are the same empty result.
   */
  async findOwnedItem(
    client: TxClient,
    customerId: string,
    itemId: string,
  ): Promise<OwnedCartItemRow | null> {
    const { rows } = await client.query<OwnedCartItemRow>(
      `SELECT ci.id AS item_id, ci.cart_id, c.store_id,
              ci.quantity::text AS quantity,
              (v.is_active AND p.is_active AND p.deleted_at IS NULL
               AND s.status = 'approved' AND s.deleted_at IS NULL) AS is_live,
              v.allow_fractional, v.min_order_qty::text AS min_order_qty,
              v.qty_step::text AS qty_step, v.max_order_qty::text AS max_order_qty,
              trim_scale(COALESCE(vs.available_units, 0))::text AS available_units
         FROM cart_items ci
         JOIN carts c ON c.id = ci.cart_id
         JOIN product_variants v ON v.id = ci.variant_id
         JOIN products p ON p.id = v.product_id
         JOIN stores s ON s.id = p.store_id
         LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
        WHERE ci.id = $1 AND c.customer_id = $2 AND c.status = 'active'`,
      [itemId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * Bumps the cart's `updated_at` (the `set_updated_at` trigger) so
   * line-only changes count as activity for the 7-day stale-cart
   * job. `cart_items` has no trigger into `carts`, so every mutation
   * calls this.
   */
  async touchCart(client: TxClient, cartId: string): Promise<void> {
    await client.query(`UPDATE carts SET status = 'active' WHERE id = $1 AND status = 'active'`, [
      cartId,
    ]);
  }

  /**
   * Abandons the cart (clear): status flips, lines stay as history,
   * `uq_active_cart` frees, and the next add mints a fresh cart.
   * The same transition the stale-cart job performs.
   */
  async abandonCart(client: TxClient, cartId: string): Promise<void> {
    await client.query(
      `UPDATE carts SET status = 'abandoned' WHERE id = $1 AND status = 'active'`,
      [cartId],
    );
  }

  /** Runs a read on the transaction client when given, else the pool. */
  private async query<T extends Row>(
    client: TxClient | null,
    text: string,
    params: readonly unknown[],
  ): Promise<T[]> {
    if (client !== null) {
      const { rows } = await client.query<T>(text, params);
      return rows;
    }
    return this.db.query<T>(text, params);
  }
}
