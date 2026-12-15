import { Injectable } from '@nestjs/common';
import type { ProductUnit } from '@etarkari/shared/enums';
import { DbService, type Row } from '../../db/db.service.js';
import type { CatalogVariant, OfferSummary } from '../../openapi/schemas/catalog.schema.js';
import {
  SEARCH_SIMILARITY_THRESHOLD,
  type SearchCursor,
  type ShelfCursor,
} from './catalog.rules.js';
import { flashDealLateral } from '../home-feed/flash-deal.js';
import { likePattern } from './products.repository.js';

/**
 * The public catalog statements (T4.02). Approved, live stores and
 * active, live products only — pending/suspended/closed/deleted
 * stores and inactive/deleted products are the same 404 as missing,
 * for everyone: there is no optional-auth widening here (contrast
 * the T3.06 shelf), because discovery is what anonymous shoppers
 * see and a response that never varies by caller is briefly
 * cacheable. `search_keywords` is matched but never selected.
 *
 * One statement per read. The list scores and pages products first
 * (keyset, `limit + 1`), then embeds variants and offers as JSON
 * aggregates for the page only — aggregates never run over the
 * whole catalog to return twenty rows. Variants join
 * `v_variant_stock` for `available_units` (LEFT JOIN with a `0`
 * fallback: the view already restricts to active variants of active
 * products, and a variant whose inventory row somehow vanished
 * shows out of stock rather than disappearing). Offers are the
 * approved, active, in-window, not-exhausted set applicable to the
 * product — store scope must be this store, platform scope runs
 * everywhere, targeted offers match by product or by category
 * ancestor-or-self (a category offer covers its subtree, the same
 * rollup the category filter uses; T4.06's eligible-subtotal must
 * agree with what is advertised here). No discount is computed:
 * that is T4.06's service.
 *
 * Search scoring is `word_similarity` per field, best of the three
 * (see `catalog.rules.ts` for the threshold evidence). The function
 * form cannot use the `gin_trgm_ops` indexes the way the `%>`
 * operator can — the operator reads its threshold from a GUC whose
 * default (0.6) would drop the typos the floor exists to keep — so
 * scoring scans the one store's active products, bounded by
 * `idx_products_store_cat`; the substring branch is what the
 * trigram indexes serve. A store catalog is hundreds of rows, not
 * millions; if that changes, `SET LOCAL pg_trgm.word_similarity_threshold`
 * plus `<%>` is the migration-free upgrade and the semantics here
 * are already operator-shaped.
 */

export interface CatalogRow extends Row {
  id: string;
  store_id: string;
  category_id: string | null;
  name_en: string;
  name_ne: string;
  description_en: string | null;
  description_ne: string | null;
  image_url: string | null;
  extra_images: unknown;
  base_unit: ProductUnit;
  is_organic: boolean;
  origin: string | null;
  sort_order: number;
  in_stock: boolean;
  min_variant_price: string | null;
  /** Rounded relevance score as text; `0` when no query was sent. */
  score: string;
  variants: CatalogVariant[];
  offers: OfferSummary[];
}

export interface CatalogDetailRow extends CatalogRow {
  is_perishable: boolean;
  shelf_life_days: number | null;
  storage_note_en: string | null;
  storage_note_ne: string | null;
  is_returnable: boolean;
  is_refundable: boolean;
  return_window_hours: number;
  return_policy_note_en: string | null;
  return_policy_note_ne: string | null;
  attributes: Record<string, string | number | boolean | null>;
  store_slug: string;
  store_name_en: string;
  store_name_ne: string;
  store_logo_url: string | null;
  store_is_open: boolean;
  store_open_now: boolean;
  store_rating_avg: string;
  store_rating_count: number;
  store_min_order_amount: string;
  store_free_delivery_above: string | null;
}

const PRODUCT_COLUMNS = `p.id, p.store_id, p.category_id, p.name_en, p.name_ne,
  p.description_en, p.description_ne, p.image_url, p.extra_images,
  p.base_unit, p.is_organic, p.origin, p.sort_order,
  COALESCE((SELECT bool_or(vs.available_units > 0)
              FROM v_variant_stock vs WHERE vs.product_id = p.id), false) AS in_stock,
  (SELECT min(COALESCE(fd.deal_price::numeric, v.price))::text
     FROM product_variants v
     ${flashDealLateral('v.id', 'p.store_id', 'v.price')}
    WHERE v.product_id = p.id AND v.is_active) AS min_variant_price`;

