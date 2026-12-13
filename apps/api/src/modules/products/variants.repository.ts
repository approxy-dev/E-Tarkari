import { Injectable } from '@nestjs/common';
import type { ProductUnit } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `product_variants` statements T3.07 needs.
 *
 * The table (migration 0001) is a product's sellable options:
 * bilingual names, sold `unit`, `base_qty` stock consumed per sold
 * unit (in the product's `base_unit`), `price`/`mrp` money,
 * fractional-ordering rules, `sku`/`barcode`, `weight_grams`,
 * `is_active`. Database facts that shape this module:
 *
 *   - **No `deleted_at`, no `sort_order`, no default flag.** DELETE
 *     deactivates (`is_active = false`); list order is creation
 *     order (`created_at, id`), which is also the de facto default
 *     (first active variant).
 *   - Uniques are `(product_id, name_en)` and `(product_id, sku)`
 *     — per product, exact-case; `barcode` has no unique at all.
 *   - `trg_audit_variants_u` audits any UPDATE touching price, mrp
 *     or is_active (full old/new row, action
 *     `product_variants.update`). There is no INSERT trigger, so
 *     creation is API-audited; see `variants.service.ts`.
 *   - Money/quantity columns are NUMERIC; `pg` returns them as
 *     strings and they stay strings end to end.
 *
 * Every read joins through the product to the store in the path, so
 * a variant (or product) id from another store is simply not found
 * (cross-store 404), and a soft-deleted product's variants are gone
 * from every API view with it.
 */

export interface VariantRow extends Row {
  id: string;
  product_id: string;
  name_en: string;
  name_ne: string;
  unit: ProductUnit;
  /** NUMERIC(10,3) as a string, e.g. '0.500'. */
  base_qty: string;
  /** NUMERIC(12,2) as a string, e.g. '55.00'. */
  price: string;
  mrp: string | null;
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
  sku: string | null;
  barcode: string | null;
  weight_grams: number | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

/** Writable variant fields, already validated. Decimals are wire strings. */
export interface VariantFields {
  nameEn?: string;
  nameNe?: string;
  unit?: ProductUnit;
  baseQty?: string;
  price?: string;
  mrp?: string | null;
  allowFractional?: boolean;
  minOrderQty?: string;
  qtyStep?: string;
  maxOrderQty?: string | null;
  sku?: string | null;
  barcode?: string | null;
  weightGrams?: number | null;
  isActive?: boolean;
}

const VARIANT_COLUMNS = `v.id, v.product_id, v.name_en, v.name_ne, v.unit,
  v.base_qty, v.price, v.mrp, v.allow_fractional, v.min_order_qty,
  v.qty_step, v.max_order_qty, v.sku, v.barcode, v.weight_grams,
  v.is_active, v.created_at, v.updated_at`;

const VARIANT_FROM = `FROM product_variants v
  JOIN products p ON p.id = v.product_id`;

/** The same columns unqualified, for `INSERT ... RETURNING`. */
const VARIANT_COLUMNS_PLAIN = `id, product_id, name_en, name_ne, unit,
  base_qty, price, mrp, allow_fractional, min_order_qty,
  qty_step, max_order_qty, sku, barcode, weight_grams,
  is_active, created_at, updated_at`;

/**
 * Field-to-column allowlist for the partial update. Identifiers come
 * only from this constant map, never from caller input (roadmap §3
 * rule 2); values are always bind parameters.
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof VariantFields, string]> = [
  ['nameEn', 'name_en'],
  ['nameNe', 'name_ne'],
  ['unit', 'unit'],
  ['baseQty', 'base_qty'],
  ['price', 'price'],
  ['mrp', 'mrp'],
  ['allowFractional', 'allow_fractional'],
  ['minOrderQty', 'min_order_qty'],
  ['qtyStep', 'qty_step'],
  ['maxOrderQty', 'max_order_qty'],
  ['sku', 'sku'],
  ['barcode', 'barcode'],
  ['weightGrams', 'weight_grams'],
  ['isActive', 'is_active'],
];

@Injectable()
export class VariantsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * All variants of one live product of this store, creation order.
   * `includeInactive` widens past `is_active` for the management
   * view. The caller has already decided visibility of the
   * store/product itself.
   */
  async list(storeId: string, productId: string, includeInactive: boolean): Promise<VariantRow[]> {
    return this.db.query<VariantRow>(
      `SELECT ${VARIANT_COLUMNS} ${VARIANT_FROM}
        WHERE p.store_id = $1 AND v.product_id = $2 AND p.deleted_at IS NULL
          AND ($3::boolean OR v.is_active)
        ORDER BY v.created_at ASC, v.id ASC`,
      [storeId, productId, includeInactive],
    );
  }

  /** One variant of this store's live product, or null. Cross-store ids are not found. */
  async findById(
    storeId: string,
    productId: string,
    variantId: string,
  ): Promise<VariantRow | null> {
    return this.db.queryOne<VariantRow>(
      `SELECT ${VARIANT_COLUMNS} ${VARIANT_FROM}
        WHERE p.store_id = $1 AND v.product_id = $2 AND v.id = $3
          AND p.deleted_at IS NULL`,
      [storeId, productId, variantId],
    );
  }

  /** One variant of this product, locked for the transaction. */
  async lockById(
    client: TxClient,
    productId: string,
    variantId: string,
  ): Promise<VariantRow | null> {
    const { rows } = await client.query<VariantRow>(
      `SELECT ${VARIANT_COLUMNS} FROM product_variants v
        WHERE v.product_id = $1 AND v.id = $2
        FOR UPDATE OF v`,
      [productId, variantId],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether a sibling variant already holds this English name or SKU
   * — the DB uniques' exact-case, per-product view. The uniques
   * themselves are the race backstop (mapped to the same 409s).
   */
  async nameOrSkuTaken(
    client: TxClient,
    productId: string,
    nameEn: string | undefined,
    sku: string | null | undefined,
    exceptVariantId?: string,
  ): Promise<{ nameTaken: boolean; skuTaken: boolean }> {
    const { rows } = await client.query<{ name_taken: boolean; sku_taken: boolean }>(
      `SELECT
         COALESCE(bool_or(name_en = $2), false) AS name_taken,
         COALESCE(bool_or(sku IS NOT NULL AND sku = $3), false) AS sku_taken
         FROM product_variants
        WHERE product_id = $1
          AND ($4::uuid IS NULL OR id <> $4)`,
      [productId, nameEn ?? null, sku ?? null, exceptVariantId ?? null],
    );
    const row = rows[0];
    return { nameTaken: row?.name_taken ?? false, skuTaken: row?.sku_taken ?? false };
  }

  async insert(
    client: TxClient,
    productId: string,
    fields: Required<Pick<VariantFields, 'nameEn' | 'nameNe' | 'unit' | 'baseQty' | 'price'>> &
      VariantFields,
  ): Promise<VariantRow> {
    const { rows } = await client.query<VariantRow>(
      `INSERT INTO product_variants
         (product_id, name_en, name_ne, unit, base_qty, price, mrp,
          allow_fractional, min_order_qty, qty_step, max_order_qty,
          sku, barcode, weight_grams, is_active)
       VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric,
               $8, $9::numeric, $10::numeric, $11::numeric,
               $12, $13, $14, $15)
       RETURNING ${VARIANT_COLUMNS_PLAIN}`,
      [
        productId,
        fields.nameEn,
        fields.nameNe,
        fields.unit,
        fields.baseQty,
        fields.price,
        fields.mrp ?? null,
        fields.allowFractional ?? false,
        fields.minOrderQty ?? '1',
        fields.qtyStep ?? '1',
        fields.maxOrderQty ?? null,
        fields.sku ?? null,
        fields.barcode ?? null,
        fields.weightGrams ?? null,
        fields.isActive ?? true,
      ],
    );
    const inserted = rows[0];
    if (!inserted) throw new Error('INSERT into product_variants returned no row');
    return inserted;
  }

  /**
   * Applies the present fields and returns the row. The caller holds
   * the store/product/variant locks and has already decided the
   * change is legal and non-empty. A price/mrp/is_active change
   * fires the audit trigger inside this same statement.
   */
  async update(
    client: TxClient,
    productId: string,
    variantId: string,
    fields: VariantFields,
  ): Promise<VariantRow> {
    const assignments: string[] = [];
    const params: unknown[] = [productId, variantId];
    for (const [field, column] of UPDATE_COLUMNS) {
      const value = fields[field];
      if (value === undefined) continue;
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    }
    if (assignments.length > 0) {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE product_variants SET ${assignments.join(', ')}
          WHERE product_id = $1 AND id = $2
          RETURNING id`,
        params,
      );
      if (!rows[0]) throw new Error('UPDATE product_variants returned no row');
    }
    const row = await this.lockById(client, productId, variantId);
    if (!row) throw new Error('UPDATE product_variants: row vanished under its lock');
    return row;
  }
}
