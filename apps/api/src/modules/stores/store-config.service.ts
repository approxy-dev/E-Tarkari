import { Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  CreateDeliveryTierBody,
  CreateDeliveryZoneBody,
  CursorListQuery,
  DeliveryQuoteQuery,
  DeliveryQuoteResponse,
  DeliveryTierResponse,
  DeliveryZoneResponse,
  ReplaceStoreHoursBody,
  StoreHoursResponse,
  UpdateDeliveryTierBody,
  UpdateDeliveryZoneBody,
} from '../../openapi/schemas/store-config.schema.js';
import { OwnershipService, ownershipFailure } from '../ownership/ownership.service.js';
import {
  MAX_ZONE_AREA_M2,
  MIN_ZONE_AREA_M2,
  validatePolygon,
  validateWeek,
  type GeoJsonPolygon,
  type HoursDay,
} from './store-config.rules.js';
import {
  StoreConfigRepository,
  type DeliveryTierRow,
  type DeliveryZoneRow,
  type StoreHoursRow,
} from './store-config.repository.js';
import { StoresRepository, type StoreRow } from './stores.repository.js';

/**
 * Store operations config (T3.04): weekly hours, delivery fee tiers,
 * delivery zones, and the public delivery quote that proves them.
 *
 * Audience (consistent with T3.03, recorded in phase3-notes §4):
 * reads are admin/owner/any staff of the store; writes are
 * admin/owner/**manager** — configuring fees and hours is operations
 * management, so a plain staff member reads but gets 403 on write
 * (they legitimately know the store exists), while a cross-owner
 * probe gets the ownership 404 on every verb. The quote is public
 * for approved stores only: Phase 4 discovery quotes before login,
 * and a pending store's fees are not public yet (404, same as
 * missing).
 *
 * Audit: no DB trigger exists on `store_hours`,
 * `delivery_fee_tiers` or `delivery_zones`, so every config write is
 * API-audited (`store.hours_update`, `store.tier_*`, `store.zone_*`,
 * entity `store`) inside the caller's transaction. Payloads carry
 * thresholds/fees/counts, never the zone polygon.
 *
 * Every mutation locks the store row and re-verifies the caller's
 * relationship under that lock, as in T3.03; set-level checks (tier
 * overlap, caps) read the existing set inside the same transaction.
 */

/** Sanity caps: a fee table / zone map, not a dataset. */
const MAX_TIERS_PER_STORE = 20;
const MAX_ZONES_PER_STORE = 50;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TIER_CURSOR_SHAPE = { k: 'number', id: 'string' } as const;
const ZONE_CURSOR_SHAPE = { createdAt: 'string', id: 'string' } as const;

@Injectable()
export class StoreConfigService {
  constructor(
    private readonly db: DbService,
    private readonly repo: StoreConfigRepository,
    private readonly stores: StoresRepository,
    private readonly ownership: OwnershipService,
    private readonly audit: AuditService,
  ) {}

  // ---- hours ---------------------------------------------------------------

  async getHours(caller: AuthenticatedUser, storeId: string): Promise<StoreHoursResponse> {
    await this.assertReadable(caller, storeId);
    const context = await this.repo.hoursContext(null, storeId);
    if (context === null) ownershipFailure();
    const rows = await this.repo.listHours(storeId);
    return toHoursResponse(storeId, context, rows);
  }

