import { Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  CreateVariantBody,
  UpdateVariantBody,
  VariantListQuery,
  VariantListResponse,
  VariantResponse,
} from '../../openapi/schemas/variants.schema.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import {
  ProductsRepository,
  type ProductRow,
  type ProductStoreRow,
} from './products.repository.js';
import {
  moneyToPaisa,
  quantityToMilli,
  variantRuleViolations,
  type VariantRuleState,
} from './variant-rules.js';
import { VariantsRepository, type VariantFields, type VariantRow } from './variants.repository.js';

/**
 * Product variants (T3.07): sellable options with prices.
 *
 * Audience mirrors products (T3.06): writes are admin, the owner, or
 * a **manager**; plain staff read but get 403 on write; a cross-store
 * probe — including a product id under the wrong store — gets the
 * ownership 404 on every verb. Writes are allowed in any store
 * status and on an inactive product (pricing before approval /
 * activation); only a missing/deleted store or product refuses.
 *
 * List/detail are `@Public()` + `@OptionalAuth()`: anonymous shoppers
 * see active variants of an active product of an **approved** store;
 * a caller with store access (owner/staff/admin) also sees inactive
 * variants, inactive products and unapproved stores. The list
 * widening is explicit (`includeInactive=true`: anonymous 401,
 * signed-in without access 404); the detail widening is implicit.
 * A soft-deleted product's variants are 404 for everyone.
 *
 * DELETE **deactivates** and returns the row (the categories
 * pattern): `product_variants` has no `deleted_at`, and cart/order
 * history references variants. Idempotent — deleting an inactive
 * variant answers it unchanged. Reactivation is PATCH
 * `isActive: true`. The English name and SKU stay taken while
 * inactive (the DB uniques have no partial clause), unlike product
 * names freed by soft-delete.
 *
 * Rules live in `variant-rules.ts` (decimal-string money/quantities,
 * price > 0, mrp ≥ price, whole-only, min-is-a-step-multiple, unit
 * compatibility + exact same-family conversion) and are checked on
 * the merged state, so a PATCH cannot strand the row incoherent.
 * Duplicate name/SKU within the product are 409
 * `VARIANT_NAME_TAKEN`/`VARIANT_SKU_TAKEN` (pre-checked in the write
 * transaction; the DB uniques are the race backstop, mapped to the
 * same codes). Barcode is deliberately not unique.
 *
 * Audit: the DB trigger `trg_audit_variants_u` owns price/mrp/
 * is_active updates (action `product_variants.update`, entity_type
 * `product_variants`, full old/new row, actor from `app.user_id`).
 * So `variant.create` is API-written (no INSERT trigger),
 * `variant.update` is API-written only when a patch changed none of
 * the trigger-watched columns, and DELETE-deactivation writes no
 * API row — the is_active flip is the trigger's. One event, one
 * row (roadmap §3 rule 8; the `store.update` precedent). A no-op
 * PATCH writes nothing at all.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Columns whose change the DB audit trigger already records. */
const TRIGGER_WATCHED = new Set(['price', 'mrp', 'isActive']);

export interface VariantAuditContext {
  ip?: string | null;
}

@Injectable()
export class VariantsService {
  constructor(
    private readonly db: DbService,
    private readonly products: ProductsRepository,
    private readonly repo: VariantsRepository,
    private readonly audit: AuditService,
  ) {}

  // ---- writes ---------------------------------------------------------------

