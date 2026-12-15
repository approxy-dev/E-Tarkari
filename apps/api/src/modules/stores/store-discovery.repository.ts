import { Injectable } from '@nestjs/common';
import { DbService, type Row } from '../../db/db.service.js';
import { likePattern } from '../products/products.repository.js';
import { DISCOVERY_FLOOR_M, type GeoCursor, type RatingCursor } from './store-discovery.rules.js';

/**
 * The public discovery statements (T4.01). Approved, live stores
 * only — pending/suspended/closed/deleted are absent from the list
 * and the same 404 as missing on the slug detail, so discovery is
 * never an oracle for unapproved stores (the T3.04 quote rule).
 * `commission_rate` and `owner_id` are not selected at all: what
 * the query never reads cannot leak through a mapping mistake.
 *
 * The point list is one statement: an indexable `ST_DWithin`
 * prefilter, then `LATERAL delivery_quote()` + `store_is_open_now()`
 * per surviving store — no N+1 quote calls from the service. The
 * prefilter radius is a scalar subquery (the greatest delivery
 * radius any approved store declares, floored at the discovery
 * window) because a per-store radius cannot use the GiST index:
 * `ST_DWithin(location, point, max_delivery_distance_m)` plans as a
 * seq scan, while a scalar radius expands to the indexable
 * `location && _st_expand(point, radius)` (verified with EXPLAIN
 * against `idx_stores_location`). The exact per-store window —
 * distance within the greater of the store's radius and
 * {@link DISCOVERY_FLOOR_M} — is then a filter on the quote's own
 * distance, so the prefilter can only over-include, never exclude
 * a store the window would list.
 */

export interface DiscoveryListRow extends Row {
  id: string;
  slug: string;
  name_en: string;
  name_ne: string;
  logo_url: string | null;
  banner_url: string | null;
  rating_avg: string;
  rating_count: number;
  is_open: boolean;
  open_now: boolean;
  min_order_amount: string;
  free_delivery_above: string | null;
  address_text: string;
  district: string | null;
  municipality: string | null;
  ward_no: number | null;
}

export interface DiscoveryGeoRow extends DiscoveryListRow {
  priced: boolean;
  /** Rounded metres — the displayed value and the sort key. */
  distance_m: number;
  fee: string | null;
  quote_min_order: string | null;
  reason: string | null;
  zone_covers: boolean;
  bucket: number;
}

export interface DiscoveryDetailRow extends Row {
  id: string;
  slug: string;
  name_en: string;
  name_ne: string;
  description_en: string | null;
  description_ne: string | null;
  logo_url: string | null;
  banner_url: string | null;
  phone: string;
  email: string | null;
  address_text: string;
  address_text_ne: string | null;
  district: string | null;
  municipality: string | null;
  ward_no: number | null;
  latitude: number;
  longitude: number;
  rating_avg: string;
  rating_count: number;
  is_open: boolean;
  open_now: boolean;
  timezone: string;
  avg_prep_minutes: number;
  min_order_amount: string;
  free_delivery_above: string | null;
  max_delivery_distance_m: number;
  hours: Array<{ dayOfWeek: number; openTime: string; closeTime: string }>;
  tiers: Array<{ upToDistanceM: number; fee: string }>;
  zones: Array<{ id: string; name: string; fee: string; minOrderAmount: string }>;
}

const LIST_COLUMNS = `s.id, s.slug, s.name_en, s.name_ne, s.logo_url, s.banner_url,
  s.rating_avg::text AS rating_avg, s.rating_count, s.is_open,
  s.min_order_amount::text AS min_order_amount,
  s.free_delivery_above::text AS free_delivery_above,
  s.address_text, s.district, s.municipality, s.ward_no`;

/**
 * The category filter's subtree: the category and its active
 * descendants, cycle-guarded like the categories repository. An
 * inactive (or unknown) root yields an empty subtree, so the
 * filter matches nothing rather than leaking a hidden branch.
 * `$categoryParam` is the bind position of the category id.
 */
