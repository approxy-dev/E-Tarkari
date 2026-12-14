import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { RateLimiterService } from '../../cache/rate-limiter.service.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { AppConfig } from '../../config/config.module.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import { deliveryCodeHash } from '../orders/orders.rules.js';
import type {
  CurrentOrderRow,
  DeliveryOrderRow,
  DeliveryRepository,
} from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import type { DispatchRepository, DispatchRiderRow } from './dispatch.repository.js';
import type { DispatchService } from './dispatch.service.js';

/**
 * Delivery-execution decisions against fakes (T6.06): phone
 * masking, ownership 404s, verify-code judging/attempts/lockout,
 * the unverified-delivery refusal, drop + re-dispatch, and the
 * failed-delivery report/confirm policy. The e2e suite proves
 * the same against real PostgreSQL, including the DB effects
 * (earning, COD payment, rider-free) these fakes only read back.
 */

const RIDER_USER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'rider',
  sessionId: 'family-1',
};
const OWNER: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'store_owner',
  sessionId: 'family-2',
};
const STAFF: AuthenticatedUser = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'store_staff',
  sessionId: 'family-3',
};
const ADMIN: AuthenticatedUser = {
  id: '44444444-4444-4444-8444-444444444444',
  role: 'admin',
  sessionId: 'family-4',
};
const RIDER_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_RIDER_ID = '66666666-6666-4666-8666-666666666666';
const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const STORE_ID = '88888888-8888-4888-8888-888888888888';
const ASSIGNMENT_ID = '99999999-9999-4999-8999-999999999999';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
const NOW = new Date('2026-12-14T03:04:05.000Z');
const PHONE = '+9779812345678';

function riderRow(overrides: Partial<DispatchRiderRow> = {}): DispatchRiderRow {
  return {
    id: RIDER_ID,
    user_id: RIDER_USER.id,
    kyc_status: 'approved',
    status: 'busy',
    license_expiry: '2030-01-15',
    location_updated_at: NOW,
    has_location: true,
    ...overrides,
  };
}

function orderRow(overrides: Partial<DeliveryOrderRow> = {}): DeliveryOrderRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    rider_id: RIDER_ID,
    status: 'rider_assigned',
    payment_method: 'cod',
    payment_status: 'pending',
    total: '150.00',
    delivery_code_hash: deliveryCodeHash(HMAC_KEY, ORDER_ID, '1234'),
    delivery_verified_at: null,
    delivery_code_attempts: 0,
    picked_up_at: null,
    delivered_at: null,
    cancellation_reason: null,
    delivery_failure_reported_at: null,
    delivery_failure_reported_by: null,
    delivery_failure_reason: null,
    ...overrides,
  };
}

interface HarnessOptions {
  rider?: DispatchRiderRow | null;
  order?: DeliveryOrderRow | null;
  assignment?: { id: string; status: string; cancel_reason: string | null } | null;
  riderStatusAfter?: string;
  limiterAllowed?: boolean;
  store?: { id: string; owner_id: string; staff_role: 'manager' | 'staff' | null } | null;
  refundQueued?: string | null;
  reoffered?: number;
}