  async create(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    body: CreateVariantBody,
    context: VariantAuditContext = {},
  ): Promise<VariantResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      assertRules(
        {
          unit: body.unit,
          baseQty: body.baseQty,
          price: body.price,
          mrp: body.mrp ?? null,
          allowFractional: body.allowFractional ?? false,
          minOrderQty: body.minOrderQty ?? '1',
          qtyStep: body.qtyStep ?? '1',
          maxOrderQty: body.maxOrderQty ?? null,
        },
        product,
      );
      await this.assertNameSkuFree(client, product.id, body.nameEn, body.sku);
      const created = await this.repo.insert(client, product.id, { ...body });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.variantCreate,
        entityType: 'variant',
        entityId: created.id,
        data: {
          storeId: store.id,
          productId: product.id,
          nameEn: created.name_en,
          unit: created.unit,
          baseQty: created.base_qty,
          price: created.price,
          mrp: created.mrp,
          isActive: created.is_active,
          hasSku: created.sku !== null,
          hasBarcode: created.barcode !== null,
        },
        ip: context.ip ?? null,
      });
      return created;
    });
    return toVariantResponse(row);
  }

  async update(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    variantId: string,
    body: UpdateVariantBody,
    context: VariantAuditContext = {},
  ): Promise<VariantResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!UUID_SHAPE.test(variantId)) throw Errors.notFound('variant');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      const current = await this.repo.lockById(client, product.id, variantId);
      if (current === null) throw Errors.notFound('variant');

      assertRules(mergedState(current, body), product);
      await this.assertNameSkuFree(client, product.id, body.nameEn, body.sku, variantId);

      const fields: VariantFields = { ...body };
      const changed = changedFields(current, fields);
      if (changed.length === 0) return current;
      const updated = await this.repo.update(client, product.id, variantId, fields);

      // The trigger recorded this update if it touched price/mrp/
      // is_active; the API row would duplicate it. Only a patch the
      // trigger cannot see gets `variant.update`.
      if (!changed.some((field) => TRIGGER_WATCHED.has(field))) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.variantUpdate,
          entityType: 'variant',
          entityId: variantId,
          oldData: auditSlice(current, changed),
          data: {
            storeId: store.id,
            productId: product.id,
            fields: changed,
            ...auditSlice(updated, changed),
          },
          ip: context.ip ?? null,
        });
      }
      return updated;
    });
    return toVariantResponse(row);
  }

  /**
   * Deactivate (soft-delete): the row and its history stay; the
   * variant leaves the public shelf. Idempotent. The is_active flip
   * is audited by the DB trigger, so no API row is written here.
   */
  async remove(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    variantId: string,
  ): Promise<VariantResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!UUID_SHAPE.test(variantId)) throw Errors.notFound('variant');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      const current = await this.repo.lockById(client, product.id, variantId);
      if (current === null) throw Errors.notFound('variant');
      if (!current.is_active) return current;
      return this.repo.update(client, product.id, variantId, { isActive: false });
    });
    return toVariantResponse(row);
  }

  // ---- reads (public, widened for store access) --------------------------------

  async list(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    productId: string,
    query: VariantListQuery,
  ): Promise<VariantListResponse> {
    const includeInactive = query.includeInactive ?? false;
    if (includeInactive && caller === undefined) throw Errors.unauthorized();
    if (!UUID_SHAPE.test(storeId) || !UUID_SHAPE.test(productId)) {
      throw Errors.notFound('product');
    }
    const { store } = await this.visibleProduct(caller, storeId, productId);
    if (includeInactive && !hasStoreAccess(caller, store)) ownershipFailure();
    const rows = await this.repo.list(store.id, productId, includeInactive);
    return { items: rows.map(toVariantResponse) };
  }

  async get(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    productId: string,
    variantId: string,
  ): Promise<VariantResponse> {
    if (!UUID_SHAPE.test(storeId) || !UUID_SHAPE.test(productId) || !UUID_SHAPE.test(variantId)) {
      throw Errors.notFound('variant');
    }
    const { store } = await this.visibleProduct(caller, storeId, productId);
    const row = await this.repo.findById(store.id, productId, variantId);
    if (row === null) throw Errors.notFound('variant');
    if (!row.is_active && !hasStoreAccess(caller, store)) throw Errors.notFound('variant');
    return toVariantResponse(row);
  }

  // ---- internals -----------------------------------------------------------------

  /** Route roles already enforce this; the service repeats it for future callers. */
  private assertWriteRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  /**
   * Locks the store row and re-verifies write access under the lock:
   * admin, owner or manager. Plain staff get 403; anyone else — and
   * a missing/deleted store — the ownership 404. (The products
   * pattern; duplicated rather than shared because each service
   * owns its audience decision.)
   */
  private async lockWritable(
    caller: AuthenticatedUser,
    client: TxClient,
    storeId: string,
  ): Promise<ProductStoreRow> {
    const store = await this.products.lockStore(client, storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return store;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }

  /** The live product of this store, locked; cross-store/deleted is 404. */
  private async lockProduct(
    client: TxClient,
    storeId: string,
    productId: string,
  ): Promise<ProductRow> {
    const product = await this.products.lockById(client, storeId, productId);
    if (product === null) throw Errors.notFound('product');
    return product;
  }

  /**
   * Store + product for a read, refusing what this caller may not
   * see: missing/deleted store or product, and — for a caller
   * without store access — an unapproved store or inactive product
   * (the public shelf rule). All are the same 404.
   */
  private async visibleProduct(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    productId: string,
  ): Promise<{ store: ProductStoreRow; product: ProductRow }> {
    const store = await this.products.findStore(storeId, caller?.id ?? null);
    if (store === null) throw Errors.notFound('product');
    const product = await this.products.findById(store.id, productId);
    if (product === null) throw Errors.notFound('product');
    const publiclyVisible = product.is_active && store.status === 'approved';
    if (!publiclyVisible && !hasStoreAccess(caller, store)) {
      throw Errors.notFound('product');
    }
    return { store, product };
  }

  /** Duplicate name/SKU within the product is a 409, like duplicate product names. */
  private async assertNameSkuFree(
    client: TxClient,
    productId: string,
    nameEn: string | undefined,
    sku: string | null | undefined,
    exceptVariantId?: string,
  ): Promise<void> {
    if (nameEn === undefined && (sku === undefined || sku === null)) return;
    const { nameTaken, skuTaken } = await this.repo.nameOrSkuTaken(
      client,
      productId,
      nameEn,
      sku,
      exceptVariantId,
    );
    if (nameTaken) throw new AppError('VARIANT_NAME_TAKEN');
    if (skuTaken) throw new AppError('VARIANT_SKU_TAKEN');
  }
}

