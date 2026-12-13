import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { GeoJsonPolygon, HoursDay } from './store-config.rules.js';

/**
 * The `store_hours` / `delivery_fee_tiers` / `delivery_zones`
 * statements and the `delivery_quote()` read (T3.04).
 *
 * Mutations take the caller's `TxClient`; the service locks the store
 * row first (via `StoresRepository.lockById`), so config checks that
 * read the existing set — tier-threshold overlap, per-store caps —
 * decide against a stable set and two console tabs cannot interleave
 * a check and a write.
 *
 * Lists are keyset pages (see `common/pagination`): the caller asks
 * for `limit + 1` rows and the predicate is a row comparison on the
 * sort key. Tiers sort by `(up_to_distance_m, id)` — the order the
 * quote reads them in; zones by `(created_at, id)`, with the cursor
 * timestamp formatted in SQL at microsecond precision so it
 * round-trips exactly (a JS `Date` would truncate to milliseconds).
 */

export interface StoreHoursRow extends Row {
  day_of_week: number;
  /** `HH:MM:SS` as PostgreSQL renders TIME; the service trims to HH:MM. */
  open_time: string;
  close_time: string;
}

export interface DeliveryTierRow extends Row {
  id: string;
  store_id: string;
  up_to_distance_m: number;
  fee: string;
}

export interface DeliveryZoneRow extends Row {
  id: string;
  store_id: string;
  name: string;
  /** GeoJSON text from `ST_AsGeoJSON`, parsed by the service. */
  area_geojson: string;
  fee: string;
  min_order_amount: string;
  is_active: boolean;
  /** Microsecond-precision ISO text; doubles as the keyset cursor key. */
  created_at_text: string;
  updated_at: Date;
}

export interface DeliveryQuoteRow extends Row {
  store_id: string;
  open_now: boolean;
  free_delivery_above: string | null;
  serviceable: boolean;
  distance_m: string | null;
  fee: string | null;
  min_order: string | null;
  reason: string | null;
  zone_covers: boolean;
}

const TIER_COLUMNS = 'id, store_id, up_to_distance_m, fee';

/**
 * Zone columns. `ST_AsGeoJSON(area::geometry, 6)` renders the stored
 * geography back as a GeoJSON polygon at ~0.1 m precision — enough
 * for a delivery boundary, half the payload of full precision.
 */
const ZONE_COLUMNS = `id, store_id, name,
  ST_AsGeoJSON(area::geometry, 6) AS area_geojson,
  fee, min_order_amount, is_active,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_text,
  updated_at`;

/**
 * A GeoJSON polygon as a geography expression. Longitude/latitude
 * order is GeoJSON's own, so no axis swap happens here — the classic
 * trap is in point construction, which stays `ST_MakePoint(lng, lat)`.
 */
const POLYGON_EXPR = (param: number) =>
  `ST_SetSRID(ST_GeomFromGeoJSON($${param}), 4326)::geography`;

@Injectable()
export class StoreConfigRepository {
  constructor(private readonly db: DbService) {}

  // ---- hours ---------------------------------------------------------------

  async listHours(storeId: string): Promise<StoreHoursRow[]> {
    return this.db.query<StoreHoursRow>(
      `SELECT day_of_week, open_time::text AS open_time, close_time::text AS close_time
         FROM store_hours
        WHERE store_id = $1
        ORDER BY day_of_week ASC, open_time ASC`,
      [storeId],
    );
  }

  /** Open state plus the stored timezone, for the hours response. */
  async hoursContext(
    client: TxClient | null,
    storeId: string,
  ): Promise<{ timezone: string; open_now: boolean } | null> {
    const sql = `SELECT timezone, store_is_open_now(id) AS open_now
                   FROM stores WHERE id = $1 AND deleted_at IS NULL`;
    if (client !== null) {
      const { rows } = await client.query<{ timezone: string; open_now: boolean }>(sql, [storeId]);
      return rows[0] ?? null;
    }
    return this.db.queryOne<{ timezone: string; open_now: boolean }>(sql, [storeId]);
  }

  /**
   * Replaces the whole week: delete then insert, inside the caller's
   * transaction under the store row lock. A reader never sees a
   * half-written week, and the delete is what makes "closed that day"
   * and "interval removed" the same operation.
   */
  async replaceHours(client: TxClient, storeId: string, days: readonly HoursDay[]): Promise<void> {
    await client.query('DELETE FROM store_hours WHERE store_id = $1', [storeId]);
    const rows = days.flatMap((day) =>
      day.intervals.map((interval) => [day.dayOfWeek, interval.openTime, interval.closeTime]),
    );
    if (rows.length === 0) return;
    const values = rows
      .map((_, i) => `($1, $${i * 3 + 2}, $${i * 3 + 3}::time, $${i * 3 + 4}::time)`)
      .join(', ');
    await client.query(
      `INSERT INTO store_hours (store_id, day_of_week, open_time, close_time) VALUES ${values}`,
      [storeId, ...rows.flat()],
    );
  }

