import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { OrderTrackingRow, TrackingRepository } from './tracking.repository.js';
import { TrackingService } from './tracking.service.js';

/**
 * T6.07 tracking rendering against a fake repository: the
 * rider-visibility window repeated at the service layer, stale
 * pin flagged with a null ETA, terminal/replacement shapes, and
 * the ownership 404s. The SQL gate and the real walk are the
 * e2e suite's.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const STORE_ID = '44444444-4444-4444-8444-444444444444';

function row(overrides: Partial<OrderTrackingRow> = {}): OrderTrackingRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    status: 'pending',
    is_replacement: false,
    scheduled_for: null,
    cancellation_reason: null,
    placed_at: '2026-12-14T05:30:00.000Z',
    accepted_at: null,
    preparing_at: null,
    ready_at: null,
    rider_assigned_at: null,
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    store_id: STORE_ID,
    store_name_en: 'Tracking Store',
    store_name_ne: 'ट्र्याकिङ पसल',
    store_phone: '+9779800000000',
    store_latitude: 26.4525,
    store_longitude: 87.2718,
    avg_prep_minutes: 20,
    delivery_address_text: 'Main Road, Biratnagar',
    delivery_latitude: 26.4705,
    delivery_longitude: 87.2718,
    store_to_customer_m: 2000,
    rider_full_name: null,
    rider_vehicle_type: null,
    rider_rating_avg: null,
    rider_rating_count: null,
    rider_latitude: null,
    rider_longitude: null,
    rider_location_updated_at: null,
    rider_to_store_m: null,
    rider_to_customer_m: null,
    ...overrides,
  };
}

function assignedRow(overrides: Partial<OrderTrackingRow> = {}): OrderTrackingRow {
  return row({
    status: 'rider_assigned',
    accepted_at: '2026-12-14T05:32:00.000Z',
    preparing_at: '2026-12-14T05:33:00.000Z',
    ready_at: '2026-12-14T05:50:00.000Z',
    rider_assigned_at: '2026-12-14T05:51:00.000Z',
    rider_full_name: 'Sita Sharma',
    rider_vehicle_type: 'motorcycle',
    rider_rating_avg: '4.50',
    rider_rating_count: 12,
    rider_latitude: 26.4615,
    rider_longitude: 87.2718,
    rider_location_updated_at: new Date().toISOString(),
    rider_to_store_m: 1000,
    rider_to_customer_m: 1000,
    ...overrides,
  });
}

function serviceWith(found: OrderTrackingRow | null): TrackingService {
  const repo = {
    findOwnedOrderTracking: vi.fn(async () => found),
  } as unknown as TrackingRepository;
  return new TrackingService(repo);
}

describe('TrackingService', () => {
  it('pending: no rider, timeline and pins present, ETA from prep + travel', async () => {
    const tracking = await serviceWith(row()).tracking(CUSTOMER, ORDER_ID);
    expect(tracking).toMatchObject({
      id: ORDER_ID,
      status: 'pending',
      isReplacement: false,
      rider: null,
      eta: { minMinutes: 25, maxMinutes: 40 },
      store: { id: STORE_ID, avgPrepMinutes: 20, latitude: 26.4525 },
      delivery: { latitude: 26.4705, longitude: 87.2718 },
      timeline: { placedAt: '2026-12-14T05:30:00.000Z', acceptedAt: null },
    });
  });

  it('rider_assigned: first name, vehicle, rating and fresh pin; no surname anywhere', async () => {
    const tracking = await serviceWith(assignedRow()).tracking(CUSTOMER, ORDER_ID);
    expect(tracking.rider).toMatchObject({
      firstName: 'Sita',
      vehicleType: 'motorcycle',
      ratingAvg: '4.50',
      ratingCount: 12,
      location: { latitude: 26.4615, longitude: 87.2718, stale: false },
    });
    expect(tracking.rider?.location?.locationUpdatedAt).not.toBeNull();
    expect(tracking.eta).toEqual({ minMinutes: 10, maxMinutes: 25 });
    expect(JSON.stringify(tracking)).not.toContain('Sharma');
  });

  it('picked_up with a stale pin: last-seen renders flagged, ETA is null', async () => {
    const tracking = await serviceWith(
      assignedRow({
        status: 'picked_up',
        picked_up_at: '2026-12-14T05:55:00.000Z',
        rider_location_updated_at: new Date(Date.now() - 10 * 60_000).toISOString(),
        rider_to_customer_m: 500,
      }),
    ).tracking(CUSTOMER, ORDER_ID);
    expect(tracking.rider?.location?.stale).toBe(true);
    expect(tracking.eta).toBeNull();
  });

  it('assigned without a pin: rider card with null location and null ETA', async () => {
    const tracking = await serviceWith(
      assignedRow({
        rider_latitude: null,
        rider_longitude: null,
        rider_location_updated_at: null,
        rider_to_store_m: null,
        rider_to_customer_m: null,
      }),
    ).tracking(CUSTOMER, ORDER_ID);
    expect(tracking.rider).toMatchObject({ firstName: 'Sita', location: null });
    expect(tracking.eta).toBeNull();
  });

  it('delivered and cancelled: rider and ETA leave the shape', async () => {
    // Even a row that (impossibly) still carries rider columns
    // renders no rider outside the window.
    const delivered = await serviceWith(
      assignedRow({ status: 'delivered', delivered_at: '2026-12-14T06:10:00.000Z' }),
    ).tracking(CUSTOMER, ORDER_ID);
    expect(delivered.rider).toBeNull();
    expect(delivered.eta).toBeNull();
    expect(delivered.timeline.deliveredAt).toBe('2026-12-14T06:10:00.000Z');

    const cancelled = await serviceWith(
      row({
        status: 'cancelled',
        cancellation_reason: 'Ordered by mistake',
        cancelled_at: '2026-12-14T05:35:00.000Z',
      }),
    ).tracking(CUSTOMER, ORDER_ID);
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Ordered by mistake',
      rider: null,
      eta: null,
    });
  });

  it('a replacement order tracks like any order, labelled', async () => {
    const tracking = await serviceWith(row({ is_replacement: true })).tracking(CUSTOMER, ORDER_ID);
    expect(tracking.isReplacement).toBe(true);
    expect(tracking.eta).toEqual({ minMinutes: 25, maxMinutes: 40 });
  });

  it('foreign/missing and malformed ids are the one 404; wrong role is 403', async () => {
    await expect(serviceWith(null).tracking(CUSTOMER, ORDER_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<AppError>);
    await expect(serviceWith(row()).tracking(CUSTOMER, 'not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      serviceWith(row()).tracking({ ...CUSTOMER, role: 'rider' }, ORDER_ID),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