  async replaceHours(
    caller: AuthenticatedUser,
    storeId: string,
    body: ReplaceStoreHoursBody,
  ): Promise<StoreHoursResponse> {
    await this.assertReadable(caller, storeId);
    const { days, errors } = validateWeek(body.days);
    if (errors.length > 0) throw Errors.validation(errors);

    return this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const before = summarizeWeek(await this.repo.listHoursInTx(client, storeId));
      await this.repo.replaceHours(client, storeId, days);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeHoursUpdate,
        entityType: 'store',
        entityId: storeId,
        oldData: before,
        data: summarizeDays(days),
      });
      const context = await this.repo.hoursContext(client, storeId);
      if (context === null) ownershipFailure();
      return toHoursResponse(storeId, context, await this.repo.listHoursInTx(client, storeId));
    });
  }

  // ---- delivery tiers --------------------------------------------------------

  async listTiers(
    caller: AuthenticatedUser,
    storeId: string,
    query: CursorListQuery,
  ): Promise<CursorPage<DeliveryTierResponse>> {
    await this.assertReadable(caller, storeId);
    await this.assertStoreExists(caller, storeId);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ k: number; id: string }>(query.cursor, TIER_CURSOR_SHAPE);
    const rows = await this.repo.listTiers(storeId, cursor, limit + 1);
    return cursorPage(rows, limit, toTier, (row) => ({ k: row.up_to_distance_m, id: row.id }));
  }

  async getTier(
    caller: AuthenticatedUser,
    storeId: string,
    tierId: string,
  ): Promise<DeliveryTierResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(tierId)) throw Errors.notFound('delivery_tier');
    const row = await this.repo.findTier(storeId, tierId);
    if (row === null) throw Errors.notFound('delivery_tier');
    return toTier(row);
  }

  async createTier(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateDeliveryTierBody,
  ): Promise<DeliveryTierResponse> {
    await this.assertReadable(caller, storeId);
    return this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const existing = await this.repo.listTiersInTx(client, storeId);
      if (existing.length >= MAX_TIERS_PER_STORE) {
        throw Errors.validation([{ field: 'deliveryTiers', rule: 'tier_limit_reached' }]);
      }
      assertNoTierOverlap(existing, body.upToDistanceM, null);
      const row = await this.repo.insertTier(client, storeId, body.upToDistanceM, body.fee);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeTierCreate,
        entityType: 'store',
        entityId: storeId,
        data: { tierId: row.id, upToDistanceM: row.up_to_distance_m, fee: row.fee },
      });
      return toTier(row);
    });
  }

  async updateTier(
    caller: AuthenticatedUser,
    storeId: string,
    tierId: string,
    body: UpdateDeliveryTierBody,
  ): Promise<DeliveryTierResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(tierId)) throw Errors.notFound('delivery_tier');
    return this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const existing = await this.repo.listTiersInTx(client, storeId);
      const before = existing.find((tier) => tier.id === tierId);
      if (before === undefined) throw Errors.notFound('delivery_tier');
      if (body.upToDistanceM !== undefined) {
        assertNoTierOverlap(existing, body.upToDistanceM, tierId);
      }
      const row = await this.repo.updateTier(client, storeId, tierId, body);
      if (row === null) throw Errors.notFound('delivery_tier');
      if (row.up_to_distance_m !== before.up_to_distance_m || row.fee !== before.fee) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.storeTierUpdate,
          entityType: 'store',
          entityId: storeId,
          oldData: { tierId, upToDistanceM: before.up_to_distance_m, fee: before.fee },
          data: { tierId, upToDistanceM: row.up_to_distance_m, fee: row.fee },
        });
      }
      return toTier(row);
    });
  }

  async deleteTier(caller: AuthenticatedUser, storeId: string, tierId: string): Promise<void> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(tierId)) throw Errors.notFound('delivery_tier');
    await this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const existing = await this.repo.listTiersInTx(client, storeId);
      const before = existing.find((tier) => tier.id === tierId);
      if (before === undefined) throw Errors.notFound('delivery_tier');
      if (!(await this.repo.deleteTier(client, storeId, tierId))) {
        throw Errors.notFound('delivery_tier');
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeTierDelete,
        entityType: 'store',
        entityId: storeId,
        oldData: { tierId, upToDistanceM: before.up_to_distance_m, fee: before.fee },
        data: { tierId },
      });
    });
  }

  // ---- delivery zones --------------------------------------------------------

  async listZones(
    caller: AuthenticatedUser,
    storeId: string,
    query: CursorListQuery,
  ): Promise<CursorPage<DeliveryZoneResponse>> {
    await this.assertReadable(caller, storeId);
    await this.assertStoreExists(caller, storeId);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ createdAt: string; id: string }>(query.cursor, ZONE_CURSOR_SHAPE);
    const rows = await this.repo.listZones(storeId, cursor, limit + 1);
    return cursorPage(rows, limit, toZone, (row) => ({
      createdAt: row.created_at_text,
      id: row.id,
    }));
  }

  async getZone(
    caller: AuthenticatedUser,
    storeId: string,
    zoneId: string,
  ): Promise<DeliveryZoneResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(zoneId)) throw Errors.notFound('delivery_zone');
    const row = await this.repo.findZone(storeId, zoneId);
    if (row === null) throw Errors.notFound('delivery_zone');
    return toZone(row);
  }

  async createZone(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateDeliveryZoneBody,
  ): Promise<DeliveryZoneResponse> {
    await this.assertReadable(caller, storeId);
    const polygon = this.validatedPolygon(body.area);
    return this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      if ((await this.repo.countZonesInTx(client, storeId)) >= MAX_ZONES_PER_STORE) {
        throw Errors.validation([{ field: 'deliveryZones', rule: 'zone_limit_reached' }]);
      }
      await this.assertPolygonUsable(client, polygon);
      const row = await this.repo.insertZone(client, storeId, {
        name: body.name,
        area: polygon,
        fee: body.fee,
        minOrderAmount: body.minOrderAmount ?? '0',
        isActive: body.isActive ?? true,
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeZoneCreate,
        entityType: 'store',
        entityId: storeId,
        data: { ...zoneAuditData(row), vertexCount: countVertices(polygon) },
      });
      return toZone(row);
    });
  }

  async updateZone(
    caller: AuthenticatedUser,
    storeId: string,
    zoneId: string,
    body: UpdateDeliveryZoneBody,
  ): Promise<DeliveryZoneResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(zoneId)) throw Errors.notFound('delivery_zone');
    const polygon = body.area === undefined ? undefined : this.validatedPolygon(body.area);
    return this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const before = await this.repo.findZoneInTx(client, storeId, zoneId);
      if (before === null) throw Errors.notFound('delivery_zone');
      if (polygon !== undefined) await this.assertPolygonUsable(client, polygon);
      const row = await this.repo.updateZone(client, storeId, zoneId, {
        name: body.name,
        area: polygon,
        fee: body.fee,
        minOrderAmount: body.minOrderAmount,
        isActive: body.isActive,
      });
      if (row === null) throw Errors.notFound('delivery_zone');
      const changed =
        row.name !== before.name ||
        row.fee !== before.fee ||
        row.min_order_amount !== before.min_order_amount ||
        row.is_active !== before.is_active ||
        row.area_geojson !== before.area_geojson;
      if (changed) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.storeZoneUpdate,
          entityType: 'store',
          entityId: storeId,
          oldData: zoneAuditData(before),
          data: {
            ...zoneAuditData(row),
            ...(polygon === undefined ? {} : { vertexCount: countVertices(polygon) }),
          },
        });
      }
      return toZone(row);
    });
  }

  async deleteZone(caller: AuthenticatedUser, storeId: string, zoneId: string): Promise<void> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(zoneId)) throw Errors.notFound('delivery_zone');
    await this.db.withTx(caller.id, async (client) => {
      await this.lockWritable(caller, client, storeId);
      const before = await this.repo.findZoneInTx(client, storeId, zoneId);
      if (before === null) throw Errors.notFound('delivery_zone');
      if (!(await this.repo.deleteZone(client, storeId, zoneId))) {
        throw Errors.notFound('delivery_zone');
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeZoneDelete,
        entityType: 'store',
        entityId: storeId,
        oldData: zoneAuditData(before),
        data: { zoneId },
      });
    });
  }

  // ---- delivery quote (public) -------------------------------------------------

  /**
   * Wraps `delivery_quote()` + `store_is_open_now()`. The verdict is a
   * 200 body, not an error: "not serviceable, and why" is the answer
   * the shopper's client renders. Only a missing/non-approved store
   * is a 404. When the store is closed but a zone/tier priced the
   * point, the fee/minimum still travel (the client can show what
   * delivery will cost when it opens); `reason` reports the
   * geography/config problem first when there is one, with `openNow`
   * always stating the open half separately.
   */
  async deliveryQuote(storeId: string, query: DeliveryQuoteQuery): Promise<DeliveryQuoteResponse> {
    if (!UUID_SHAPE.test(storeId)) throw Errors.notFound('store');
    const row = await this.repo.deliveryQuote(storeId, query.latitude, query.longitude);
    if (row === null) throw Errors.notFound('store');

    const priced = row.fee !== null;
    const reason =
      row.reason === 'out_of_range' || row.reason === 'no_fee_tier'
        ? row.reason
        : row.open_now
          ? null
          : 'store_closed';
    return {
      storeId: row.store_id,
      serviceable: row.serviceable && row.open_now,
      reason,
      openNow: row.open_now,
      distanceM: row.distance_m === null ? null : Math.round(Number(row.distance_m)),
      fee: row.fee,
      feeSource: priced ? (row.zone_covers ? 'zone' : 'tier') : null,
      minOrderAmount: row.min_order,
      freeDeliveryAbove: row.free_delivery_above,
    };
  }

  // ---- helpers -------------------------------------------------------------------

  /** Read audience: admin, the owner, or staff of this store; else the ownership 404. */
  private async assertReadable(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    await this.ownership.assertStoreAccess(caller, storeId);
  }

  /**
   * Existence for list reads: `assertStoreAccess` lets an admin pass
   * for a missing store (existence is the lookup's job), and an empty
   * list would hide that. Non-admins were already proven related.
   */
  private async assertStoreExists(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role !== 'admin') return;
    if ((await this.stores.findById(storeId, caller.id)) === null) ownershipFailure();
  }

  /**
   * Locks the store row and re-verifies write access under the lock:
   * admin, owner, or manager. Plain staff get 403 (the store was
   * listed to them); anyone else the ownership 404.
   */
  private async lockWritable(
    caller: AuthenticatedUser,
    client: TxClient,
    storeId: string,
  ): Promise<StoreRow> {
    const store = await this.stores.lockById(client, storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return store;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }

  /** Pure polygon rules (closure, bounds, winding); PostGIS checks follow in-tx. */
  private validatedPolygon(area: CreateDeliveryZoneBody['area']): GeoJsonPolygon {
    const { polygon, errors } = validatePolygon(area);
    if (polygon === null) throw Errors.validation(errors);
    return polygon;
  }

  /** `ST_IsValid` + area sanity, inside the write transaction. */
  private async assertPolygonUsable(client: TxClient, polygon: GeoJsonPolygon): Promise<void> {
    const verdict = await this.repo.polygonVerdict(client, polygon);
    if (!verdict.valid) {
      throw Errors.validation([{ field: 'area', rule: 'polygon_invalid' }]);
    }
    if (verdict.areaM2 < MIN_ZONE_AREA_M2 || verdict.areaM2 > MAX_ZONE_AREA_M2) {
      throw Errors.validation([{ field: 'area', rule: 'polygon_area_out_of_range' }]);
    }
  }
}