function harness(options: HarnessOptions = {}) {
  const auditEvents: Array<Record<string, unknown>> = [];
  let order = options.order === undefined ? orderRow() : options.order;
  const rider = options.rider === undefined ? riderRow() : options.rider;

  function currentRow(): CurrentOrderRow | null {
    if (order === null) return null;
    return {
      order_id: order.id,
      order_number: order.order_number,
      status: order.status,
      store_id: STORE_ID,
      store_name_en: 'Test Store',
      store_name_ne: 'परीक्षण पसल',
      store_address_text: 'Lakeside',
      store_latitude: 28.2096,
      store_longitude: 83.9856,
      store_phone: '+9779800000000',
      recipient_name: 'Sita Sharma',
      recipient_phone: PHONE,
      delivery_address_text: 'Home, Lakeside',
      delivery_latitude: 28.21,
      delivery_longitude: 83.986,
      delivery_instructions: null,
      delivery_distance_m: 800,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
      order_total: order.total,
      rider_fee_estimate: '45.00',
      ready_at: NOW,
      picked_up_at: order.picked_up_at,
      delivery_verified_at: order.delivery_verified_at,
      delivery_failure_reported_at: order.delivery_failure_reported_at,
      delivery_failure_reason: order.delivery_failure_reason,
    };
  }

  const repo = {
    lockOrder: vi.fn(async () => order),
    lockOwnAssignment: vi.fn(async () =>
      options.assignment === undefined
        ? { id: ASSIGNMENT_ID, status: 'accepted', cancel_reason: null }
        : options.assignment,
    ),
    lockAcceptedAssignment: vi.fn(async () => ({
      id: ASSIGNMENT_ID,
      status: 'accepted',
      cancel_reason: null,
    })),
    lockRider: vi.fn(async () => ({ id: RIDER_ID, status: 'busy' })),
    riderStatus: vi.fn(async () => options.riderStatusAfter ?? 'online'),
    currentOrder: vi.fn(async () =>
      order !== null &&
      order.rider_id === RIDER_ID &&
      (order.status === 'rider_assigned' || order.status === 'picked_up')
        ? currentRow()
        : null,
    ),
    currentOrderById: vi.fn(async () => currentRow()),
    orderItems: vi.fn(async () => [
      {
        product_name_en: 'Tomato',
        product_name_ne: 'गोलभेंडा',
        variant_name_en: 'Per kg',
        variant_name_ne: 'प्रति केजी',
        unit: 'kg' as const,
        quantity: '1.000',
        quantity_fulfilled: '1.000',
      },
    ]),
    transition: vi.fn(
      async (
        _client: TxClient,
        input: { toStatus: DeliveryOrderRow['status']; cancellationReason: string | null },
      ) => {
        if (order === null) return 0;
        order = {
          ...order,
          status: input.toStatus,
          cancellation_reason: input.cancellationReason ?? order.cancellation_reason,
          picked_up_at: input.toStatus === 'picked_up' ? NOW : order.picked_up_at,
          delivered_at: input.toStatus === 'delivered' ? NOW : order.delivered_at,
          rider_id: input.toStatus === 'ready_for_pickup' ? null : order.rider_id,
        };
        return 1;
      },
    ),
    stampVerified: vi.fn(async () => {
      if (order !== null) order = { ...order, delivery_verified_at: NOW };
      return NOW;
    }),
    incrementCodeAttempts: vi.fn(async () => {
      if (order === null) return 0;
      order = { ...order, delivery_code_attempts: order.delivery_code_attempts + 1 };
      return order.delivery_code_attempts;
    }),
    stampFailureReport: vi.fn(async (_c: TxClient, _o: string, by: string, reason: string) => {
      if (order !== null) {
        order = {
          ...order,
          delivery_failure_reported_at: NOW,
          delivery_failure_reported_by: by,
          delivery_failure_reason: reason,
        };
      }
    }),
    markAssignmentCancelReason: vi.fn(async () => undefined),
    cancelAcceptedAssignment: vi.fn(async () => 1),
    completionFacts: vi.fn(async () => ({
      delivered_at: NOW,
      payment_status: 'paid' as const,
      order_total: '150.00',
      rider_fee: '45.00',
      cod_collected: order?.payment_method === 'cod' ? '150.00' : '0.00',
    })),
    cancellationRefundAmount: vi.fn(async () => options.refundQueued ?? null),
    findStoreTx: vi.fn(async () =>
      options.store === undefined
        ? { id: STORE_ID, owner_id: OWNER.id, staff_role: null }
        : options.store,
    ),
  };
  const dispatchRepo = {
    riderByUserId: vi.fn(async () => rider),
  };
  const dispatch = {
    offerReadyOrder: vi.fn(async () => options.reoffered ?? 2),
  };
  const audit = {
    record: vi.fn(async (_client: TxClient, event: Record<string, unknown>) => {
      auditEvents.push(event);
      return true;
    }),
  };
  const config = { requireSecret: vi.fn(() => HMAC_KEY) };
  const limiter = {
    hit: vi.fn(async () => ({
      allowed: options.limiterAllowed ?? true,
      remaining: 4,
      retryAfterSeconds: options.limiterAllowed === false ? 60 : 0,
      limit: 5,
    })),
  };
  const db = {
    withTx: vi.fn(async (_actor: string | null, work: (client: TxClient) => Promise<unknown>) =>
      work({} as TxClient),
    ),
  };
  const service = new DeliveryService(
    db as unknown as DbService,
    repo as unknown as DeliveryRepository,
    dispatchRepo as unknown as DispatchRepository,
    dispatch as unknown as DispatchService,
    audit as unknown as AuditService,
    config as unknown as AppConfig,
    limiter as unknown as RateLimiterService,
    mockNotifications().service,
  );
  return { service, repo, dispatch, auditEvents, limiter, order: () => order };
}

