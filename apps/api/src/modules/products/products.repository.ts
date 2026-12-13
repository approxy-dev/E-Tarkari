import { Injectable } from '@nestjs/common';
import type { ProductUnit } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `products` statements T3.06 needs.
 *
 * The table (migration 0001) is store-scoped catalog: bilingual
 * names/descriptions, `base_unit` (the unit stock counts in),
 * freshness and return/refund policy fields, `search_keywords`,
 * flat `attributes` JSONB, a main image plus `extra_images` JSONB,
 * `is_active` and soft-delete. Two database facts shape this module:
 *
 *   - `uq_product_name_per_store` is a **partial** unique index on
 *     `(store_id, lower(name_en)) WHERE deleted_at IS NULL` — the
 *     name is case-insensitively unique among live products of one
 *     store, the same name in another store is fine, and
 *     soft-deleting frees the name for reuse.
 *   - An `inventory` row is auto-created by trigger
 *     (`trg_products_inventory`); `in_stock` here is
 *     `quantity_on_hand - reserved_qty > 0` read from it, never a
 *     quantity on the wire. There is no audit trigger on `products`,
 *     so audit is entirely API-written.
 *
 * Every read is scoped to the store in the path, so a product id
 * from another store is simply not found (cross-store 404).
 */

export interface ProductRow extends Row {
  id: string;
  store_id: string;
  category_id: string | null;
  name_en: string;
  name_ne: string;
  description_en: string | null;
  description_ne: string | null;
  search_keywords: string | null;
  image_url: string | null;
  extra_images: unknown;
  base_unit: ProductUnit;
  is_organic: boolean;
  origin: string | null;
  is_perishable: boolean;
  shelf_life_days: number | null;
  storage_note_en: string | null;
  storage_note_ne: string | null;
  is_returnable: boolean;
  is_refundable: boolean;
  return_window_hours: number;
  return_policy_note_en: string | null;
  return_policy_note_ne: string | null;
  is_active: boolean;
  sort_order: number;
  attributes: Record<string, string | number | boolean | null>;
  in_stock: boolean;
  /** Cheapest active variant's price (NUMERIC string), null when none. T3.07. */
  min_variant_price: string | null;
  created_at: Date;
  updated_at: Date;
}

/** Writable product fields, already validated by the schema. `baseUnit` is create-only. */
export interface ProductFields {
  categoryId?: string | null;
  nameEn?: string;
  nameNe?: string;
  descriptionEn?: string | null;
  descriptionNe?: string | null;
  searchKeywords?: string | null;
  imageFileKey?: string | null;
  extraImageFileKeys?: string[];
  baseUnit?: ProductUnit;
  isOrganic?: boolean;
  origin?: string | null;
  isPerishable?: boolean;
  shelfLifeDays?: number | null;
  storageNoteEn?: string | null;
  storageNoteNe?: string | null;
  isReturnable?: boolean;
  isRefundable?: boolean;
  returnWindowHours?: number;
  returnPolicyNoteEn?: string | null;
  returnPolicyNoteNe?: string | null;
  isActive?: boolean;
  sortOrder?: number;
  attributes?: Record<string, string | number | boolean | null>;
}

/** The store facts a product read/write decides on, with the caller's staff role. */
export interface ProductStoreRow extends Row {
  id: string;
  owner_id: string;
  status: 'pending' | 'approved' | 'suspended' | 'closed';
  staff_role: 'manager' | 'staff' | null;
}

const PRODUCT_COLUMNS = `p.id, p.store_id, p.category_id, p.name_en, p.name_ne,
  p.description_en, p.description_ne, p.search_keywords, p.image_url,
  p.extra_images, p.base_unit, p.is_organic, p.origin, p.is_perishable,
  p.shelf_life_days, p.storage_note_en, p.storage_note_ne, p.is_returnable,
  p.is_refundable, p.return_window_hours, p.return_policy_note_en,
  p.return_policy_note_ne, p.is_active, p.sort_order, p.attributes,
  COALESCE(i.quantity_on_hand - i.reserved_qty, 0) > 0 AS in_stock,
  (SELECT min(v.price) FROM product_variants v
    WHERE v.product_id = p.id AND v.is_active) AS min_variant_price,
  p.created_at, p.updated_at`;

const PRODUCT_FROM = `FROM products p
  LEFT JOIN inventory i ON i.product_id = p.id`;