/**
 * Tier overlap: thresholds are the tier boundaries, so two tiers at
 * the same `upToDistanceM` claim the same distances — the schema's
 * unique says so too, this gives it the field-level 422 before the
 * insert. Gaps are allowed (the quote answers `no_fee_tier` there)
 * and fees need not rise with distance (a far-tier promotion is the
 * owner's pricing choice; zones already price cheapest-first).
 */
function assertNoTierOverlap(
  existing: readonly DeliveryTierRow[],
  upToDistanceM: number,
  exceptTierId: string | null,
): void {
  if (
    existing.some((tier) => tier.up_to_distance_m === upToDistanceM && tier.id !== exceptTierId)
  ) {
    throw Errors.validation([{ field: 'upToDistanceM', rule: 'tier_overlap' }]);
  }
}

function toTier(row: DeliveryTierRow): DeliveryTierResponse {
  return { id: row.id, storeId: row.store_id, upToDistanceM: row.up_to_distance_m, fee: row.fee };
}

function toZone(row: DeliveryZoneRow): DeliveryZoneResponse {
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    area: JSON.parse(row.area_geojson) as GeoJsonPolygon,
    fee: row.fee,
    minOrderAmount: row.min_order_amount,
    isActive: row.is_active,
    createdAt: row.created_at_text,
    updatedAt: row.updated_at.toISOString(),
  };
}