async function codeOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to refuse');
}

describe('current order', () => {
  it('masks the phone and names the customer by first name before pickup', async () => {
    const { service } = harness();
    const current = await service.current(RIDER_USER);
    expect(current.status).toBe('rider_assigned');
    expect(current.dropOff.customerFirstName).toBe('Sita');
    expect(current.dropOff.customerPhone).toBe('+977********678');
    expect(current.dropOff.customerPhoneMasked).toBe(true);
    expect(JSON.stringify(current)).not.toContain(PHONE);
    expect(JSON.stringify(current)).not.toContain('Sharma');
    expect(current.codAmountToCollect).toBe('150.00');
    expect(current.itemCount).toBe(1);
    expect(current).not.toHaveProperty('deliveryCode');
  });

  it('unmasks the phone after pickup; prepaid collects nothing', async () => {
    const { service } = harness({
      order: orderRow({ status: 'picked_up', picked_up_at: NOW, payment_method: 'wallet' }),
    });
    const current = await service.current(RIDER_USER);
    expect(current.dropOff.customerPhone).toBe(PHONE);
    expect(current.dropOff.customerPhoneMasked).toBe(false);
    expect(current.codAmountToCollect).toBe('0.00');
  });

  it('no active delivery and not-onboarded are 404; a customer is 403', async () => {
    const idle = harness({ order: orderRow({ status: 'delivered', delivered_at: NOW }) });
    expect((await codeOf(idle.service.current(RIDER_USER))).code).toBe('NOT_FOUND');
    const notOnboarded = harness({ rider: null });
    expect((await codeOf(notOnboarded.service.current(RIDER_USER))).code).toBe('NOT_FOUND');
    const { service } = harness();
    expect((await codeOf(service.current({ ...RIDER_USER, role: 'customer' }))).code).toBe(
      'FORBIDDEN',
    );
  });
});

describe('picked-up', () => {
  it('transitions, audits order.pickup, and answers unmasked', async () => {
    const { service, auditEvents } = harness();
    const picked = await service.pickedUp(RIDER_USER, ORDER_ID);
    expect(picked.status).toBe('picked_up');
    expect(picked.dropOff.customerPhone).toBe(PHONE);
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      action: 'order.pickup',
      data: expect.objectContaining({ riderId: RIDER_ID, toStatus: 'picked_up' }),
    });
    expect(JSON.stringify(auditEvents)).not.toContain(PHONE);
  });

  it('a repeat is idempotent; another rider’s order is 404', async () => {
    const repeat = harness({ order: orderRow({ status: 'picked_up', picked_up_at: NOW }) });
    expect((await repeat.service.pickedUp(RIDER_USER, ORDER_ID)).status).toBe('picked_up');
    expect(repeat.repo.transition).not.toHaveBeenCalled();
    expect(repeat.auditEvents).toHaveLength(0);

    const foreign = harness({ order: orderRow({ rider_id: OTHER_RIDER_ID }) });
    expect((await codeOf(foreign.service.pickedUp(RIDER_USER, ORDER_ID))).code).toBe('NOT_FOUND');
    const delivered = harness({ order: orderRow({ status: 'delivered', delivered_at: NOW }) });
    expect((await codeOf(delivered.service.pickedUp(RIDER_USER, ORDER_ID))).code).toBe(
      'INVALID_ORDER_STATE',
    );
  });
});

