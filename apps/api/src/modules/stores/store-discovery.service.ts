import { Inject, Injectable } from '@nestjs/common';
import { Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import type {
  PublicStoreDetail,
  PublicStoreListItem,
  StoreDiscoveryQuery,
} from '../../openapi/schemas/store-discovery.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import {
  StoreDiscoveryRepository,
  type DiscoveryDetailRow,
  type DiscoveryGeoRow,
  type DiscoveryListRow,
} from './store-discovery.repository.js';
import {
  decodeGeoCursor,
  decodeRatingCursor,
  discoveryVerdict,
  isStoreIdShape,
  isStoreSlugShape,
} from './store-discovery.rules.js';
import { imageFields } from './stores.service.js';

/**
 * Public store discovery (T4.01): the shopfront list and slug
 * profile. Anonymous by design — no optional-auth widening, unlike
 * the product shelf: an owner previewing their pending store has
 * the console routes, and a response that never varies by caller
 * is briefly cacheable (the controller sets the header).
 *
 * The verdict wording is the T3.04 quote's, shared through
 * `discoveryVerdict`: `serviceable` means priced and open, config
 * reasons win over `store_closed`. Without a point the quote
 * fields are null (not evaluated), never a fabricated refusal.
 */
@Injectable()
export class StoreDiscoveryService {
  constructor(
    private readonly repo: StoreDiscoveryRepository,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  async list(query: StoreDiscoveryQuery): Promise<CursorPage<PublicStoreListItem>> {
    const limit = clampLimit(query.limit);
    if (query.latitude !== undefined && query.longitude !== undefined) {
      const cursor = query.cursor === undefined ? null : decodeGeoCursor(query.cursor);
      const rows = await this.repo.listNear({
        latitude: query.latitude,
        longitude: query.longitude,
        query: query.query,
        categoryId: query.categoryId,
        cursor,
        fetchLimit: limit + 1,
      });
      return cursorPage(
        rows,
        limit,
        (row) => this.toGeoItem(row),
        (row) => ({ b: row.bucket, d: row.distance_m, id: row.id }),
      );
    }
    const cursor = query.cursor === undefined ? null : decodeRatingCursor(query.cursor);
    const rows = await this.repo.listByRating({
      query: query.query,
      categoryId: query.categoryId,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(
      rows,
      limit,
      (row) => this.toRatingItem(row),
      (row) => ({ r: row.rating_avg, c: row.rating_count, n: row.name_en, id: row.id }),
    );
  }

  async getBySlug(slug: string): Promise<PublicStoreDetail> {
    // A segment that cannot be a slug this API minted is the same
    // 404 as a missing store; the lookup never runs for it.
    if (!isStoreSlugShape(slug)) throw Errors.notFound('store');
    const row = await this.repo.findBySlug(slug);
    if (row === null) throw Errors.notFound('store');
    return this.toDetail(row);
  }

  /**
   * The slug profile addressed by id (T8.04): banner `store`
   * targets are UUIDs, and the storefront route is slug-shaped, so
   * shoppers need one public id → profile read to land on the
   * canonical page. Same approved-only 404 as by slug; the console
   * read (`GET /stores/{id}`) stays the owner's view of every state.
   */
  async getById(id: string): Promise<PublicStoreDetail> {
    if (!isStoreIdShape(id)) throw Errors.notFound('store');
    const row = await this.repo.findById(id);
    if (row === null) throw Errors.notFound('store');
    return this.toDetail(row);
  }

  private toGeoItem(row: DiscoveryGeoRow): PublicStoreListItem {
    const verdict = discoveryVerdict(row.priced, row.reason, row.open_now);
    return {
      ...this.toCard(row),
      distanceM: row.distance_m,
      serviceable: verdict.serviceable,
      reason: verdict.reason,
      fee: row.fee,
      feeSource: row.fee === null ? null : row.zone_covers ? 'zone' : 'tier',
      minOrderAmount: row.quote_min_order ?? row.min_order_amount,
    };
  }

  private toRatingItem(row: DiscoveryListRow): PublicStoreListItem {
    return {
      ...this.toCard(row),
      distanceM: null,
      serviceable: null,
      reason: null,
      fee: null,
      feeSource: null,
      minOrderAmount: row.min_order_amount,
    };
  }

  private toCard(
    row: DiscoveryListRow,
  ): Omit<
    PublicStoreListItem,
    'distanceM' | 'serviceable' | 'reason' | 'fee' | 'feeSource' | 'minOrderAmount'
  > {
    return {
      id: row.id,
      slug: row.slug,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      logoUrl: imageFields(row.logo_url, 'store_logo', this.storage).url,
      bannerUrl: imageFields(row.banner_url, 'store_banner', this.storage).url,
      ratingAvg: row.rating_avg,
      ratingCount: row.rating_count,
      freeDeliveryAbove: row.free_delivery_above,
      openNow: row.open_now,
      isOpen: row.is_open,
      addressText: row.address_text,
      district: row.district,
      municipality: row.municipality,
      wardNo: row.ward_no,
    };
  }

  private toDetail(row: DiscoveryDetailRow): PublicStoreDetail {
    const days = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      intervals: [] as Array<{ openTime: string; closeTime: string }>,
    }));
    for (const interval of row.hours) {
      days[interval.dayOfWeek]?.intervals.push({
        openTime: interval.openTime,
        closeTime: interval.closeTime,
      });
    }
    return {
      id: row.id,
      slug: row.slug,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      descriptionEn: row.description_en,
      descriptionNe: row.description_ne,
      logoUrl: imageFields(row.logo_url, 'store_logo', this.storage).url,
      bannerUrl: imageFields(row.banner_url, 'store_banner', this.storage).url,
      phone: row.phone,
      email: row.email,
      addressText: row.address_text,
      addressTextNe: row.address_text_ne,
      district: row.district,
      municipality: row.municipality,
      wardNo: row.ward_no,
      latitude: row.latitude,
      longitude: row.longitude,
      ratingAvg: row.rating_avg,
      ratingCount: row.rating_count,
      openNow: row.open_now,
      isOpen: row.is_open,
      timezone: row.timezone,
      avgPrepMinutes: row.avg_prep_minutes,
      minOrderAmount: row.min_order_amount,
      freeDeliveryAbove: row.free_delivery_above,
      maxDeliveryDistanceM: row.max_delivery_distance_m,
      hours: { configured: row.hours.length > 0, days },
      deliveryTiers: row.tiers,
      deliveryZones: row.zones,
    };
  }
}
