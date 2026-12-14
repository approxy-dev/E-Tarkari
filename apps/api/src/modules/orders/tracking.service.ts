import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import type { OrderTracking } from '../../openapi/schemas/orders.schema.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { isOrderIdShape } from './orders.rules.js';
import { TrackingRepository, type OrderTrackingRow } from './tracking.repository.js';
import {
  estimateEta,
  isLocationStale,
  isRiderVisibleStatus,
  riderFirstName,
} from './tracking.rules.js';

/**
 * Customer live tracking (T6.07), `GET /me/orders/:id/tracking`.
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase6-notes.md` §7:
 *
 *   - **The rider exists on the wire only while the delivery is
 *     active** (`rider_assigned` / `picked_up`): first name,
 *     vehicle type, rating, live pin. No phone, no full name, no
 *     plate, in any status. Delivered and cancelled answer
 *     `rider: null` like pending does — the customer's need to
 *     see the rider ends with the delivery. The repository gates
 *     the columns on the same statuses in SQL; the gate is
 *     repeated here so the shape holds even against a row that
 *     should not exist.
 *   - **A stale pin still renders, flagged; the ETA does not
 *     trust it.** Last-seen is useful, a number derived from it
 *     is not.
 *   - **ETA is a five-minute range or null** (`tracking.rules`),
 *     from remaining prep, straight-line PostGIS distances and
 *     an assumed speed. No server-now field rides along: the
 *     body is the polling representation whose hash is the ETag
 *     (ADR 0022), and a ticking field would defeat every 304.
 *   - **Replacement and cancelled orders are ordinary reads**:
 *     a replacement tracks like any order (`isReplacement` labels
 *     it), a cancelled/rejected order answers its timeline and
 *     reason with `rider`/`eta` null. Tracking never 409s on
 *     status — the client polls it precisely to learn the status.
 *
 * Ownership is the detail read's: another customer's order, a
 * missing id and a malformed id are the one 404, judged before
 * any ETag comparison in the controller. Nothing here logs: the
 * row carries pins, and pins stay out of logs by construction.
 */
@Injectable()
export class TrackingService {
  constructor(private readonly repo: TrackingRepository) {}

  /** `GET /me/orders/:id/tracking`: the caller's order, live. */
  async tracking(caller: AuthenticatedUser, orderId: string): Promise<OrderTracking> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const row = await this.repo.findOwnedOrderTracking(caller.id, orderId);
    if (row === null) throw Errors.notFound('order');
    return toWire(row, Date.now());
  }
}

function toWire(row: OrderTrackingRow, nowMs: number): OrderTracking {
  const riderVisible = isRiderVisibleStatus(row.status) && row.rider_full_name !== null;
  const locationUpdatedAtMs =
    row.rider_location_updated_at === null ? null : Date.parse(row.rider_location_updated_at);
  const hasPin = riderVisible && row.rider_latitude !== null && row.rider_longitude !== null;
  const stale = isLocationStale(locationUpdatedAtMs, nowMs);

  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status as OrderTracking['status'],
    isReplacement: row.is_replacement,
    scheduledFor: row.scheduled_for,
    cancellationReason: row.cancellation_reason,
    timeline: {
      placedAt: row.placed_at,
      acceptedAt: row.accepted_at,
      preparingAt: row.preparing_at,
      readyAt: row.ready_at,
      riderAssignedAt: row.rider_assigned_at,
      pickedUpAt: row.picked_up_at,
      deliveredAt: row.delivered_at,
      cancelledAt: row.cancelled_at,
    },
    store: {
      id: row.store_id,
      nameEn: row.store_name_en,
      nameNe: row.store_name_ne,
      phone: row.store_phone,
      latitude: row.store_latitude,
      longitude: row.store_longitude,
      avgPrepMinutes: row.avg_prep_minutes,
    },
    delivery: {
      addressText: row.delivery_address_text,
      latitude: row.delivery_latitude,
      longitude: row.delivery_longitude,
    },
    rider: riderVisible
      ? {
          firstName: riderFirstName(row.rider_full_name!),
          vehicleType: row.rider_vehicle_type as NonNullable<OrderTracking['rider']>['vehicleType'],
          ratingAvg: row.rider_rating_avg!,
          ratingCount: row.rider_rating_count!,
          location: hasPin
            ? {
                latitude: row.rider_latitude!,
                longitude: row.rider_longitude!,
                locationUpdatedAt: row.rider_location_updated_at,
                stale,
              }
            : null,
        }
      : null,
    eta: estimateEta({
      status: row.status,
      avgPrepMinutes: row.avg_prep_minutes,
      preparingSinceMs: row.preparing_at === null ? null : Date.parse(row.preparing_at),
      scheduledForMs: row.scheduled_for === null ? null : Date.parse(row.scheduled_for),
      storeToCustomerM: row.store_to_customer_m,
      riderToStoreM: row.rider_to_store_m,
      riderToCustomerM: row.rider_to_customer_m,
      vehicleType: riderVisible ? row.rider_vehicle_type : null,
      riderPinUnusable: !hasPin || stale,
      nowMs,
    }),
  };
}