/**
 * Field-to-column allowlist for the partial update. Identifiers come
 * only from this constant map, never from caller input (roadmap §3
 * rule 2); values are always bind parameters. `baseUnit` is absent
 * on purpose: it is immutable after creation (see the schema).
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof ProductFields, string]> = [
  ['categoryId', 'category_id'],
  ['nameEn', 'name_en'],
  ['nameNe', 'name_ne'],
  ['descriptionEn', 'description_en'],
  ['descriptionNe', 'description_ne'],
  ['searchKeywords', 'search_keywords'],
  ['imageFileKey', 'image_url'],
  ['isOrganic', 'is_organic'],
  ['origin', 'origin'],
  ['isPerishable', 'is_perishable'],
  ['shelfLifeDays', 'shelf_life_days'],
  ['storageNoteEn', 'storage_note_en'],
  ['storageNoteNe', 'storage_note_ne'],
  ['isReturnable', 'is_returnable'],
  ['isRefundable', 'is_refundable'],
  ['returnWindowHours', 'return_window_hours'],
  ['returnPolicyNoteEn', 'return_policy_note_en'],
  ['returnPolicyNoteNe', 'return_policy_note_ne'],
  ['isActive', 'is_active'],
  ['sortOrder', 'sort_order'],
];

/** Escapes a search term for `ILIKE ... ESCAPE '\'` so `%`/`_` in `q` are literal. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

@Injectable()
export class ProductsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The live store plus the caller's staff role in it (null when the
   * caller is not staff), or null when the store is missing/deleted.
   * One query decides public-vs-management visibility and write
   * access; the service interprets it.
   */
  async findStore(storeId: string, callerId: string | null): Promise<ProductStoreRow | null> {
    return this.db.queryOne<ProductStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2::uuid
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** As {@link findStore}, locking the store row for the write transaction. */
  async lockStore(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<ProductStoreRow | null> {
    const { rows } = await client.query<ProductStoreRow>(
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
   * One keyset page of a store's live products, ordered
   * `(sort_order, name_en, id)` — shelf order. `includeInactive`
   * widens past `is_active` for the management view; the category
   * filter does not roll up subcategories; `q` is a case-insensitive
   * substring over both names and the search keywords (the trigram
   * indexes from 0001 serve it).
   */
  async list(
    storeId: string,
    options: {
      includeInactive: boolean;
      categoryId?: string;
      q?: string;
      cursor: { s: number; n: string; id: string } | null;
      fetchLimit: number;
    },
  ): Promise<ProductRow[]> {
    return this.db.query<ProductRow>(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_FROM}
        WHERE p.store_id = $1 AND p.deleted_at IS NULL
          AND ($2::boolean OR p.is_active)
          AND ($3::uuid IS NULL OR p.category_id = $3::uuid)
          AND ($4::text IS NULL OR p.name_en ILIKE $4 ESCAPE '\\'
               OR p.name_ne ILIKE $4 ESCAPE '\\'
               OR p.search_keywords ILIKE $4 ESCAPE '\\')
          AND ($5::int IS NULL OR (p.sort_order, p.name_en, p.id) > ($5::int, $6::text, $7::uuid))
        ORDER BY p.sort_order ASC, p.name_en ASC, p.id ASC
        LIMIT $8`,
      [
        storeId,
        options.includeInactive,
        options.categoryId ?? null,
        options.q === undefined ? null : likePattern(options.q),
        options.cursor?.s ?? null,
        options.cursor?.n ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /** One live product of this store, or null. Cross-store ids are not found. */
  async findById(storeId: string, productId: string): Promise<ProductRow | null> {
    return this.db.queryOne<ProductRow>(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_FROM}
        WHERE p.store_id = $1 AND p.id = $2 AND p.deleted_at IS NULL`,
      [storeId, productId],
    );
  }

  /** One live product of this store, locked for the transaction. */
  async lockById(client: TxClient, storeId: string, productId: string): Promise<ProductRow | null> {
    const { rows } = await client.query<ProductRow>(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_FROM}
        WHERE p.store_id = $1 AND p.id = $2 AND p.deleted_at IS NULL
        FOR UPDATE OF p`,
      [storeId, productId],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether a live product of this store already holds this English
   * name, case-insensitively — the partial unique index's view, so
   * a soft-deleted product's name does not count.
   */
  async nameTaken(
    client: TxClient,
    storeId: string,
    nameEn: string,
    exceptProductId?: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM products
        WHERE store_id = $1 AND lower(name_en) = lower($2) AND deleted_at IS NULL
          AND ($3::uuid IS NULL OR id <> $3)
        LIMIT 1`,
      [storeId, nameEn, exceptProductId ?? null],
    );
    return rows.length === 1;
  }

  /**
   * Whether a category may be assigned: `missing` when it does not
   * exist, `inactive` when it or any ancestor is inactive (the
   * public tree hides that whole subtree, T3.05, so a product filed
   * there would be in a category shoppers cannot browse to), else
   * `ok`. The path guard keeps a legacy cycle from recursing
   * forever, as in the categories repository.
   */
  async categoryState(
    client: TxClient,
    categoryId: string,
  ): Promise<'ok' | 'missing' | 'inactive'> {
    const { rows } = await client.query<{ found: boolean; all_active: boolean }>(
      `WITH RECURSIVE chain AS (
         SELECT id, parent_id, is_active, ARRAY[id] AS path
           FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id, c.parent_id, c.is_active, chain.path || c.id
           FROM categories c
           JOIN chain ON c.id = chain.parent_id
          WHERE NOT c.id = ANY(chain.path)
       )
       SELECT count(*) > 0 AS found, COALESCE(bool_and(is_active), false) AS all_active
         FROM chain`,
      [categoryId],
    );
    const row = rows[0];
    if (!row || !row.found) return 'missing';
    return row.all_active ? 'ok' : 'inactive';
  }

  /**
   * The sort_order that appends after the store's live products
   * (`max + 1`, or 1 for the first). Concurrent appends may share a
   * value; shelf order then falls to name/id, harmless for display.
   */
  async nextSortOrder(client: TxClient, storeId: string): Promise<number> {
    const { rows } = await client.query<{ next: number }>(
      `SELECT COALESCE(max(sort_order), 0) + 1 AS next
         FROM products
        WHERE store_id = $1 AND deleted_at IS NULL`,
      [storeId],
    );
    return rows[0]?.next ?? 1;
  }

  async insert(
    client: TxClient,
    storeId: string,
    fields: Required<Pick<ProductFields, 'nameEn' | 'nameNe' | 'baseUnit' | 'sortOrder'>> &
      ProductFields,
  ): Promise<ProductRow> {
    const { rows } = await client.query<ProductRow>(
      `INSERT INTO products
         (store_id, category_id, name_en, name_ne, description_en, description_ne,
          search_keywords, image_url, extra_images, base_unit, is_organic, origin,
          is_perishable, shelf_life_days, storage_note_en, storage_note_ne,
          is_returnable, is_refundable, return_window_hours, return_policy_note_en,
          return_policy_note_ne, is_active, sort_order, attributes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14,
               $15, $16, $17, $18, $19, $20, $21, $22, $23, $24::jsonb)
       RETURNING id`,
      [
        storeId,
        fields.categoryId ?? null,
        fields.nameEn,
        fields.nameNe,
        fields.descriptionEn ?? null,
        fields.descriptionNe ?? null,
        fields.searchKeywords ?? null,
        fields.imageFileKey ?? null,
        JSON.stringify(fields.extraImageFileKeys ?? []),
        fields.baseUnit,
        fields.isOrganic ?? false,
        fields.origin ?? null,
        fields.isPerishable ?? true,
        fields.shelfLifeDays ?? null,
        fields.storageNoteEn ?? null,
        fields.storageNoteNe ?? null,
        fields.isReturnable ?? false,
        fields.isRefundable ?? true,
        fields.returnWindowHours ?? 24,
        fields.returnPolicyNoteEn ?? null,
        fields.returnPolicyNoteNe ?? null,
        fields.isActive ?? true,
        fields.sortOrder,
        JSON.stringify(fields.attributes ?? {}),
      ],
    );
    const inserted = rows[0];
    if (!inserted) throw new Error('INSERT into products returned no row');
    // Re-read through the join so the response carries the trigger-
    // created inventory row's in_stock (false at birth) like any read.
    const row = await this.lockById(client, storeId, inserted.id);
    if (!row) throw new Error('INSERT into products: row vanished in its transaction');
    return row;
  }

  /**
   * Applies the present fields and returns the row. The caller holds
   * the product (and store) lock and has already decided the change
   * is legal. `extraImageFileKeys`/`attributes` write JSONB and are
   * handled beside the scalar allowlist.
   */
  async update(
    client: TxClient,
    storeId: string,
    productId: string,
    fields: ProductFields,
  ): Promise<ProductRow> {
    const assignments: string[] = [];
    const params: unknown[] = [storeId, productId];
    for (const [field, column] of UPDATE_COLUMNS) {
      const value = fields[field];
      if (value === undefined) continue;
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    }
    if (fields.extraImageFileKeys !== undefined) {
      params.push(JSON.stringify(fields.extraImageFileKeys));
      assignments.push(`extra_images = $${params.length}::jsonb`);
    }
    if (fields.attributes !== undefined) {
      params.push(JSON.stringify(fields.attributes));
      assignments.push(`attributes = $${params.length}::jsonb`);
    }
    if (assignments.length > 0) {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE products SET ${assignments.join(', ')}
          WHERE store_id = $1 AND id = $2 AND deleted_at IS NULL
          RETURNING id`,
        params,
      );
      if (!rows[0]) throw new Error('UPDATE products returned no row');
    }
    const row = await this.lockById(client, storeId, productId);
    if (!row) throw new Error('UPDATE products: row vanished under its lock');
    return row;
  }

  /** Soft-deletes the product. History (orders, movements) keeps its rows. */
  async softDelete(client: TxClient, storeId: string, productId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE products SET deleted_at = now()
        WHERE store_id = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [storeId, productId],
    );
    return rows.length === 1;
  }
}
