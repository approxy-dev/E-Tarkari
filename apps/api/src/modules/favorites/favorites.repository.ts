import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import { flashDealLateral } from '../home-feed/flash-deal.js';
import type { FavoriteVariant } from '../../openapi/schemas/favorites.schema.js';
import type { FavoritesCursor } from './favorites.rules.js';

/**
 * The `favorites` statements the saved list needs (T4.03).
 *
 * "Live" is the catalog's definition, stated once here and used by
 * both the list and the `PUT` admission check: the product is active
 * and not deleted, and its store is approved and not deleted.
 * Anything else — pending/suspended/closed store, inactive or
 * deleted product — is absent from the list and a 404 on `PUT`,
 * indistinguishable from missing.
 *
 * The list filters rather than cleans up: a favorite whose product
 * stops being live keeps its row and simply does not render, so it
 * returns to the list, in its original position, if the product is
 * reactivated or the store re-approved — and a repeat `PUT` after
 * the restore is the same idempotent success. Deleting rows on read
 * would make a store's temporary suspension permanently erase its
 * customers' saved lists, which is exactly the moment they would
 * want them back. The row still counts toward the per-customer cap
 * (the service), because it is still saved state the customer holds;
 * `DELETE` removes it whether or not it currently renders.
 *
 * Price and stock join live, catalog-shaped: `min_variant_price` is
 * the cheapest active variant's price, `in_stock` is "some active
 * variant can still be ordered" from `v_variant_stock`, and
 * `best_variant` is that cheapest variant (price, then creation
 * order — the catalog's variant order) with its own
 * `available_units`. Nothing is read from a snapshot taken at
 * favorite time; the table has none.
 *
 * Mutations take the caller's `TxClient` and first lock the user row
 * (`lockCustomer`), the address book's serialisation point: the cap
 * count is decided against a stable set, and a save cannot race
 * account deletion. Every statement is scoped by `customer_id`, so
 * another customer's favorite is an empty result, never a row to
 * compare against.
 */

/** One favorited product, joined live. `best_variant` is wire-shaped JSON. */
export interface FavoriteRow extends Row {
  product_id: string;
  store_id: string;
  store_slug: string;
  store_name_en: string;
  store_name_ne: string;
  name_en: string;
  name_ne: string;
  image_url: string | null;
  in_stock: boolean;
  min_variant_price: string | null;
  best_variant: FavoriteVariant | null;
  favorited_at: Date;
  /** `favorited_at` with microseconds, for the keyset cursor. */
  favorited_at_cursor: string;
}

/**
 * The item columns and joins, shared by the list and the single-item
 * read `PUT` answers with, so the two can never describe the same
 * favorite differently. The caller adds its `WHERE` scope; the live
 * filter is part of the fragment, not the caller's to forget.
 */
const FAVORITE_SELECT = `
  SELECT p.id AS product_id, p.store_id,
         s.slug AS store_slug, s.name_en AS store_name_en, s.name_ne AS store_name_ne,
         p.name_en, p.name_ne, p.image_url,
         COALESCE((SELECT bool_or(vs.available_units > 0)
                     FROM v_variant_stock vs WHERE vs.product_id = p.id), false) AS in_stock,
         (SELECT min(COALESCE(fd.deal_price::numeric, v.price))::text
            FROM product_variants v
            ${flashDealLateral('v.id', 'p.store_id', 'v.price')}
           WHERE v.product_id = p.id AND v.is_active) AS min_variant_price,
         (SELECT jsonb_build_object(
                   'id', v.id,
                   'nameEn', v.name_en,
                   'nameNe', v.name_ne,
                   'unit', v.unit,
                   'price', COALESCE(fd.deal_price, v.price::text),
                   'mrp', COALESCE(v.mrp::text, CASE WHEN fd.deal_id IS NULL THEN NULL ELSE v.price::text END),
                   'availableUnits', trim_scale(COALESCE(vs.available_units, 0))::text)
            FROM product_variants v
            LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
            ${flashDealLateral('v.id', 'p.store_id', 'v.price')}
           WHERE v.product_id = p.id AND v.is_active
           ORDER BY COALESCE(fd.deal_price::numeric, v.price) ASC, v.created_at ASC, v.id ASC
           LIMIT 1) AS best_variant,
         f.created_at AS favorited_at,
         to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
           AS favorited_at_cursor
    FROM favorites f
    JOIN products p ON p.id = f.product_id
    JOIN stores s ON s.id = p.store_id
   WHERE p.is_active AND p.deleted_at IS NULL
     AND s.status = 'approved' AND s.deleted_at IS NULL`;