/** Whether this caller may see the management view of this store. */
function hasStoreAccess(caller: AuthenticatedUser | undefined, store: ProductStoreRow): boolean {
  return (
    caller !== undefined &&
    (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role !== null)
  );
}

/** The merged rule state: stored row with the patch applied. */
function mergedState(current: VariantRow, body: UpdateVariantBody): VariantRuleState {
  return {
    unit: body.unit ?? current.unit,
    baseQty: body.baseQty ?? current.base_qty,
    price: body.price ?? current.price,
    mrp: body.mrp !== undefined ? body.mrp : current.mrp,
    allowFractional: body.allowFractional ?? current.allow_fractional,
    minOrderQty: body.minOrderQty ?? current.min_order_qty,
    qtyStep: body.qtyStep ?? current.qty_step,
    maxOrderQty: body.maxOrderQty !== undefined ? body.maxOrderQty : current.max_order_qty,
  };
}

/** Semantic rules on the merged state; every violation is a field error, not a 500. */
function assertRules(state: VariantRuleState, product: ProductRow): void {
  const violations = variantRuleViolations(state, product.base_unit);
  if (violations.length > 0) throw Errors.validation(violations);
}

/**
 * Which fields a patch actually changes, by wire name. Decimals
 * compare by scaled value, so `"55.1"` over a stored `55.10` is the
 * no-op it is (and must not fire the price audit trigger).
 */