function zoneAuditData(row: DeliveryZoneRow): Record<string, unknown> {
  return {
    zoneId: row.id,
    name: row.name,
    fee: row.fee,
    minOrderAmount: row.min_order_amount,
    isActive: row.is_active,
  };
}

function countVertices(polygon: GeoJsonPolygon): number {
  return polygon.coordinates.reduce((sum, ring) => sum + ring.length, 0);
}

/** Stored rows → the full seven-day grid (`HH:MM`, sorted). */
function toHoursResponse(
  storeId: string,
  context: { timezone: string; open_now: boolean },
  rows: readonly StoreHoursRow[],
): StoreHoursResponse {
  const days: HoursDay[] = Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    intervals: [],
  }));
  for (const row of rows) {
    days[row.day_of_week]?.intervals.push({
      openTime: row.open_time.slice(0, 5),
      closeTime: row.close_time.slice(0, 5),
    });
  }
  return {
    storeId,
    timezone: context.timezone,
    configured: rows.length > 0,
    openNow: context.open_now,
    days,
  };
}

/** Audit summary of a week: how much is open, which days are closed. */
function summarizeDays(days: readonly HoursDay[]): Record<string, unknown> {
  return {
    intervalCount: days.reduce((sum, day) => sum + day.intervals.length, 0),
    closedDays: days.filter((day) => day.intervals.length === 0).map((day) => day.dayOfWeek),
  };
}

function summarizeWeek(rows: readonly StoreHoursRow[]): Record<string, unknown> {
  const openDays = new Set(rows.map((row) => row.day_of_week));
  return {
    intervalCount: rows.length,
    closedDays: [0, 1, 2, 3, 4, 5, 6].filter((day) => !openDays.has(day)),
  };
}
