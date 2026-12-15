import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { DbService, type Row } from '../../db/db.service.js';
import type {
  CreateFlashDealBody,
  FlashDeal,
  HomeFeed,
  HomeFeedQuery,
  SearchSuggestions,
} from '../../openapi/schemas/redesign.schema.js';
import { flashDiscountPct } from '../riders/redesign.rules.js';
import { flashDealLateral } from './flash-deal.js';

/**
 * Home feed (0029): targeted banners, live flash deals, home-ordered
 * categories, just-for-you products and nearby stores in one call,
 * plus synonym-expanded search suggestions and admin flash-deal
 * creation. Public read — anonymous shoppers see the home screen;
 * targeting is by district/audience query, never by identity.
 */
@Injectable()
export class HomeFeedService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async feed(query: HomeFeedQuery): Promise<HomeFeed> {
    const lat = query.latitude ?? 27.7172;
    const lng = query.longitude ?? 85.324;
    const audience = query.audience ?? 'all';
    const [banners, flashDeals, categories, justForYou, nearbyStores] = await Promise.all([
      this.db.query<{
        id: string;
        title_en: string;
        title_ne: string;
        image_url: string;
        link_type: string;
        link_target: string | null;
        placement: HomeFeed['banners'][number]['placement'];
      }>(
        `SELECT id, title_en, title_ne, image_url, link_type, link_target, placement
           FROM banners
          WHERE is_active
            AND (starts_at IS NULL OR starts_at <= now())
            AND (ends_at IS NULL OR ends_at > now())
            AND (target_audience = 'all' OR target_audience = $1)
            AND (target_district IS NULL OR $2::text IS NULL
                 OR lower(target_district) = lower($2))
          ORDER BY placement, sort_order, created_at
          LIMIT 10`,
        [audience, query.district ?? null],
      ),
      this.db.query<
        FeedProductRow & {
          deal_id: string;
          title_en: string;
          title_ne: string;
          original_price: string;
          deal_price: string;
          ends_at: Date;
          stock_remaining: number | null;
        }
      >(
        `SELECT fd.id AS deal_id, fd.title_en, fd.title_ne,
                v.price::numeric(12,2)::text AS original_price,
                fd.deal_price::numeric(12,2)::text AS deal_price,
                fd.ends_at,
                CASE WHEN fd.stock_limit IS NULL THEN NULL
                     ELSE (fd.stock_limit - fd.sold_count)::float8 END AS stock_remaining,
                ${FEED_PRODUCT_COLUMNS}
           FROM flash_deals fd
           JOIN products p ON p.id = fd.product_id
           JOIN product_variants v ON v.id = fd.variant_id
           JOIN stores s ON s.id = fd.store_id
          WHERE fd.is_active AND fd.starts_at <= now() AND fd.ends_at > now()
            AND fd.deal_price < v.price
            AND s.status = 'approved' AND s.deleted_at IS NULL
            AND (fd.stock_limit IS NULL OR fd.sold_count < fd.stock_limit)
          ORDER BY fd.sort_order, fd.ends_at
          LIMIT 20`,
        [lat, lng],
      ),
      this.db.query<{
        id: string;
        name_en: string;
        name_ne: string;
        slug: string;
        image_url: string | null;
        home_sort_order: number;
      }>(
        `SELECT id, name_en, name_ne, slug, image_url, home_sort_order
           FROM categories
          WHERE is_active AND parent_id IS NULL
          ORDER BY is_featured_home DESC, home_sort_order, sort_order, name_en
          LIMIT 24`,
      ),
      this.db.query<FeedProductRow>(
        `SELECT ${FEED_PRODUCT_COLUMNS}
           FROM products p
           JOIN stores s ON s.id = p.store_id
           JOIN LATERAL (
             SELECT pv.* FROM product_variants pv
              WHERE pv.product_id = p.id AND pv.is_active
              ORDER BY pv.price LIMIT 1) v ON true
           ${flashDealLateral('v.id', 'p.store_id', 'v.price')}
          WHERE s.status = 'approved' AND s.deleted_at IS NULL AND p.is_active
          ORDER BY ST_Distance(s.location,
                     ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography),
                   p.created_at DESC
          LIMIT 24`,
        [lat, lng],
      ),
      this.db.query<{
        id: string;
        name_en: string;
        name_ne: string;
        slug: string;
        address_text: string;
        address_text_ne: string | null;
        district: string | null;
        municipality: string | null;
        is_open: boolean;
        rating_avg: string;
        rating_count: number;
        distance_m: number;
        logo_url: string | null;
        banner_url: string | null;
      }>(
        `SELECT id, name_en, name_ne, slug, address_text, address_text_ne,
                district, municipality, is_open, rating_avg::text AS rating_avg,
                rating_count,
                round(ST_Distance(location,
                  ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_m,
                logo_url, banner_url
           FROM stores
          WHERE status = 'approved' AND deleted_at IS NULL
          ORDER BY distance_m
          LIMIT 12`,
        [lat, lng],
      ),
    ]);
    return {
      banners: banners.map((b) => ({
        id: b.id,
        titleEn: b.title_en,
        titleNe: b.title_ne,
        imageUrl: b.image_url,
        linkType: b.link_type,
        linkTarget: b.link_target,
        placement: b.placement,
      })),
      flashDeals: flashDeals.map((row) => ({
        ...toFeedProduct(row),
        price: row.deal_price,
        dealId: row.deal_id,
        titleEn: row.title_en,
        titleNe: row.title_ne,
        originalPrice: row.original_price,
        dealPrice: row.deal_price,
        discountPct: flashDiscountPct(row.original_price, row.deal_price),
        endsAt: row.ends_at.toISOString(),
        stockRemaining: row.stock_remaining,
      })),
      categories: categories.map((c) => ({
        id: c.id,
        nameEn: c.name_en,
        nameNe: c.name_ne,
        slug: c.slug,
        imageUrl: c.image_url,
        homeSortOrder: c.home_sort_order,
      })),
      justForYou: justForYou.map(toFeedProduct),
      nearbyStores: nearbyStores.map((s) => ({
        id: s.id,
        nameEn: s.name_en,
        nameNe: s.name_ne,
        slug: s.slug,
        addressText: s.address_text,
        addressTextNe: s.address_text_ne,
        district: s.district,
        municipality: s.municipality,
        isOpen: s.is_open,
        ratingAvg: s.rating_avg,
        ratingCount: s.rating_count,
        distanceM: s.distance_m,
        logoUrl: s.logo_url,
        bannerUrl: s.banner_url,
      })),
    };
  }

  async searchSuggestions(q: string): Promise<SearchSuggestions> {
    const term = q.trim().toLowerCase();
    const synonyms = await this.db.query<{ synonym: string }>(
      `SELECT synonym FROM search_synonyms WHERE lower(term) = $1
       UNION SELECT term AS synonym FROM search_synonyms WHERE lower(synonym) = $1`,
      [term],
    );
    const expanded = [...new Set([term, ...synonyms.map((s) => s.synonym.toLowerCase())])];
    const suggestions = await this.db.query<{
      name_en: string;
      name_ne: string;
      product_id: string;
    }>(
      `SELECT DISTINCT ON (lower(p.name_en)) p.name_en, p.name_ne, p.id AS product_id
         FROM products p
         JOIN stores s ON s.id = p.store_id AND s.status = 'approved'
        WHERE p.is_active AND EXISTS (
          SELECT 1 FROM unnest($1::text[]) AS t
           WHERE p.name_en ILIKE '%' || t || '%'
              OR p.name_ne ILIKE '%' || t || '%'
              OR p.search_keywords ILIKE '%' || t || '%')
        ORDER BY lower(p.name_en), p.created_at
        LIMIT 10`,
      [expanded],
    );
    return {
      query: q,
      expandedTerms: expanded,
      suggestions: suggestions.map((s) => ({
        nameEn: s.name_en,
        nameNe: s.name_ne,
        productId: s.product_id,
      })),
    };
  }

  async createFlashDeal(
    caller: AuthenticatedUser,
    body: CreateFlashDealBody,
    context: { ip?: string | null } = {},
  ): Promise<FlashDeal> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (new Date(body.endsAt) <= new Date(body.startsAt)) {
      throw Errors.validation([{ field: 'endsAt', rule: 'must_be_after_starts_at' }]);
    }
    return this.db.withTx(caller.id, async (client) => {
      const { rows: variants } = await client.query<{
        product_id: string;
        price: string;
      }>(
        `SELECT v.product_id, v.price::numeric(12,2)::text AS price
           FROM product_variants v JOIN products p ON p.id = v.product_id
          WHERE v.id = $1 AND p.store_id = $2`,
        [body.variantId, body.storeId],
      );
      const variant = variants[0];
      if (variant === undefined) throw Errors.notFound('variant');
      if (Number(body.dealPrice) >= Number(variant.price)) {
        throw new AppError('VALIDATION_ERROR', {
          fields: [{ field: 'dealPrice', rule: 'must_be_below_original_price' }],
        });
      }
      const { rows: overlaps } = await client.query<{ id: string }>(
        `SELECT id FROM flash_deals
          WHERE variant_id = $1 AND is_active
            AND starts_at < $3::timestamptz AND ends_at > $2::timestamptz
          LIMIT 1`,
        [body.variantId, body.startsAt, body.endsAt],
      );
      if (overlaps.length > 0) {
        throw Errors.validation([{ field: 'variantId', rule: 'flash_deal_overlap' }]);
      }
      const { rows } = await client.query<FlashDealRow>(
        `INSERT INTO flash_deals
           (store_id, product_id, variant_id, title_en, title_ne, original_price,
            deal_price, stock_limit, starts_at, ends_at, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $9, $10, $11, $12)
         RETURNING ${FLASH_DEAL_COLUMNS}`,
        [
          body.storeId,
          variant.product_id,
          body.variantId,
          body.titleEn,
          body.titleNe,
          variant.price,
          body.dealPrice,
          body.stockLimit ?? null,
          body.startsAt,
          body.endsAt,
          body.sortOrder ?? 0,
          caller.id,
        ],
      );
      const deal = rows[0];
      if (deal === undefined) throw Errors.internal();
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.flashDealUpdate,
        entityType: 'flash_deal',
        entityId: deal.id,
        data: { storeId: body.storeId, variantId: body.variantId, dealPrice: body.dealPrice },
        ip: context.ip ?? null,
      });
      return toFlashDeal(deal);
    });
  }

  async listFlashDeals(caller: AuthenticatedUser): Promise<{ items: FlashDeal[] }> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const rows = await this.db.query<FlashDealRow>(
      `SELECT ${FLASH_DEAL_COLUMNS} FROM flash_deals
        ORDER BY starts_at DESC LIMIT 100`,
    );
    return { items: rows.map(toFlashDeal) };
  }
}