describe('verify-code', () => {
  const pickedUpOrder = (overrides: Partial<DeliveryOrderRow> = {}) =>
    orderRow({ status: 'picked_up', picked_up_at: NOW, ...overrides });

  it('verifies the exact HMAC, stamps and audits without the code', async () => {
    const { service, auditEvents, limiter } = harness({ order: pickedUpOrder() });
    const verified = await service.verifyCode(RIDER_USER, ORDER_ID, { code: '1234' });
    expect(verified.deliveryVerifiedAt).toBe(NOW.toISOString());
    expect(limiter.hit).toHaveBeenCalledWith(
      `delivery-code-verify:${ORDER_ID}:${RIDER_USER.id}`,
      expect.objectContaining({ limit: 5 }),
    );
    expect(auditEvents[0]).toMatchObject({
      action: 'order.delivery_code_verify',
      data: expect.objectContaining({ outcome: 'verified', attempts: 0 }),
    });
    expect(JSON.stringify(auditEvents)).not.toContain('1234');
  });

  it('a wrong code spends an attempt, audits invalid, and answers remaining', async () => {
    const { service, repo, auditEvents } = harness({
      order: pickedUpOrder({ delivery_code_attempts: 2 }),
    });
    const error = await codeOf(service.verifyCode(RIDER_USER, ORDER_ID, { code: '9999' }));
    expect(error.code).toBe('DELIVERY_CODE_INVALID');
    expect(error.params).toMatchObject({ attemptsRemaining: 7 });
    expect(repo.incrementCodeAttempts).toHaveBeenCalled();
    expect(auditEvents[0]).toMatchObject({
      data: expect.objectContaining({ outcome: 'invalid', attempts: 3 }),
    });
    expect(JSON.stringify(auditEvents)).not.toContain('9999');
  });

  it('refuses before pickup, when locked, and when rate-limited', async () => {
    const early = harness();
    expect(
      (await codeOf(early.service.verifyCode(RIDER_USER, ORDER_ID, { code: '1234' }))).code,
    ).toBe('INVALID_ORDER_STATE');
    expect(early.limiter.hit).not.toHaveBeenCalled();

    const locked = harness({ order: pickedUpOrder({ delivery_code_attempts: 10 }) });
    const lockedError = await codeOf(
      locked.service.verifyCode(RIDER_USER, ORDER_ID, { code: '1234' }),
    );
    expect(lockedError.code).toBe('DELIVERY_CODE_LOCKED');
    expect(locked.repo.stampVerified).not.toHaveBeenCalled();

    const limited = harness({ order: pickedUpOrder(), limiterAllowed: false });
    expect(
      (await codeOf(limited.service.verifyCode(RIDER_USER, ORDER_ID, { code: '1234' }))).code,
    ).toBe('RATE_LIMITED');
    expect(limited.repo.incrementCodeAttempts).not.toHaveBeenCalled();
  });

  it('re-verifying is idempotent and spends no bucket', async () => {
    const { service, auditEvents, limiter } = harness({
      order: pickedUpOrder({ delivery_verified_at: NOW }),
    });
    const verified = await service.verifyCode(RIDER_USER, ORDER_ID, { code: '9999' });
    expect(verified.deliveryVerifiedAt).toBe(NOW.toISOString());
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(auditEvents).toHaveLength(0);
  });
});