@Injectable()
export class FavoritesRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row for the transaction, if it is still a
   * live customer. Returns false when the account was deleted after
   * the token was issued — the caller answers 401, as `/me` does.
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

  /**
   * One keyset page of the caller's live favorites, newest saved
   * first. Non-live favorites are filtered by the shared fragment —
   * they neither render nor consume a page slot, and the cursor
   * walks only rendered rows, so a walk is exact-once over what the
   * client can see. (A favorite that goes non-live mid-walk simply
   * stops appearing; one restored mid-walk appears only if its
   * position is still ahead of the cursor — inherent to keyset over
   * a volatile set, as with T4.01's ratings.)
   */
  async list(
    customerId: string,
    options: { cursor: FavoritesCursor | null; fetchLimit: number },
  ): Promise<FavoriteRow[]> {
    return this.db.query<FavoriteRow>(
      `${FAVORITE_SELECT}
         AND f.customer_id = $1
         AND ($2::timestamptz IS NULL
              OR (f.created_at, f.product_id) < ($2::timestamptz, $3::uuid))
       ORDER BY f.created_at DESC, f.product_id DESC
       LIMIT $4`,
      [customerId, options.cursor?.t ?? null, options.cursor?.id ?? null, options.fetchLimit],
    );
  }

  /** Whether the product is live — the `PUT` admission check. */
  async isLiveProduct(client: TxClient, productId: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found
         FROM products p
         JOIN stores s ON s.id = p.store_id
        WHERE p.id = $1 AND p.is_active AND p.deleted_at IS NULL
          AND s.status = 'approved' AND s.deleted_at IS NULL`,
      [productId],
    );
    return rows.length === 1;
  }

  /**
   * Whether the caller already holds a favorite row for the product,
   * live or not. A repeat `PUT` is an idempotent success even at the
   * cap, so this is asked before the count.
   */
  async favoriteExists(client: TxClient, customerId: string, productId: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM favorites
        WHERE customer_id = $1 AND product_id = $2`,
      [customerId, productId],
    );
    return rows.length === 1;
  }

  /**
   * How many favorite rows the caller holds, rendered or not. Read
   * under the user-row lock. Hidden rows count: they are saved state
   * that returns on restore, and exempting them would let the cap be
   * outrun by favoriting products of a store about to be suspended.
   */
  async countForCustomer(client: TxClient, customerId: string): Promise<number> {
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM favorites WHERE customer_id = $1`,
      [customerId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /**
   * Saves the product. `ON CONFLICT DO NOTHING` on the primary key:
   * the user-row lock serialises this module's writers, so a
   * conflict can only come from a writer outside it, and the
   * favorite existing afterwards is the outcome either way. A repeat
   * save never touches `created_at` — the original save time and
   * list position stand.
   */
  async insert(client: TxClient, customerId: string, productId: string): Promise<void> {
    await client.query(
      `INSERT INTO favorites (customer_id, product_id)
       VALUES ($1, $2)
       ON CONFLICT (customer_id, product_id) DO NOTHING`,
      [customerId, productId],
    );
  }

  /**
   * The caller's favorite as the list renders it, inside the write
   * transaction — the `PUT` answer. Null when the row is absent or
   * the product stopped being live mid-transaction; the service
   * answers both with the same 404 as a missing product.
   */
  async findItem(
    client: TxClient,
    customerId: string,
    productId: string,
  ): Promise<FavoriteRow | null> {
    const { rows } = await client.query<FavoriteRow>(
      `${FAVORITE_SELECT}
         AND f.customer_id = $1 AND f.product_id = $2`,
      [customerId, productId],
    );
    return rows[0] ?? null;
  }

  /**
   * Removes the caller's favorite row, rendered or not — a hidden
   * favorite (non-live product) is still the caller's to remove, and
   * removing it frees a cap slot. Scoped by `customer_id`, so
   * another customer's row is untouched. Returns how many rows went
   * (0 or 1); 0 is answered identically, so existence is never
   * revealed.
   */
  async deleteForCustomer(
    client: TxClient,
    customerId: string,
    productId: string,
  ): Promise<number> {
    const { rows } = await client.query<{ product_id: string }>(
      `DELETE FROM favorites
        WHERE customer_id = $1 AND product_id = $2
        RETURNING product_id`,
      [customerId, productId],
    );
    return rows.length;
  }
}
