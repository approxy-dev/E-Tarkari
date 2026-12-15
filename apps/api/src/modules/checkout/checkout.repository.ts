import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import { flashDealLateral } from '../home-feed/flash-deal.js';

/**
 * The checkout reads (T4.05 quote, T4.07 placement). A quote
 * writes nothing, takes no locks and reserves no stock, reading
 * through the pool; placement passes its transaction client and
 * re-validates the same facts inside the placing transaction, so
 * quote and placement judge identical rows the identical way. The reads are
 * separate statements on purpose: money coherence comes from
 * computing totals from the lines as read, and every other fact
 * (fee, open state, offer limits) is advisory at the instant it
 * was read.
 *
 * "Live" is the catalog/cart definition: variant active, product
 * active and not deleted, store approved and not deleted. A
 * non-live line's availability is masked to 0, as in the cart
 * view — `v_variant_stock` alone would advertise stock nobody
 * can order. Each line also carries its product's category
 * ancestor ids (nearest first, cycle-guarded, no active check —
 * the catalog offers summary's walk, T4.02) so targeted-offer
 * eligibility agrees with what was advertised.
 */

/** The delivery point + store verdict for one quote. */
export interface StoreQuoteRow extends Row {
  store_id: string;
  open_now: boolean;
  free_delivery_above: string | null;
  serviceable: boolean;
  distance_m: string | null;
  fee: string | null;
  min_order: string | null;
  reason: string | null;
  zone_covers: boolean;
}

/** One line as the quote judges it, from a cart or from `items`. */
export interface QuoteLineRow extends Row {
  variant_id: string;
  product_id: string;
  store_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  /** Regular variant price; the deal fields carry any live flash deal. */
  price: string;
  deal_id: string | null;
  deal_price: string | null;
  deal_ends_at: Date | null;
  deal_remaining: string | null;
  /** Cart lines carry their quantity; `items` lines get it from the request. */
  quantity: string | null;
  is_live: boolean;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  available_units: string;
  category_ancestor_ids: string[];
}

const LINE_SELECT = `
  SELECT v.id AS variant_id, p.id AS product_id, p.store_id,
         p.name_en AS product_name_en, p.name_ne AS product_name_ne,
         v.name_en AS variant_name_en, v.name_ne AS variant_name_ne,
         v.unit, v.price::text AS price,
         fd.deal_id, fd.deal_price, fd.deal_ends_at, fd.deal_remaining,
         (v.is_active AND p.is_active AND p.deleted_at IS NULL
          AND s.status = 'approved' AND s.deleted_at IS NULL) AS is_live,
         v.allow_fractional, v.min_order_qty::text AS min_order_qty,
         v.qty_step::text AS qty_step, v.max_order_qty::text AS max_order_qty,
         trim_scale(CASE WHEN v.is_active AND p.is_active
                              AND p.deleted_at IS NULL
                              AND s.status = 'approved' AND s.deleted_at IS NULL
                         THEN COALESCE(vs.available_units, 0)
                         ELSE 0 END)::text AS available_units,
         COALESCE((
           WITH RECURSIVE anc AS (
             SELECT p.category_id AS id, ARRAY[p.category_id] AS path
              WHERE p.category_id IS NOT NULL
             UNION ALL
             SELECT c.parent_id, anc.path || c.parent_id
               FROM categories c
               JOIN anc ON c.id = anc.id
              WHERE c.parent_id IS NOT NULL
                AND NOT c.parent_id = ANY(anc.path)
           )
           SELECT array_agg(anc.id) FROM anc
         ), '{}'::uuid[]) AS category_ancestor_ids
    FROM product_variants v
    JOIN products p ON p.id = v.product_id
    JOIN stores s ON s.id = p.store_id
    LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
    ${flashDealLateral('v.id', 'p.store_id', 'v.price')}`;