/** ISO-8601 UTC with milliseconds, matching `Date#toISOString` for JSON-embedded rows. */
function isoUtc(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/**
 * Active variants with live availability, creation order, as one
 * JSON array. Keys are the wire shape (`CatalogVariant`) so the
 * service maps the product, not each variant. `alias` is the
 * product row's alias in the enclosing query — a constant from this
 * file, never caller input.
 */
function variantsAgg(alias: string): string {
  return `COALESCE((
    SELECT jsonb_agg(
             jsonb_build_object(
               'id', v.id,
               'productId', v.product_id,
               'nameEn', v.name_en,
               'nameNe', v.name_ne,
               'unit', v.unit,
               'baseQty', v.base_qty::text,
               'price', COALESCE(fd.deal_price, v.price::text),
               'regularPrice', v.price::text,
               'flashDeal', CASE WHEN fd.deal_id IS NULL THEN NULL ELSE jsonb_build_object(
                 'id', fd.deal_id,
                 'dealPrice', fd.deal_price,
                 'regularPrice', v.price::text,
                 'discountPct', floor((v.price - fd.deal_price::numeric) * 100 / v.price)::int,
                 'endsAt', ${isoUtc('fd.deal_ends_at')},
                 'stockRemaining', fd.deal_remaining) END,
               'mrp', COALESCE(v.mrp::text, CASE WHEN fd.deal_id IS NULL THEN NULL ELSE v.price::text END),
               'allowFractional', v.allow_fractional,
               'minOrderQty', v.min_order_qty::text,
               'qtyStep', v.qty_step::text,
               'maxOrderQty', v.max_order_qty::text,
               'sku', v.sku,
               'barcode', v.barcode,
               'weightGrams', v.weight_grams,
               'isActive', v.is_active,
               'createdAt', ${isoUtc('v.created_at')},
               'updatedAt', ${isoUtc('v.updated_at')},
               'availableUnits', trim_scale(COALESCE(vs.available_units, 0))::text)
             ORDER BY v.created_at, v.id)
      FROM product_variants v
      LEFT JOIN v_variant_stock vs ON vs.variant_id = v.id
      ${flashDealLateral('v.id', `${alias}.store_id`, 'v.price')}
     WHERE v.product_id = ${alias}.id AND v.is_active
  ), '[]'::jsonb) AS variants`;
}

/**
 * Applicable offers summarized, soonest-ending first. Category
 * targets match the product's category or any ancestor (cycle-
 * guarded walk up, like every category recursion in this codebase);
 * an uncategorized product matches only `all_products` and
 * product-targeted offers.
 */
function offersAgg(alias: string): string {
  return `COALESCE((
    SELECT jsonb_agg(
             jsonb_build_object(
               'id', o.id,
               'scope', o.scope,
               'code', o.code,
               'titleEn', o.title_en,
               'titleNe', o.title_ne,
               'discountType', o.discount_type,
               'discountValue', o.discount_value::text,
               'maxDiscountAmount', o.max_discount_amount::text,
               'minOrderAmount', o.min_order_amount::text,
               'appliesTo', o.applies_to,
               'firstOrderOnly', o.first_order_only,
               'endsAt', ${isoUtc('o.ends_at')})
             ORDER BY o.ends_at, o.id)
      FROM offers o
     WHERE o.is_active AND o.approval = 'approved'
       AND o.starts_at <= now() AND o.ends_at > now()
       AND (o.usage_limit_total IS NULL OR o.used_count < o.usage_limit_total)
       AND (o.scope = 'platform' OR o.store_id = ${alias}.store_id)
       AND (o.applies_to = 'all_products'
            OR (o.applies_to = 'products' AND EXISTS (
                  SELECT 1 FROM offer_targets t
                   WHERE t.offer_id = o.id AND t.product_id = ${alias}.id))
            OR (o.applies_to = 'categories' AND ${alias}.category_id IS NOT NULL AND EXISTS (
                  WITH RECURSIVE anc AS (
                    SELECT ${alias}.category_id AS id,
                           ARRAY[${alias}.category_id] AS path
                    UNION ALL
                    SELECT c.parent_id, anc.path || c.parent_id
                      FROM categories c
                      JOIN anc ON c.id = anc.id
                     WHERE c.parent_id IS NOT NULL
                       AND NOT c.parent_id = ANY(anc.path)
                  )
                  SELECT 1 FROM offer_targets t
                   WHERE t.offer_id = o.id
                     AND t.category_id IN (SELECT id FROM anc))))
  ), '[]'::jsonb) AS offers`;
}

/**
 * The category filter's subtree: the category and its active
 * descendants, cycle-guarded (the T4.01 shape). An inactive or
 * unknown root yields an empty subtree, so the filter matches
 * nothing rather than leaking a hidden branch. `$2` is the bind
 * position of the category id in the list statement.
 */
const SUBTREE_CTE = `subtree AS (
       SELECT c.id, ARRAY[c.id] AS path
         FROM categories c
        WHERE c.id = $2::uuid AND c.is_active
       UNION ALL
       SELECT c.id, subtree.path || c.id
         FROM categories c
         JOIN subtree ON c.parent_id = subtree.id
        WHERE c.is_active AND NOT c.id = ANY(subtree.path)
     )`;

@Injectable()
export class CatalogRepository {
  constructor(private readonly db: DbService) {}

  /** Whether the store is approved and live — the catalog's only audience gate. */
  async approvedStoreExists(storeId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ found: number }>(
      `SELECT 1 AS found FROM stores
        WHERE id = $1 AND status = 'approved' AND deleted_at IS NULL`,
      [storeId],
    );
    return row !== null;
  }

  /**
   * One keyset page of the store's active products. With a query:
   * relevance order (score desc, then shelf order); without: shelf
   * order. The cursor predicate compares the same rounded score
   * the ORDER BY sorts, so a walk is exact-once while scores hold
   * still (a rename mid-walk can move a product — inherent to
   * keyset over a volatile sort, as with T4.01's ratings).
   */
  async listCatalog(
    storeId: string,
    options: {
      categoryId?: string;
      query?: string;
      cursor: ShelfCursor | SearchCursor | null;
      fetchLimit: number;
    },
  ): Promise<CatalogRow[]> {
    const searching = options.query !== undefined;
    const cursor = options.cursor;
    const searchCursor = searching ? (cursor as SearchCursor | null) : null;
    // Ordering and its cursor predicate are constants chosen by
    // whether a query was sent — never caller-supplied fragments.
    const orderBy = searching
      ? 'score DESC, sort_order ASC, name_en ASC, id ASC'
      : 'sort_order ASC, name_en ASC, id ASC';
    // The outer select re-states the page order with qualified
    // columns: the aggregates join nothing, but row order out of a
    // CTE is not guaranteed without it.
    const pageOrderBy = searching
      ? 'page.score DESC, page.sort_order ASC, page.name_en ASC, page.id ASC'
      : 'page.sort_order ASC, page.name_en ASC, page.id ASC';
    const cursorPredicate = searching
      ? `($6::numeric IS NULL
          OR score < $6::numeric
          OR (score = $6::numeric
              AND (sort_order, name_en, id) > ($7::int, $8::text, $9::uuid)))`
      : // `$6` (the cursor score) is always null shelf-ordered; it is
        // referenced anyway because PostgreSQL cannot infer the type
        // of a bind parameter the statement never mentions, and the
        // shared parameter layout keeps both orderings one statement.
        `($6::numeric IS NULL
          AND ($7::int IS NULL OR (sort_order, name_en, id) > ($7::int, $8::text, $9::uuid)))`;
    return this.db.query<CatalogRow>(
      `WITH RECURSIVE ${SUBTREE_CTE},
       scored AS (
         SELECT ${PRODUCT_COLUMNS},
                CASE WHEN $3::text IS NULL THEN 0::numeric
                     ELSE round(GREATEST(
                            word_similarity($3, p.name_en),
                            word_similarity($3, p.name_ne),
                            COALESCE(word_similarity($3, p.search_keywords), 0)
                          )::numeric, 6)
                END AS score,
                p.search_keywords
           FROM products p
          WHERE p.store_id = $1 AND p.is_active AND p.deleted_at IS NULL
            AND ($2::uuid IS NULL OR p.category_id IN (SELECT id FROM subtree))
       ),
       page AS (
         SELECT * FROM scored
          WHERE ($3::text IS NULL
                 OR score >= $5::numeric
                 OR name_en ILIKE $4 ESCAPE '\\'
                 OR name_ne ILIKE $4 ESCAPE '\\'
                 OR search_keywords ILIKE $4 ESCAPE '\\')
            AND ${cursorPredicate}
          ORDER BY ${orderBy}
          LIMIT $10
       )
       SELECT page.id, page.store_id, page.category_id, page.name_en, page.name_ne,
              page.description_en, page.description_ne, page.image_url,
              page.extra_images, page.base_unit, page.is_organic, page.origin,
              page.sort_order, page.in_stock, page.min_variant_price,
              page.score::text AS score,
              ${variantsAgg('page')},
              ${offersAgg('page')}
         FROM page
        ORDER BY ${pageOrderBy}`,
      [
        storeId,
        options.categoryId ?? null,
        options.query ?? null,
        options.query === undefined ? null : likePattern(options.query),
        SEARCH_SIMILARITY_THRESHOLD,
        searchCursor?.r ?? null,
        cursor?.o ?? null,
        cursor?.n ?? null,
        cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /**
   * One active product of an approved store with variants, offers
   * and the store summary, or null — inactive, deleted,
   * unapproved-store and missing are indistinguishable.
   */
  async findPublicProduct(productId: string): Promise<CatalogDetailRow | null> {
    return this.db.queryOne<CatalogDetailRow>(
      `SELECT ${PRODUCT_COLUMNS},
              p.is_perishable, p.shelf_life_days, p.storage_note_en, p.storage_note_ne,
              p.is_returnable, p.is_refundable, p.return_window_hours,
              p.return_policy_note_en, p.return_policy_note_ne, p.attributes,
              0::numeric::text AS score,
              s.slug AS store_slug, s.name_en AS store_name_en,
              s.name_ne AS store_name_ne, s.logo_url AS store_logo_url,
              s.is_open AS store_is_open, store_is_open_now(s.id) AS store_open_now,
              s.rating_avg::text AS store_rating_avg,
              s.rating_count AS store_rating_count,
              s.min_order_amount::text AS store_min_order_amount,
              s.free_delivery_above::text AS store_free_delivery_above,
              ${variantsAgg('p')},
              ${offersAgg('p')}
         FROM products p
         JOIN stores s ON s.id = p.store_id
        WHERE p.id = $1 AND p.is_active AND p.deleted_at IS NULL
          AND s.status = 'approved' AND s.deleted_at IS NULL`,
      [productId],
    );
  }
}