function changedFields(current: VariantRow, fields: VariantFields): string[] {
  const pairs: Array<[string, boolean]> = [
    ['nameEn', fields.nameEn !== undefined && fields.nameEn !== current.name_en],
    ['nameNe', fields.nameNe !== undefined && fields.nameNe !== current.name_ne],
    ['unit', fields.unit !== undefined && fields.unit !== current.unit],
    [
      'baseQty',
      fields.baseQty !== undefined &&
        quantityToMilli(fields.baseQty) !== quantityToMilli(current.base_qty),
    ],
    [
      'price',
      fields.price !== undefined && moneyToPaisa(fields.price) !== moneyToPaisa(current.price),
    ],
    [
      'mrp',
      fields.mrp !== undefined &&
        ((fields.mrp === null) !== (current.mrp === null) ||
          (fields.mrp !== null &&
            current.mrp !== null &&
            moneyToPaisa(fields.mrp) !== moneyToPaisa(current.mrp))),
    ],
    [
      'allowFractional',
      fields.allowFractional !== undefined && fields.allowFractional !== current.allow_fractional,
    ],
    [
      'minOrderQty',
      fields.minOrderQty !== undefined &&
        quantityToMilli(fields.minOrderQty) !== quantityToMilli(current.min_order_qty),
    ],
    [
      'qtyStep',
      fields.qtyStep !== undefined &&
        quantityToMilli(fields.qtyStep) !== quantityToMilli(current.qty_step),
    ],
    [
      'maxOrderQty',
      fields.maxOrderQty !== undefined &&
        ((fields.maxOrderQty === null) !== (current.max_order_qty === null) ||
          (fields.maxOrderQty !== null &&
            current.max_order_qty !== null &&
            quantityToMilli(fields.maxOrderQty) !== quantityToMilli(current.max_order_qty))),
    ],
    ['sku', fields.sku !== undefined && fields.sku !== current.sku],
    ['barcode', fields.barcode !== undefined && fields.barcode !== current.barcode],
    [
      'weightGrams',
      fields.weightGrams !== undefined && fields.weightGrams !== current.weight_grams,
    ],
    ['isActive', fields.isActive !== undefined && fields.isActive !== current.is_active],
  ];
  return pairs.filter(([, changed]) => changed).map(([name]) => name);
}

/**
 * The audit slice of a row for the changed fields. Identity/pricing
 * values are safe to copy; the barcode is reported by presence only.
 */
function auditSlice(row: VariantRow, changed: string[]): Record<string, unknown> {
  const slice: Record<string, unknown> = {};
  for (const field of changed) {
    switch (field) {
      case 'nameEn':
        slice.nameEn = row.name_en;
        break;
      case 'nameNe':
        slice.nameNe = row.name_ne;
        break;
      case 'unit':
        slice.unit = row.unit;
        break;
      case 'baseQty':
        slice.baseQty = row.base_qty;
        break;
      case 'allowFractional':
        slice.allowFractional = row.allow_fractional;
        break;
      case 'minOrderQty':
        slice.minOrderQty = row.min_order_qty;
        break;
      case 'qtyStep':
        slice.qtyStep = row.qty_step;
        break;
      case 'maxOrderQty':
        slice.maxOrderQty = row.max_order_qty;
        break;
      case 'sku':
        slice.sku = row.sku;
        break;
      case 'barcode':
        slice.hasBarcode = row.barcode !== null;
        break;
      case 'weightGrams':
        slice.weightGrams = row.weight_grams;
        break;
      default:
        break; // price/mrp/isActive never reach the API row (trigger-owned).
    }
  }
  return slice;
}

/** Row to wire shape, field by field — never a spread of the row. Decimals stay strings. */
export function toVariantResponse(row: VariantRow): VariantResponse {
  return {
    id: row.id,
    productId: row.product_id,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    unit: row.unit,
    baseQty: row.base_qty,
    price: row.price,
    mrp: row.mrp,
    allowFractional: row.allow_fractional,
    minOrderQty: row.min_order_qty,
    qtyStep: row.qty_step,
    maxOrderQty: row.max_order_qty,
    sku: row.sku,
    barcode: row.barcode,
    weightGrams: row.weight_grams,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