@Injectable()
export class CheckoutRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The caller's saved address point, or null — another customer's
   * address, a deleted one and a missing id are the same empty
   * result, answered as the one ownership 404.
   */
  async findAddressPoint(
    customerId: string,
    addressId: string,
  ): Promise<{ latitude: number; longitude: number } | null> {
    return this.queryOne<{ latitude: number; longitude: number }>(
      null,
      `SELECT ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude
         FROM addresses
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [addressId, customerId],
    );
  }

  /**
   * `delivery_quote()` + open state for an approved store, in one
   * statement (the T3.04 shape). Only an approved, live store
   * answers; anything else is null and the service answers the
   * catalog 404 — a quote at a suspended store is not a verdict,
   * it is not a store shoppers can see.
   *
   * With `scheduledFor`, open is judged at that instant: approved
   * (the filter), switched on, and inside that day's hours in the
   * store's timezone, no hours meaning open-when-switched-on —
   * `store_is_open_now`'s rule moved to the scheduled time. The
   * placement trigger checks only approval for scheduled orders
   * (G17); this stricter API rule is what T4.07 must reuse.
   */
  async storeQuote(
    storeId: string,
    latitude: number,
    longitude: number,
    scheduledFor: string | null,
    client: TxClient | null = null,
  ): Promise<StoreQuoteRow | null> {
    return this.queryOne<StoreQuoteRow>(
      client,
      `WITH point AS (
         SELECT ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography AS pt
       )
       SELECT s.id AS store_id,
              CASE WHEN $4::timestamptz IS NULL THEN store_is_open_now(s.id)
                   ELSE s.is_open AND (
                     NOT EXISTS (SELECT 1 FROM store_hours h WHERE h.store_id = s.id)
                     OR EXISTS (
                       SELECT 1 FROM store_hours h
                        WHERE h.store_id = s.id
                          AND h.day_of_week =
                              EXTRACT(dow FROM ($4::timestamptz AT TIME ZONE s.timezone))::smallint
                          AND ($4::timestamptz AT TIME ZONE s.timezone)::time >= h.open_time
                          AND ($4::timestamptz AT TIME ZONE s.timezone)::time < h.close_time))
              END AS open_now,
              s.free_delivery_above::text AS free_delivery_above,
              q.serviceable, q.distance_m::text AS distance_m,
              q.fee::text AS fee, q.min_order::text AS min_order, q.reason,
              EXISTS (
                SELECT 1 FROM delivery_zones dz, point
                 WHERE dz.store_id = s.id AND dz.is_active
                   AND ST_Covers(dz.area, point.pt)
              ) AS zone_covers
         FROM stores s, point
         CROSS JOIN LATERAL delivery_quote(s.id, point.pt) q
        WHERE s.id = $1 AND s.deleted_at IS NULL AND s.status = 'approved'`,
      [storeId, latitude, longitude, scheduledFor],
    );
  }

  /**
   * The caller's cart header, or null when the id is missing or
   * another customer's. Status travels so the service can answer
   * a non-active cart with the same 404 (the cart module's rule
   * for lines in abandoned/converted carts).
   */
  async findOwnedCart(
    customerId: string,
    cartId: string,
    client: TxClient | null = null,
  ): Promise<{ store_id: string; status: string } | null> {
    // Placement (client given) locks the cart row: the stale-cart
    // job must not abandon a cart mid-placement, and the convert at
    // the end of the transaction then flips a row nobody else moved.
    return this.queryOne<{ store_id: string; status: string }>(
      client,
      `SELECT store_id, status FROM carts WHERE id = $1 AND customer_id = $2${
        client === null ? '' : ' FOR UPDATE'
      }`,
      [cartId, customerId],
    );
  }

  /** A cart's lines in first-added order, priced and stocked live. */
  async cartLines(cartId: string, client: TxClient | null = null): Promise<QuoteLineRow[]> {
    return this.query<QuoteLineRow>(
      client,
      `SELECT line.*, ci.quantity::text AS quantity
         FROM cart_items ci
         JOIN LATERAL (${LINE_SELECT} WHERE v.id = ci.variant_id) line ON true
        WHERE ci.cart_id = $1
        ORDER BY ci.added_at ASC, ci.id ASC`,
      [cartId],
    );
  }

  /** The named variants, in no promised order (the service restores input order). */
  async variantLines(
    variantIds: readonly string[],
    client: TxClient | null = null,
  ): Promise<QuoteLineRow[]> {
    return this.query<QuoteLineRow>(
      client,
      `SELECT line.*, NULL::text AS quantity
         FROM (${LINE_SELECT} WHERE v.id = ANY($1::uuid[])) line`,
      [variantIds],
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

  private async queryOne<T extends Row>(
    client: TxClient | null,
    text: string,
    params: readonly unknown[],
  ): Promise<T | null> {
    const rows = await this.query<T>(client, text, params);
    return rows[0] ?? null;
  }
}