function subtreeCte(categoryParam: string): string {
  return `subtree AS (
       SELECT c.id, ARRAY[c.id] AS path
         FROM categories c
        WHERE c.id = ${categoryParam}::uuid AND c.is_active
       UNION ALL
       SELECT c.id, subtree.path || c.id
         FROM categories c
         JOIN subtree ON c.parent_id = subtree.id
        WHERE c.is_active AND NOT c.id = ANY(subtree.path)
     )`;
}

function categoryFilter(categoryParam: string): string {
  return `(${categoryParam}::uuid IS NULL OR EXISTS (
            SELECT 1 FROM products p
             WHERE p.store_id = s.id AND p.is_active AND p.deleted_at IS NULL
               AND p.category_id IN (SELECT id FROM subtree)
          ))`;
}

function queryFilter(patternParam: string): string {
  // Substring over both names and the slug, wildcards escaped. There
  // is no trigram index on store names (0001 put them on products);
  // the approved-store set is the scan, and a migration can add the
  // index when the store count earns it — semantics do not change.
  return `(${patternParam}::text IS NULL
            OR s.name_en ILIKE ${patternParam} ESCAPE '\\'
            OR s.name_ne ILIKE ${patternParam} ESCAPE '\\'
            OR s.slug ILIKE ${patternParam} ESCAPE '\\')`;
}