describe('delivered', () => {
  const verifiedOrder = (overrides: Partial<DeliveryOrderRow> = {}) =>
    orderRow({
      status: 'picked_up',
      picked_up_at: NOW,
      delivery_verified_at: NOW,
      ...overrides,
    });

  it('delivers verified, audits the money facts, rider online again', async () => {
    const { service, auditEvents } = harness({ order: verifiedOrder() });
    const done = await service.delivered(RIDER_USER, ORDER_ID);
    expect(done).toMatchObject({
      status: 'delivered',
      paymentStatus: 'paid',
      codCollectedAmount: '150.00',
      riderFee: '45.00',
      riderStatus: 'online',
    });
    expect(auditEvents[0]).toMatchObject({
      action: 'order.deliver',
      data: expect.objectContaining({ codCollectedAmount: '150.00', riderFee: '45.00' }),
    });
  });

  it('refuses unverified with DELIVERY_CODE_NOT_VERIFIED; repeat is idempotent', async () => {
    const unverified = harness({
      order: orderRow({ status: 'picked_up', picked_up_at: NOW }),
    });
    expect((await codeOf(unverified.service.delivered(RIDER_USER, ORDER_ID))).code).toBe(
      'DELIVERY_CODE_NOT_VERIFIED',
    );
    expect(unverified.repo.transition).not.toHaveBeenCalled();

    const repeat = harness({
      order: verifiedOrder({ status: 'delivered', delivered_at: NOW }),
    });
    expect((await repeat.service.delivered(RIDER_USER, ORDER_ID)).status).toBe('delivered');
    expect(repeat.repo.transition).not.toHaveBeenCalled();
    expect(repeat.auditEvents).toHaveLength(0);
  });

  it('a codeless legacy order delivers without verification', async () => {
    const { service } = harness({
      order: orderRow({
        status: 'picked_up',
        picked_up_at: NOW,
        delivery_code_hash: null,
      }),
    });
    expect((await service.delivered(RIDER_USER, ORDER_ID)).status).toBe('delivered');
  });
});

describe('drop', () => {
  it('drops before pickup, marks the assignment, re-dispatches, audits', async () => {
    const { service, repo, dispatch, auditEvents } = harness({ reoffered: 3 });
    const dropped = await service.drop(RIDER_USER, ORDER_ID, { reason: 'bike broke' });
    expect(dropped).toMatchObject({
      status: 'ready_for_pickup',
      riderStatus: 'online',
      reofferedCount: 3,
    });
    expect(repo.markAssignmentCancelReason).toHaveBeenCalledWith(
      expect.anything(),
      ASSIGNMENT_ID,
      'rider_drop',
    );
    expect(dispatch.offerReadyOrder).toHaveBeenCalledWith(
      expect.anything(),
      ORDER_ID,
      expect.objectContaining({ actorUserId: RIDER_USER.id, via: 'drop_redispatch' }),
    );
    expect(auditEvents[0]).toMatchObject({
      action: 'order.drop',
      data: expect.objectContaining({ reason: 'bike broke', reofferedCount: 3 }),
    });
  });

  it('refuses after pickup; a retry while waiting is idempotent', async () => {
    const picked = harness({ order: orderRow({ status: 'picked_up', picked_up_at: NOW }) });
    const error = await codeOf(picked.service.drop(RIDER_USER, ORDER_ID, {}));
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toMatchObject({ reason: 'drop_after_pickup' });

    const retry = harness({
      order: orderRow({ status: 'ready_for_pickup', rider_id: null }),
      assignment: { id: ASSIGNMENT_ID, status: 'cancelled', cancel_reason: 'rider_drop' },
    });
    const dropped = await retry.service.drop(RIDER_USER, ORDER_ID, {});
    expect(dropped).toMatchObject({ status: 'ready_for_pickup', reofferedCount: 0 });
    expect(retry.dispatch.offerReadyOrder).not.toHaveBeenCalled();
    expect(retry.auditEvents).toHaveLength(0);
  });
});