  async listHoursInTx(client: TxClient, storeId: string): Promise<StoreHoursRow[]> {
    const { rows } = await client.query<StoreHoursRow>(
      `SELECT day_of_week, open_time::text AS open_time, close_time::text AS close_time
         FROM store_hours
        WHERE store_id = $1
        ORDER BY day_of_week ASC, open_time ASC`,
      [storeId],
    );
    return rows;
  }

  // ---- delivery tiers --------------------------------------------------------

  /** One keyset page of tiers, `fetchLimit` = page limit + 1. */
  async listTiers(
    storeId: string,
    cursor: { k: number; id: string } | null,
    fetchLimit: number,
  ): Promise<DeliveryTierRow[]> {
    return this.db.query<DeliveryTierRow>(
      `SELECT ${TIER_COLUMNS}
         FROM delivery_fee_tiers
        WHERE store_id = $1
          AND ($2::int IS NULL OR (up_to_distance_m, id) > ($2::int, $3::uuid))
        ORDER BY up_to_distance_m ASC, id ASC
        LIMIT $4`,
      [storeId, cursor?.k ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  async findTier(storeId: string, tierId: string): Promise<DeliveryTierRow | null> {
    return this.db.queryOne<DeliveryTierRow>(
      `SELECT ${TIER_COLUMNS} FROM delivery_fee_tiers WHERE store_id = $1 AND id = $2`,
      [storeId, tierId],
    );
  }

  /** All tiers of the store under the caller's lock: overlap/cap checks. */
  async listTiersInTx(client: TxClient, storeId: string): Promise<DeliveryTierRow[]> {
    const { rows } = await client.query<DeliveryTierRow>(
      `SELECT ${TIER_COLUMNS} FROM delivery_fee_tiers
        WHERE store_id = $1 ORDER BY up_to_distance_m ASC, id ASC`,
      [storeId],
    );
    return rows;
  }

  async insertTier(
    client: TxClient,
    storeId: string,
    upToDistanceM: number,
    fee: string,
  ): Promise<DeliveryTierRow> {
    const { rows } = await client.query<DeliveryTierRow>(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, $2, $3::numeric)
       RETURNING ${TIER_COLUMNS}`,
      [storeId, upToDistanceM, fee],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into delivery_fee_tiers returned no row');
    return row;
  }

  async updateTier(
    client: TxClient,
    storeId: string,
    tierId: string,
    fields: { upToDistanceM?: number; fee?: string },
  ): Promise<DeliveryTierRow | null> {
    const { rows } = await client.query<DeliveryTierRow>(
      `UPDATE delivery_fee_tiers
          SET up_to_distance_m = COALESCE($3::int, up_to_distance_m),
              fee = COALESCE($4::numeric, fee)
        WHERE store_id = $1 AND id = $2
        RETURNING ${TIER_COLUMNS}`,
      [storeId, tierId, fields.upToDistanceM ?? null, fields.fee ?? null],
    );
    return rows[0] ?? null;
  }

  async deleteTier(client: TxClient, storeId: string, tierId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      'DELETE FROM delivery_fee_tiers WHERE store_id = $1 AND id = $2 RETURNING id',
      [storeId, tierId],
    );
    return rows.length === 1;
  }

  // ---- delivery zones --------------------------------------------------------

  /** One keyset page of zones, `fetchLimit` = page limit + 1. */
  async listZones(
    storeId: string,
    cursor: { createdAt: string; id: string } | null,
    fetchLimit: number,
  ): Promise<DeliveryZoneRow[]> {
    return this.db.query<DeliveryZoneRow>(
      `SELECT ${ZONE_COLUMNS}
         FROM delivery_zones
        WHERE store_id = $1
          AND ($2::timestamptz IS NULL OR (created_at, id) > ($2::timestamptz, $3::uuid))
        ORDER BY created_at ASC, id ASC
        LIMIT $4`,
      [storeId, cursor?.createdAt ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  async findZone(storeId: string, zoneId: string): Promise<DeliveryZoneRow | null> {
    return this.db.queryOne<DeliveryZoneRow>(
      `SELECT ${ZONE_COLUMNS} FROM delivery_zones WHERE store_id = $1 AND id = $2`,
      [storeId, zoneId],
    );
  }

  async findZoneInTx(
    client: TxClient,
    storeId: string,
    zoneId: string,
  ): Promise<DeliveryZoneRow | null> {
    const { rows } = await client.query<DeliveryZoneRow>(
      `SELECT ${ZONE_COLUMNS} FROM delivery_zones WHERE store_id = $1 AND id = $2`,
      [storeId, zoneId],
    );
    return rows[0] ?? null;
  }

  async countZonesInTx(client: TxClient, storeId: string): Promise<number> {
    const { rows } = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM delivery_zones WHERE store_id = $1',
      [storeId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /**
   * PostGIS verdict on a candidate polygon: validity (self-
   * intersection, hole placement) and geodesic area in m². Run inside
   * the write transaction so the checked polygon is the stored one.
   */
  async polygonVerdict(
    client: TxClient,
    polygon: GeoJsonPolygon,
  ): Promise<{ valid: boolean; areaM2: number }> {
    const { rows } = await client.query<{ valid: boolean; area_m2: string }>(
      `SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)) AS valid,
              ST_Area(${POLYGON_EXPR(1)})::text AS area_m2`,
      [JSON.stringify(polygon)],
    );
    const row = rows[0];
    if (!row) throw new Error('polygon verdict query returned no row');
    return { valid: row.valid, areaM2: Number(row.area_m2) };
  }

  async insertZone(
    client: TxClient,
    storeId: string,
    fields: {
      name: string;
      area: GeoJsonPolygon;
      fee: string;
      minOrderAmount: string;
      isActive: boolean;
    },
  ): Promise<DeliveryZoneRow> {
    const { rows } = await client.query<DeliveryZoneRow>(
      `INSERT INTO delivery_zones (store_id, name, area, fee, min_order_amount, is_active)
       VALUES ($1, $2, ${POLYGON_EXPR(3)}, $4::numeric, $5::numeric, $6)
       RETURNING ${ZONE_COLUMNS}`,
      [
        storeId,
        fields.name,
        JSON.stringify(fields.area),
        fields.fee,
        fields.minOrderAmount,
        fields.isActive,
      ],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into delivery_zones returned no row');
    return row;
  }

  async updateZone(
    client: TxClient,
    storeId: string,
    zoneId: string,
    fields: {
      name?: string;
      area?: GeoJsonPolygon;
      fee?: string;
      minOrderAmount?: string;
      isActive?: boolean;
    },
  ): Promise<DeliveryZoneRow | null> {
    const { rows } = await client.query<DeliveryZoneRow>(
      `UPDATE delivery_zones
          SET name = COALESCE($3, name),
              area = CASE WHEN $4::text IS NULL THEN area ELSE ${POLYGON_EXPR(4)} END,
              fee = COALESCE($5::numeric, fee),
              min_order_amount = COALESCE($6::numeric, min_order_amount),
              is_active = COALESCE($7::boolean, is_active)
        WHERE store_id = $1 AND id = $2
        RETURNING ${ZONE_COLUMNS}`,
      [
        storeId,
        zoneId,
        fields.name ?? null,
        fields.area === undefined ? null : JSON.stringify(fields.area),
        fields.fee ?? null,
        fields.minOrderAmount ?? null,
        fields.isActive ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  async deleteZone(client: TxClient, storeId: string, zoneId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      'DELETE FROM delivery_zones WHERE store_id = $1 AND id = $2 RETURNING id',
      [storeId, zoneId],
    );
    return rows.length === 1;
  }

  // ---- delivery quote ----------------------------------------------------------

  /**
   * The quote for one point, in one statement: `delivery_quote()` for
   * serviceability/fee/minimum/reason, `store_is_open_now()` for open
   * state, and whether an active zone covers the point (which, with a
   * serviceable quote, is exactly "the zone priced it" — the function
   * checks zones before tiers in the same snapshot).
   *
   * Only an approved, live store answers; pending/suspended/closed/
   * deleted/missing all return null and the service answers one 404,
   * so the public route is not an oracle for unapproved stores.
   */
  async deliveryQuote(
    storeId: string,
    latitude: number,
    longitude: number,
  ): Promise<DeliveryQuoteRow | null> {
    return this.db.queryOne<DeliveryQuoteRow>(
      `WITH point AS (
         SELECT ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography AS pt
       )
       SELECT s.id AS store_id,
              store_is_open_now(s.id) AS open_now,
              s.free_delivery_above,
              q.serviceable, q.distance_m::text AS distance_m,
              q.fee::text AS fee, q.min_order::text AS min_order, q.reason,
              EXISTS (
                SELECT 1 FROM delivery_zones dz, point
                 WHERE dz.store_id = s.id AND dz.is_active
                   AND ST_Covers(dz.area, point.pt)
              ) AS zone_covers
         FROM stores s, point
         CROSS JOIN LATERAL delivery_quote(s.id, point.pt) q
        WHERE s.id = $1 AND s.deleted_at IS NULL AND s.status = 'approved'`,
      [storeId, latitude, longitude],
    );
  }
}