const FEED_PRODUCT_COLUMNS = `
  p.id AS product_id, v.id AS variant_id, s.id AS store_id,
  s.name_en AS store_name_en, s.name_ne AS store_name_ne,
  p.name_en, p.name_ne, p.image_url,
  v.name_en AS variant_name_en, v.name_ne AS variant_name_ne,
  COALESCE(fd.deal_price::text, v.price::numeric(12,2)::text) AS price,
  v.price::numeric(12,2)::text AS regular_price,
  round(ST_Distance(s.location,
    ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_m`;

interface FeedProductRow extends Row {
  product_id: string;
  variant_id: string;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  name_en: string;
  name_ne: string;
  image_url: string | null;
  variant_name_en: string;
  variant_name_ne: string;
  price: string;
  regular_price: string;
  distance_m: number;
}

function toFeedProduct(row: FeedProductRow): HomeFeed['justForYou'][number] {
  return {
    productId: row.product_id,
    variantId: row.variant_id,
    storeId: row.store_id,
    storeNameEn: row.store_name_en,
    storeNameNe: row.store_name_ne,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    imageUrl: row.image_url,
    variantNameEn: row.variant_name_en,
    variantNameNe: row.variant_name_ne,
    price: row.price,
    regularPrice: row.regular_price,
    distanceM: row.distance_m,
  };
}

interface FlashDealRow extends Row {
  id: string;
  store_id: string;
  product_id: string;
  variant_id: string;
  title_en: string;
  title_ne: string;
  original_price: string;
  deal_price: string;
  stock_limit: number | null;
  sold_count: number;
  starts_at: Date;
  ends_at: Date;
  sort_order: number;
  is_active: boolean;
  created_at: Date;
}

const FLASH_DEAL_COLUMNS = `
  id, store_id, product_id, variant_id, title_en, title_ne,
  original_price::numeric(12,2)::text AS original_price,
  deal_price::numeric(12,2)::text AS deal_price,
  stock_limit::float8 AS stock_limit, sold_count::float8 AS sold_count,
  starts_at, ends_at, sort_order, is_active, created_at`;

function toFlashDeal(row: FlashDealRow): FlashDeal {
  return {
    id: row.id,
    storeId: row.store_id,
    productId: row.product_id,
    variantId: row.variant_id,
    titleEn: row.title_en,
    titleNe: row.title_ne,
    originalPrice: row.original_price,
    dealPrice: row.deal_price,
    stockLimit: row.stock_limit,
    soldCount: row.sold_count,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
  };
}