describe('failed delivery', () => {
  const reportedOrder = (overrides: Partial<DeliveryOrderRow> = {}) =>
    orderRow({
      status: 'picked_up',
      picked_up_at: NOW,
      delivery_failure_reported_at: NOW,
      delivery_failure_reported_by: RIDER_USER.id,
      delivery_failure_reason: 'customer unreachable',
      ...overrides,
    });

  it('reports after pickup, order stays picked_up with the report', async () => {
    const { service, auditEvents } = harness({
      order: orderRow({ status: 'picked_up', picked_up_at: NOW }),
    });
    const current = await service.reportFailure(RIDER_USER, ORDER_ID, {
      reason: 'customer unreachable',
    });
    expect(current.status).toBe('picked_up');
    expect(current.deliveryFailure).toMatchObject({ reason: 'customer unreachable' });
    expect(auditEvents[0]).toMatchObject({ action: 'order.delivery_failure_report' });

    const early = harness();
    expect(
      (await codeOf(early.service.reportFailure(RIDER_USER, ORDER_ID, { reason: 'x' }))).code,
    ).toBe('INVALID_ORDER_STATE');
  });

  it('owner confirms: cancels, cancels assignment, audits refund queued', async () => {
    const { service, repo, auditEvents } = harness({
      order: reportedOrder({ payment_method: 'wallet', payment_status: 'paid' }),
      refundQueued: '150.00',
    });
    const confirmed = await service.confirmFailure(OWNER, STORE_ID, ORDER_ID, {});
    expect(confirmed).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'customer unreachable',
      refundQueuedAmount: '150.00',
      riderStatus: 'online',
    });
    expect(repo.cancelAcceptedAssignment).toHaveBeenCalledWith(
      expect.anything(),
      ORDER_ID,
      'delivery_failed',
    );
    expect(auditEvents[0]).toMatchObject({
      action: 'order.delivery_failure_confirm',
      data: expect.objectContaining({
        reportedBy: RIDER_USER.id,
        refundQueued: '150.00',
      }),
    });
  });

  it('admin confirms with an override reason; staff 403; cross-store 404', async () => {
    const admin = harness({ order: reportedOrder() });
    const confirmed = await admin.service.confirmFailure(ADMIN, STORE_ID, ORDER_ID, {
      reason: 'customer refused the order',
    });
    expect(confirmed.cancellationReason).toBe('customer refused the order');
    expect(confirmed.refundQueuedAmount).toBeNull();

    const staff = harness({
      order: reportedOrder(),
      store: { id: STORE_ID, owner_id: OWNER.id, staff_role: 'staff' },
    });
    expect((await codeOf(staff.service.confirmFailure(STAFF, STORE_ID, ORDER_ID, {}))).code).toBe(
      'FORBIDDEN',
    );

    const crossStore = harness({
      order: reportedOrder(),
      store: { id: STORE_ID, owner_id: 'someone-else', staff_role: null },
    });
    expect(
      (await codeOf(crossStore.service.confirmFailure(OWNER, STORE_ID, ORDER_ID, {}))).code,
    ).toBe('NOT_FOUND');
  });

  it('confirm without a report refuses; a repeat confirm is idempotent', async () => {
    const unreported = harness({
      order: orderRow({ status: 'picked_up', picked_up_at: NOW }),
    });
    const error = await codeOf(unreported.service.confirmFailure(OWNER, STORE_ID, ORDER_ID, {}));
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toMatchObject({ reason: 'delivery_failure_not_reported' });

    const repeat = harness({
      order: reportedOrder({ status: 'cancelled', cancellation_reason: 'customer unreachable' }),
    });
    const confirmed = await repeat.service.confirmFailure(OWNER, STORE_ID, ORDER_ID, {});
    expect(confirmed.status).toBe('cancelled');
    expect(repeat.repo.transition).not.toHaveBeenCalled();
    expect(repeat.auditEvents).toHaveLength(0);
  });
});
