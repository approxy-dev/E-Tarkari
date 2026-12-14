import { Inject, Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  CreateProductBody,
  ProductDetailResponse,
  ProductListQuery,
  ProductResponse,
  UpdateProductBody,
} from '../../openapi/schemas/products.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { mergeImageSelection } from '../default-images/default-image-selection.js';
import { defaultImageSlugOf } from '../default-images/default-images.manifest.js';
import { UploadsService } from '../uploads/uploads.service.js';
import {
  ProductsRepository,
  type ProductFields,
  type ProductRow,
  type ProductStoreRow,
} from './products.repository.js';
import { VariantsRepository } from './variants.repository.js';
import { toVariantResponse } from './variants.service.js';

/**
 * Products (T3.06): store catalog CRUD with a public shelf.
 *
 * Audience (consistent with T3.03/T3.04, recorded in phase3-notes §6):
 *
 *   - Writes are admin, the owner, or a **manager**; plain staff read
 *     but get 403 on write (the store was listed to them), and a
 *     cross-store probe gets the ownership 404 on every verb. Delete
 *     is the same audience as PATCH, not owner-only: it is a
 *     soft-delete (history intact, name freed) and a manager who can
 *     deactivate and rename a product gains nothing by being refused
 *     the delete. Deleting the *store* stays owner-only (T3.03).
 *   - List/detail are `@Public()` + `@OptionalAuth()`: anonymous
 *     shoppers see active products of an **approved** store (a pending
 *     store's catalog is not public yet, the delivery-quote rule);
 *     a presented credential widens the view for a caller with store
 *     access (owner/staff/admin) to inactive products and unapproved
 *     stores. The list widening is explicit (`includeInactive=true`:
 *     anonymous 401, signed-in without access 404); the detail
 *     widening is implicit, since asking for one product by id is
 *     already a management-shaped request. Soft-deleted products are
 *     404 for everyone — history lives in the database, not the API.
 *   - Writes are allowed whatever the store's status (pending owners
 *     stock the shop before approval; a suspended store can fix its
 *     catalog). Only a deleted/missing store refuses, with 404.
 *
 * Rules: the English name is unique per store among live products
 * (409 `PRODUCT_NAME_TAKEN`; the partial index is the race backstop,
 * mapped in `db-error-mapper`); a category being assigned must exist
 * and be active through its whole ancestor chain (422), while a
 * product already filed under a since-deactivated category keeps it
 * — deactivating a category hides the tree node, not the products
 * (T3.05). `baseUnit` is immutable (schema). Images are the caller's
 * own confirmed `product_image` uploads, checked in the write
 * transaction (T3.02). No initial variant (T3.07) and no quantity on
 * the wire — `inStock` is a flag from the trigger-created inventory
 * row. Since T3.07 every response carries `minVariantPrice`
 * (cheapest active variant, null when none) and the detail embeds
 * the variants (active publicly; inactive included for store
 * access, matching the detail's own widening).
 *
 * Audit: no DB trigger exists on `products`, so `product.create/
 * update/delete` (entity `product`) are API-written inside the write
 * transaction; a PATCH that changes nothing writes no row. Payloads
 * carry names/flags/counts, never image storage keys.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProductAuditContext {
  ip?: string | null;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: ProductsRepository,
    private readonly variants: VariantsRepository,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  // ---- writes ---------------------------------------------------------------

  async create(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateProductBody,
    context: ProductAuditContext = {},
  ): Promise<ProductResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    assertClaimWindow(
      body.isReturnable ?? false,
      body.isRefundable ?? true,
      body.returnWindowHours ?? 24,
    );

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      await this.assertCategoryAssignable(client, body.categoryId);
      if (await this.repo.nameTaken(client, store.id, body.nameEn)) {
        throw new AppError('PRODUCT_NAME_TAKEN');
      }
      await this.assertImages(caller, body.imageFileKey, body.extraImageFileKeys, client);
      const { defaultImage: _defaultImage, ...fields } = body;
      const created = await this.repo.insert(client, store.id, {
        ...fields,
        imageFileKey:
          mergeImageSelection({
            kind: 'products',
            defaultField: 'defaultImage',
            fileKey: body.imageFileKey,
            defaultImage: body.defaultImage,
          }) ?? null,
        sortOrder: body.sortOrder ?? (await this.repo.nextSortOrder(client, store.id)),
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.productCreate,
        entityType: 'product',
        entityId: created.id,
        data: {
          storeId: store.id,
          categoryId: created.category_id,
          nameEn: created.name_en,
          baseUnit: created.base_unit,
          isActive: created.is_active,
          hasImage: created.image_url !== null,
          extraImageCount: storedExtraImages(created).length,
        },
        ip: context.ip ?? null,
      });
      return created;
    });
    return this.toProduct(row);
  }

  async update(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    body: UpdateProductBody,
    context: ProductAuditContext = {},
  ): Promise<ProductResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const current = await this.repo.lockById(client, store.id, productId);
      if (current === null) throw Errors.notFound('product');

      // Only a category *change* is re-validated: a product filed
      // under a category deactivated since keeps it while other
      // fields are patched (see the header).
      if (
        body.categoryId !== undefined &&
        body.categoryId !== null &&
        body.categoryId !== current.category_id
      ) {
        await this.assertCategoryAssignable(client, body.categoryId);
      }
      if (
        body.nameEn !== undefined &&
        (await this.repo.nameTaken(client, store.id, body.nameEn, productId))
      ) {
        throw new AppError('PRODUCT_NAME_TAKEN');
      }
      assertClaimWindow(
        body.isReturnable ?? current.is_returnable,
        body.isRefundable ?? current.is_refundable,
        body.returnWindowHours ?? current.return_window_hours,
      );
      await this.assertImages(caller, body.imageFileKey, body.extraImageFileKeys, client);
      const imageValue = mergeImageSelection({
        kind: 'products',
        defaultField: 'defaultImage',
        fileKey: body.imageFileKey,
        defaultImage: body.defaultImage,
      });
      assertNoMergedDuplicateImage(current, body, imageValue);

      const { defaultImage: _defaultImage, ...rest } = body;
      const fields: ProductFields = {
        ...rest,
        ...(imageValue !== undefined ? { imageFileKey: imageValue } : {}),
      };
      const updated = await this.repo.update(client, store.id, productId, fields);

      const changed = changedFields(current, updated);
      if (changed.length > 0) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.productUpdate,
          entityType: 'product',
          entityId: productId,
          oldData: auditSlice(current, changed),
          data: { storeId: store.id, fields: changed, ...auditSlice(updated, changed) },
          ip: context.ip ?? null,
        });
      }
      return updated;
    });
    return this.toProduct(row);
  }

  /**
   * Soft-delete: the row, its inventory and its history stay; the
   * product leaves every API view and its name is freed for reuse
   * (the partial unique index). A second DELETE is a 404 — the
   * product is already gone from the API's scope.
   */
  async remove(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    context: ProductAuditContext = {},
  ): Promise<void> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');

    await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const current = await this.repo.lockById(client, store.id, productId);
      if (current === null) throw Errors.notFound('product');
      if (!(await this.repo.softDelete(client, store.id, productId))) {
        throw Errors.notFound('product');
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.productDelete,
        entityType: 'product',
        entityId: productId,
        oldData: { storeId: store.id, nameEn: current.name_en, isActive: current.is_active },
        data: { storeId: store.id },
        ip: context.ip ?? null,
      });
    });
  }

  // ---- reads (public, widened for store access) --------------------------------

  async list(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    query: ProductListQuery,
  ): Promise<CursorPage<ProductResponse>> {
    const includeInactive = query.includeInactive ?? false;
    // The management view needs an identity before anything is
    // looked up, so the 401 reveals nothing about the store.
    if (includeInactive && caller === undefined) throw Errors.unauthorized();
    if (!UUID_SHAPE.test(storeId)) throw Errors.notFound('store');

    const store = await this.repo.findStore(storeId, caller?.id ?? null);
    if (store === null) throw Errors.notFound('store');
    const access = hasStoreAccess(caller, store);
    if (includeInactive && !access) ownershipFailure();
    // The public shelf is an approved store's active products. A
    // caller with store access may list their own store in any
    // status (active-only unless they asked for the management view).
    if (!access && store.status !== 'approved') throw Errors.notFound('store');

    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ s: number; n: string; id: string }>(query.cursor, {
            s: 'number',
            n: 'string',
            id: 'string',
          });
    if (cursor !== null && !UUID_SHAPE.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.list(store.id, {
      includeInactive,
      categoryId: query.categoryId,
      q: query.q,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(
      rows,
      limit,
      (row) => this.toProduct(row),
      (row) => ({ s: row.sort_order, n: row.name_en, id: row.id }),
    );
  }

  async get(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    productId: string,
  ): Promise<ProductDetailResponse> {
    if (!UUID_SHAPE.test(storeId) || !UUID_SHAPE.test(productId)) {
      throw Errors.notFound('product');
    }
    const store = await this.repo.findStore(storeId, caller?.id ?? null);
    if (store === null) throw Errors.notFound('product');
    const row = await this.repo.findById(store.id, productId);
    if (row === null) throw Errors.notFound('product');
    const access = hasStoreAccess(caller, store);
    const publiclyVisible = row.is_active && store.status === 'approved';
    if (!publiclyVisible && !access) {
      throw Errors.notFound('product');
    }
    // Embed variants matching the caller's view: active only for
    // the public, inactive included for store access (T3.07).
    const variants = await this.variants.list(store.id, productId, access);
    return { ...this.toProduct(row), variants: variants.map(toVariantResponse) };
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
   * admin, owner or manager. Plain staff get 403 (the store was
   * listed to them); anyone else — and a missing/deleted store — the
   * ownership 404.
   */
  private async lockWritable(
    caller: AuthenticatedUser,
    client: TxClient,
    storeId: string,
  ): Promise<ProductStoreRow> {
    const store = await this.repo.lockStore(client, storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return store;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }

  /** A category being assigned must exist and be active through its ancestors. */
  private async assertCategoryAssignable(
    client: TxClient,
    categoryId: string | null | undefined,
  ): Promise<void> {
    if (categoryId === undefined || categoryId === null) return;
    const state = await this.repo.categoryState(client, categoryId);
    if (state === 'missing') {
      throw Errors.validation([{ field: 'categoryId', rule: 'category_not_found' }]);
    }
    if (state === 'inactive') {
      throw Errors.validation([{ field: 'categoryId', rule: 'category_inactive' }]);
    }
  }

  /**
   * Image attach checks (T3.02): the caller's own confirmed
   * `product_image` uploads, inside this transaction. The uploads
   * service reports field `fileKey`; remap it to the field the
   * client actually sent.
   */
  private async assertImages(
    caller: AuthenticatedUser,
    imageFileKey: string | null | undefined,
    extraImageFileKeys: string[] | undefined,
    client: TxClient,
  ): Promise<void> {
    if (imageFileKey !== undefined && imageFileKey !== null) {
      await this.assertImage(caller, imageFileKey, 'imageFileKey', client);
    }
    for (const key of extraImageFileKeys ?? []) {
      await this.assertImage(caller, key, 'extraImageFileKeys', client);
    }
  }

  private async assertImage(
    caller: AuthenticatedUser,
    fileKey: string,
    field: string,
    client: TxClient,
  ): Promise<void> {
    try {
      await this.uploads.assertOwnedConfirmedUpload(caller.id, 'product_image', fileKey, client);
    } catch (error) {
      if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
        throw Errors.validation([{ field, rule: 'not_owned_confirmed_upload' }]);
      }
      throw error;
    }
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toProduct(row: ProductRow): ProductResponse {
    const image = this.imageFields(row.image_url);
    return {
      id: row.id,
      storeId: row.store_id,
      categoryId: row.category_id,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      descriptionEn: row.description_en,
      descriptionNe: row.description_ne,
      searchKeywords: row.search_keywords,
      imageFileKey: image.fileKey,
      imageUrl: image.url,
      defaultImage: defaultImageSlugOf(row.image_url),
      extraImages: storedExtraImages(row).map((stored) => {
        const fields = this.imageFields(stored);
        return { fileKey: fields.fileKey, url: fields.url as string };
      }),
      baseUnit: row.base_unit,
      isOrganic: row.is_organic,
      origin: row.origin,
      isPerishable: row.is_perishable,
      shelfLifeDays: row.shelf_life_days,
      storageNoteEn: row.storage_note_en,
      storageNoteNe: row.storage_note_ne,
      isReturnable: row.is_returnable,
      isRefundable: row.is_refundable,
      returnWindowHours: row.return_window_hours,
      returnPolicyNoteEn: row.return_policy_note_en,
      returnPolicyNoteNe: row.return_policy_note_ne,
      isActive: row.is_active,
      sortOrder: row.sort_order,
      attributes: isPlainObject(row.attributes) ? row.attributes : {},
      inStock: row.in_stock,
      minVariantPrice: row.min_variant_price,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * A stored image value is normally an attached fileKey; the public
   * URL is derived through the storage port. A value that is not a
   * `product_image` key — a legacy external URL — passes through as
   * the URL with no fileKey (the store/category pattern).
   */
  private imageFields(stored: string | null): { fileKey: string | null; url: string | null } {
    if (stored === null) return { fileKey: null, url: null };
    if (stored.startsWith('product_image/')) {
      return { fileKey: stored, url: this.storage.publicUrl(stored, 'product_image') };
    }
    return { fileKey: null, url: stored };
  }
}

/** Whether this caller may see the management view of this store. */
function hasStoreAccess(caller: AuthenticatedUser | undefined, store: ProductStoreRow): boolean {
  return (
    caller !== undefined &&
    (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role !== null)
  );
}

/**
 * The schema's `chk_claim_window`, checked on the merged state so a
 * PATCH flipping only `isRefundable` cannot strand a zero window:
 * a claimable product needs a positive window. The CHECK remains
 * the backstop behind a racing write.
 */
function assertClaimWindow(
  isReturnable: boolean,
  isRefundable: boolean,
  returnWindowHours: number,
): void {
  if ((isReturnable || isRefundable) && returnWindowHours <= 0) {
    throw Errors.validation([{ field: 'returnWindowHours', rule: 'claim_window_required' }]);
  }
}

/**
 * The schema refuses duplicates within one body; a PATCH touching
 * only one side must also not collide with the stored other side
 * (extras repeating the current main image, or a new main image
 * already among the extras).
 */
function assertNoMergedDuplicateImage(
  current: ProductRow,
  body: UpdateProductBody,
  imageValue: string | null | undefined,
): void {
  const main = imageValue !== undefined ? imageValue : current.image_url;
  const extras = body.extraImageFileKeys ?? storedExtraImages(current);
  if (main !== null && extras.includes(main)) {
    throw Errors.validation([
      {
        field: body.extraImageFileKeys !== undefined ? 'extraImageFileKeys' : 'imageFileKey',
        rule: 'duplicate_image',
      },
    ]);
  }
}

/** The stored extra-image values, defensively: a JSONB array of strings, anything else dropped. */
function storedExtraImages(row: ProductRow): string[] {
  if (!Array.isArray(row.extra_images)) return [];
  return row.extra_images.filter((entry): entry is string => typeof entry === 'string');
}

function isPlainObject(value: unknown): value is Record<string, string | number | boolean | null> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Which fields a patch actually changed, by wire name. */
function changedFields(before: ProductRow, after: ProductRow): string[] {
  const pairs: Array<[string, unknown, unknown]> = [
    ['categoryId', before.category_id, after.category_id],
    ['nameEn', before.name_en, after.name_en],
    ['nameNe', before.name_ne, after.name_ne],
    ['descriptionEn', before.description_en, after.description_en],
    ['descriptionNe', before.description_ne, after.description_ne],
    ['searchKeywords', before.search_keywords, after.search_keywords],
    ['imageFileKey', before.image_url, after.image_url],
    [
      'extraImageFileKeys',
      JSON.stringify(storedExtraImages(before)),
      JSON.stringify(storedExtraImages(after)),
    ],
    ['isOrganic', before.is_organic, after.is_organic],
    ['origin', before.origin, after.origin],
    ['isPerishable', before.is_perishable, after.is_perishable],
    ['shelfLifeDays', before.shelf_life_days, after.shelf_life_days],
    ['storageNoteEn', before.storage_note_en, after.storage_note_en],
    ['storageNoteNe', before.storage_note_ne, after.storage_note_ne],
    ['isReturnable', before.is_returnable, after.is_returnable],
    ['isRefundable', before.is_refundable, after.is_refundable],
    ['returnWindowHours', before.return_window_hours, after.return_window_hours],
    ['returnPolicyNoteEn', before.return_policy_note_en, after.return_policy_note_en],
    ['returnPolicyNoteNe', before.return_policy_note_ne, after.return_policy_note_ne],
    ['isActive', before.is_active, after.is_active],
    ['sortOrder', before.sort_order, after.sort_order],
    ['attributes', stableStringify(before.attributes), stableStringify(after.attributes)],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([name]) => name);
}

/**
 * The audit slice of a row for the changed fields. Identity/policy
 * values are safe to copy; free text (descriptions, notes, keywords,
 * attributes) is reported by field name only, and image storage
 * keys only as presence/count.
 */
function auditSlice(row: ProductRow, changed: string[]): Record<string, unknown> {
  const slice: Record<string, unknown> = {};
  for (const field of changed) {
    switch (field) {
      case 'categoryId':
        slice.categoryId = row.category_id;
        break;
      case 'nameEn':
        slice.nameEn = row.name_en;
        break;
      case 'nameNe':
        slice.nameNe = row.name_ne;
        break;
      case 'imageFileKey':
        slice.hasImage = row.image_url !== null;
        break;
      case 'extraImageFileKeys':
        slice.extraImageCount = storedExtraImages(row).length;
        break;
      case 'isOrganic':
        slice.isOrganic = row.is_organic;
        break;
      case 'origin':
        slice.origin = row.origin;
        break;
      case 'isPerishable':
        slice.isPerishable = row.is_perishable;
        break;
      case 'shelfLifeDays':
        slice.shelfLifeDays = row.shelf_life_days;
        break;
      case 'isReturnable':
        slice.isReturnable = row.is_returnable;
        break;
      case 'isRefundable':
        slice.isRefundable = row.is_refundable;
        break;
      case 'returnWindowHours':
        slice.returnWindowHours = row.return_window_hours;
        break;
      case 'isActive':
        slice.isActive = row.is_active;
        break;
      case 'sortOrder':
        slice.sortOrder = row.sort_order;
        break;
      default:
        break; // Free-text fields: the field name in `fields` is the record.
    }
  }
  return slice;
}

/** JSON with sorted keys, so attribute key order alone is not a "change". */
function stableStringify(value: unknown): string {
  if (!isPlainObject(value)) return JSON.stringify(value) ?? 'null';
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = value[key];
  return JSON.stringify(sorted);
}
