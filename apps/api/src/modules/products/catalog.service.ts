import { Inject, Injectable } from '@nestjs/common';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  type CursorPage,
  type CursorPayload,
} from '../../common/pagination/pagination.js';
import type {
  CatalogProduct,
  CatalogQuery,
  PublicProductDetail,
} from '../../openapi/schemas/catalog.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { imageFields } from '../stores/stores.service.js';
import { CatalogRepository, type CatalogDetailRow, type CatalogRow } from './catalog.repository.js';
import { decodeSearchCursor, decodeShelfCursor, isUuidShape } from './catalog.rules.js';

/**
 * Catalog discovery + search (T4.02): one approved store's active
 * products with variants, live availability and applicable offers,
 * and the public product detail.
 *
 * Anonymous by design — no optional-auth widening, unlike the
 * T3.06 shelf: an owner previewing a pending store's catalog has
 * the shelf routes, and a response that never varies by caller is
 * briefly cacheable (the controller sets the header). A
 * non-approved, deleted or missing store is one 404; so are
 * inactive, deleted and unapproved-store products on the detail.
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly repo: CatalogRepository,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  async listCatalog(storeId: string, query: CatalogQuery): Promise<CursorPage<CatalogProduct>> {
    if (!isUuidShape(storeId)) throw Errors.notFound('store');
    // Decode before the store lookup: a malformed cursor is a 422
    // about the request, answered the same for every store.
    const searching = query.query !== undefined;
    const cursor =
      query.cursor === undefined
        ? null
        : searching
          ? decodeSearchCursor(query.cursor)
          : decodeShelfCursor(query.cursor);
    if (!(await this.repo.approvedStoreExists(storeId))) throw Errors.notFound('store');
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listCatalog(storeId, {
      categoryId: query.categoryId,
      query: query.query,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(
      rows,
      limit,
      (row) => this.toProduct(row),
      (row): CursorPayload =>
        searching
          ? { r: row.score, o: row.sort_order, n: row.name_en, id: row.id }
          : { o: row.sort_order, n: row.name_en, id: row.id },
    );
  }

  async getPublicProduct(productId: string): Promise<PublicProductDetail> {
    if (!isUuidShape(productId)) throw Errors.notFound('product');
    const row = await this.repo.findPublicProduct(productId);
    if (row === null) throw Errors.notFound('product');
    return this.toDetail(row);
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toProduct(row: CatalogRow): CatalogProduct {
    return {
      id: row.id,
      storeId: row.store_id,
      categoryId: row.category_id,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      descriptionEn: row.description_en,
      descriptionNe: row.description_ne,
      imageUrl: imageFields(row.image_url, 'product_image', this.storage).url,
      extraImageUrls: storedExtraImages(row).map(
        (stored) => imageFields(stored, 'product_image', this.storage).url as string,
      ),
      baseUnit: row.base_unit,
      isOrganic: row.is_organic,
      origin: row.origin,
      inStock: row.in_stock,
      minVariantPrice: row.min_variant_price,
      variants: row.variants,
      offers: row.offers,
    };
  }

  private toDetail(row: CatalogDetailRow): PublicProductDetail {
    return {
      ...this.toProduct(row),
      isPerishable: row.is_perishable,
      shelfLifeDays: row.shelf_life_days,
      storageNoteEn: row.storage_note_en,
      storageNoteNe: row.storage_note_ne,
      isReturnable: row.is_returnable,
      isRefundable: row.is_refundable,
      returnWindowHours: row.return_window_hours,
      returnPolicyNoteEn: row.return_policy_note_en,
      returnPolicyNoteNe: row.return_policy_note_ne,
      attributes: isPlainObject(row.attributes) ? row.attributes : {},
      store: {
        id: row.store_id,
        slug: row.store_slug,
        nameEn: row.store_name_en,
        nameNe: row.store_name_ne,
        logoUrl: imageFields(row.store_logo_url, 'store_logo', this.storage).url,
        openNow: row.store_open_now,
        isOpen: row.store_is_open,
        ratingAvg: row.store_rating_avg,
        ratingCount: row.store_rating_count,
        minOrderAmount: row.store_min_order_amount,
        freeDeliveryAbove: row.store_free_delivery_above,
      },
    };
  }
}

/** The stored extra-image values, defensively: a JSONB array of strings, anything else dropped. */
function storedExtraImages(row: CatalogRow): string[] {
  if (!Array.isArray(row.extra_images)) return [];
  return row.extra_images.filter((entry): entry is string => typeof entry === 'string');
}

function isPlainObject(value: unknown): value is Record<string, string | number | boolean | null> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