@Injectable()
export class StoreDiscoveryRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One page of the point ordering: bucket (serviceable+open,
   * serviceable+closed, unserviceable — `DiscoveryBucket` in the
   * rules), then rounded distance, then id. The bucket is computed
   * in the inner select so the cursor predicate compares the same
   * tuple the ORDER BY sorts.
   */
  async listNear(options: {
    latitude: number;
    longitude: number;
    query?: string;
    categoryId?: string;
    cursor: GeoCursor | null;
    fetchLimit: number;
  }): Promise<DiscoveryGeoRow[]> {
    return this.db.query<DiscoveryGeoRow>(
      `WITH RECURSIVE
       point AS (
         SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS pt
       ),
       ${subtreeCte('$5')},
       scored AS (
         SELECT ${LIST_COLUMNS}, o.open_now,
                q.serviceable AS priced,
                round(q.distance_m)::int AS distance_m,
                q.fee::text AS fee,
                q.min_order::text AS quote_min_order,
                q.reason,
                EXISTS (
                  SELECT 1 FROM delivery_zones dz, point
                   WHERE dz.store_id = s.id AND dz.is_active
                     AND ST_Covers(dz.area, point.pt)
                ) AS zone_covers,
                CASE
                  WHEN q.serviceable AND o.open_now THEN 0
                  WHEN q.serviceable THEN 1
                  ELSE 2
                END AS bucket
           FROM stores s, point
           CROSS JOIN LATERAL delivery_quote(s.id, point.pt) q
           CROSS JOIN LATERAL (SELECT store_is_open_now(s.id) AS open_now) o
          WHERE s.status = 'approved' AND s.deleted_at IS NULL
            AND ST_DWithin(s.location, point.pt, (
                  SELECT GREATEST(COALESCE(MAX(max_delivery_distance_m), 0), $3)
                    FROM stores
                   WHERE status = 'approved' AND deleted_at IS NULL
                ))
            AND q.distance_m <= GREATEST(s.max_delivery_distance_m, $3)
            AND ${queryFilter('$4')}
            AND ${categoryFilter('$5')}
       )
       SELECT * FROM scored
        WHERE ($6::int IS NULL OR (bucket, distance_m, id) > ($6::int, $7::int, $8::uuid))
        ORDER BY bucket ASC, distance_m ASC, id ASC
        LIMIT $9`,
      [
        options.latitude,
        options.longitude,
        DISCOVERY_FLOOR_M,
        options.query === undefined ? null : likePattern(options.query),
        options.categoryId ?? null,
        options.cursor?.b ?? null,
        options.cursor?.d ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /**
   * One page of the point-less ordering: rating average desc, rating
   * count desc (a 5.0 from one review should not outrank a 4.9 from
   * hundreds on the average alone — count is the tiebreak, not a
   * Bayesian prior; ranking policy can revisit), then name, then id.
   * The cursor predicate spells the mixed directions out.
   */
  async listByRating(options: {
    query?: string;
    categoryId?: string;
    cursor: RatingCursor | null;
    fetchLimit: number;
  }): Promise<DiscoveryListRow[]> {
    return this.db.query<DiscoveryListRow>(
      `WITH RECURSIVE ${subtreeCte('$2')}
       SELECT ${LIST_COLUMNS}, o.open_now
         FROM stores s
         CROSS JOIN LATERAL (SELECT store_is_open_now(s.id) AS open_now) o
        WHERE s.status = 'approved' AND s.deleted_at IS NULL
          AND ${queryFilter('$1')}
          AND ${categoryFilter('$2')}
          AND ($3::numeric IS NULL
               OR s.rating_avg < $3::numeric
               OR (s.rating_avg = $3::numeric AND s.rating_count < $4::int)
               OR (s.rating_avg = $3::numeric AND s.rating_count = $4::int
                   AND (s.name_en, s.id) > ($5::text, $6::uuid)))
        ORDER BY s.rating_avg DESC, s.rating_count DESC, s.name_en ASC, s.id ASC
        LIMIT $7`,
      [
        options.query === undefined ? null : likePattern(options.query),
        options.categoryId ?? null,
        options.cursor?.r ?? null,
        options.cursor?.c ?? null,
        options.cursor?.n ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /**
   * The slug profile in one statement: the store, its open verdict,
   * and hours/tiers/active-zones as ordered JSON aggregates — one
   * snapshot, no per-section fan-out. Zones are summary-only (no
   * polygon); tiers are the full fee table, which is small by the
   * T3.04 cap.
   */
  async findBySlug(slug: string): Promise<DiscoveryDetailRow | null> {
    return this.findDetail('s.slug = $1', slug);
  }

  /**
   * The same approved-only profile addressed by id (T8.04): banner
   * targets and other UUID references resolve to the slug profile
   * without widening what is public — pending/suspended/closed/
   * deleted ids are the same 404 as missing, exactly as by slug.
   */
  async findById(id: string): Promise<DiscoveryDetailRow | null> {
    return this.findDetail('s.id = $1::uuid', id);
  }

  private async findDetail(
    predicate: 's.slug = $1' | 's.id = $1::uuid',
    value: string,
  ): Promise<DiscoveryDetailRow | null> {
    return this.db.queryOne<DiscoveryDetailRow>(
      `SELECT s.id, s.slug, s.name_en, s.name_ne,
              s.description_en, s.description_ne, s.logo_url, s.banner_url,
              s.phone, s.email, s.address_text, s.address_text_ne,
              s.district, s.municipality, s.ward_no,
              ST_Y(s.location::geometry) AS latitude,
              ST_X(s.location::geometry) AS longitude,
              s.rating_avg::text AS rating_avg, s.rating_count,
              s.is_open, store_is_open_now(s.id) AS open_now, s.timezone,
              s.avg_prep_minutes,
              s.min_order_amount::text AS min_order_amount,
              s.free_delivery_above::text AS free_delivery_above,
              s.max_delivery_distance_m,
              COALESCE((
                SELECT jsonb_agg(
                         jsonb_build_object(
                           'dayOfWeek', h.day_of_week,
                           'openTime', to_char(h.open_time, 'HH24:MI'),
                           'closeTime', to_char(h.close_time, 'HH24:MI'))
                         ORDER BY h.day_of_week, h.open_time)
                  FROM store_hours h WHERE h.store_id = s.id
              ), '[]'::jsonb) AS hours,
              COALESCE((
                SELECT jsonb_agg(
                         jsonb_build_object(
                           'upToDistanceM', t.up_to_distance_m,
                           'fee', t.fee::text)
                         ORDER BY t.up_to_distance_m, t.id)
                  FROM delivery_fee_tiers t WHERE t.store_id = s.id
              ), '[]'::jsonb) AS tiers,
              COALESCE((
                SELECT jsonb_agg(
                         jsonb_build_object(
                           'id', z.id,
                           'name', z.name,
                           'fee', z.fee::text,
                           'minOrderAmount', z.min_order_amount::text)
                         ORDER BY z.fee, z.id)
                  FROM delivery_zones z
                 WHERE z.store_id = s.id AND z.is_active
              ), '[]'::jsonb) AS zones
         FROM stores s
        WHERE ${predicate} AND s.status = 'approved' AND s.deleted_at IS NULL`,
      [value],
    );
  }
}
