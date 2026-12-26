import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type {
  AssignmentRow,
  AvailableOrderRow,
  DispatchOrderRow,
  DispatchRepository,
  DispatchRiderRow,
  OfferRow,
} from './dispatch.repository.js';
import { DispatchService } from './dispatch.service.js';

/**
 * Dispatch decisions against fakes (T6.04, pull listing
 * T6.05): the offer caps and audit actor, the accept race
 * loser's code, expiry and idempotent retries, reject
 * re-dispatch, the admin assign's no-override gates, the
 * expiry job's per-order isolation, and the pull gate/claim
 * paths.
 * The e2e suite proves the same against real PostgreSQL,
 * including the concurrent-accept race itself.
 */

const RIDER_USER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'rider',
  sessionId: 'family-1',
};
const ADMIN: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'admin',
  sessionId: 'family-2',
};
const STORE_USER_ID = '33333333-3333-4333-8333-333333333333';
const RIDER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_RIDER_ID = '55555555-5555-4555-8555-555555555555';
const ORDER_ID = '66666666-6666-4666-8666-666666666666';
const STORE_ID = '77777777-7777-4777-8777-777777777777';
const ASSIGNMENT_ID = '88888888-8888-4888-8888-888888888888';
const NOW = new Date('2026-12-14T03:04:05.000Z');

function riderRow(overrides: Partial<DispatchRiderRow> = {}): DispatchRiderRow {
  return {
    id: RIDER_ID,
    user_id: RIDER_USER.id,
    kyc_status: 'approved',
    status: 'online',
    license_expiry: '2030-01-15',
    location_updated_at: new Date(),
    has_location: true,
    ...overrides,
  };
}

function orderRow(overrides: Partial<DispatchOrderRow> = {}): DispatchOrderRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    status: 'ready_for_pickup',
    rider_id: null,
    ...overrides,
  };
}

function assignmentRow(overrides: Partial<AssignmentRow> = {}): AssignmentRow {
  return {
    id: ASSIGNMENT_ID,
    order_id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    rider_id: RIDER_ID,
    status: 'offered',
    offered_at: NOW,
    expires_at: new Date(NOW.getTime() + 30_000),
    responded_at: null,
    order_status: 'ready_for_pickup',
    order_rider_id: null,
    is_expired: false,
    ...overrides,
  };
}

interface HarnessOptions {
  rider?: DispatchRiderRow | null;
  order?: DispatchOrderRow | null;
  assignment?: AssignmentRow | null;
  assignmentOrderId?: string | null;
  counts?: { openOffers: number; totalOffers: number };
  radiusSetting?: unknown;
  candidates?: Array<{ rider_id: string; user_id: string; distance_m: number }>;
  offers?: OfferRow[];
  available?: AvailableOrderRow[];
  ownLive?: AssignmentRow | null;
  activeDelivery?: boolean;
  droppedOrder?: boolean;
  pickupDistanceM?: number | null;
  staleOrderIds?: string[];
  flippedByOrder?: Record<string, unknown[]>;
  lockOrderThrowsFor?: string;
}

function harness(options: HarnessOptions = {}) {
  const auditEvents: Array<Record<string, unknown>> = [];
  const txActors: Array<string | null> = [];
  let assignment = options.assignment === undefined ? assignmentRow() : options.assignment;
  const repo = {
    dispatchRadiusSetting: vi.fn(async () =>
      options.radiusSetting === undefined ? 5000 : options.radiusSetting,
    ),
    lockOrder: vi.fn(async (_client: TxClient, orderId: string) => {
      if (options.lockOrderThrowsFor === orderId) throw new Error('poisoned order');
      return options.order === undefined ? orderRow({ id: orderId }) : options.order;
    }),
    offerCounts: vi.fn(async () => options.counts ?? { openOffers: 0, totalOffers: 0 }),
    candidates: vi.fn(async () => options.candidates ?? []),
    insertOffer: vi.fn(async (_client: TxClient, _orderId: string, riderId: string) => ({
      id: `offer-${riderId}`,
      offered_at: NOW,
      expires_at: new Date(NOW.getTime() + 30_000),
      responded_at: null,
    })),
    insertAccepted: vi.fn(async () => {
      assignment = assignmentRow({
        status: 'accepted',
        responded_at: NOW,
        order_status: 'rider_assigned',
        order_rider_id: RIDER_ID,
      });
      return {
        id: ASSIGNMENT_ID,
        offered_at: NOW,
        expires_at: new Date(NOW.getTime() + 30_000),
        responded_at: NOW,
      };
    }),
    riderByUserId: vi.fn(async () => (options.rider === undefined ? riderRow() : options.rider)),
    riderById: vi.fn(async () => (options.rider === undefined ? riderRow() : options.rider)),
    assignmentOrderId: vi.fn(async () =>
      options.assignmentOrderId === undefined ? ORDER_ID : options.assignmentOrderId,
    ),
    lockAssignmentForRider: vi.fn(async () => assignment),
    assignmentById: vi.fn(async () => assignment),
    listOffers: vi.fn(async () => options.offers ?? []),
    listAvailableOrders: vi.fn(async () => options.available ?? []),
    lockOwnLiveAssignmentForOrder: vi.fn(async () => options.ownLive ?? null),
    hasActiveDelivery: vi.fn(async () => options.activeDelivery ?? false),
    hasDroppedOrder: vi.fn(async () => options.droppedOrder ?? false),
    pickupDistanceM: vi.fn(async () =>
      options.pickupDistanceM === undefined ? 250 : options.pickupDistanceM,
    ),
    respondToOffer: vi.fn(async (_client: TxClient, _id: string, status: string) => {
      if (assignment !== null) {
        assignment = {
          ...assignment,
          status: status as AssignmentRow['status'],
          responded_at: NOW,
          order_status: status === 'accepted' ? 'rider_assigned' : assignment.order_status,
          order_rider_id: status === 'accepted' ? RIDER_ID : assignment.order_rider_id,
        };
      }
      return 1;
    }),
    staleOfferOrderIds: vi.fn(async () => options.staleOrderIds ?? []),
    expireStaleOffers: vi.fn(
      async (_client: TxClient, orderId: string) =>
        (options.flippedByOrder?.[orderId] ?? []) as never[],
    ),
  };
  const audit = {
    record: vi.fn(async (_client: TxClient, event: Record<string, unknown>) => {
      auditEvents.push(event);
      return true;
    }),
  };
  const db = {
    withTx: vi.fn(
      async (
        actor: string | null,
        work: (client: TxClient) => Promise<unknown>,
      ): Promise<unknown> => {
        txActors.push(actor);
        return work({
          query: async () => ({
            rows: [{ overdue: false, auto_offline: true, reserved: false }],
            rowCount: 0,
          }),
        } as unknown as TxClient);
      },
    ),
  };
  const service = new DispatchService(
    db as unknown as DbService,
    repo as unknown as DispatchRepository,
    audit as unknown as AuditService,
    mockNotifications().service,
  );
  return { service, repo, auditEvents, txActors };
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

describe('offerReadyOrder', () => {
  it('offers to the candidates and audits each with the causing actor', async () => {
    const { service, repo, auditEvents } = harness({
      candidates: [
        { rider_id: RIDER_ID, user_id: RIDER_ID, distance_m: 120 },
        { rider_id: OTHER_RIDER_ID, user_id: OTHER_RIDER_ID, distance_m: 340 },
      ],
    });
    const offered = await service.offerReadyOrder({} as TxClient, ORDER_ID, {
      actorUserId: STORE_USER_ID,
      via: 'ready',
    });
    expect(offered).toBe(2);
    expect(repo.candidates).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ orderId: ORDER_ID, radiusM: 5000, limit: 5 }),
    );
    expect(auditEvents).toHaveLength(2);
    expect(auditEvents[0]).toMatchObject({
      actorUserId: STORE_USER_ID,
      action: 'assignment.offer',
      entityType: 'assignment',
      data: expect.objectContaining({ via: 'ready', riderId: RIDER_ID, radiusM: 5000 }),
    });
    // No location or distance in the audit payload.
    expect(JSON.stringify(auditEvents)).not.toContain('120');
  });

  it('a malformed radius setting falls back instead of failing dispatch', async () => {
    const { service, repo } = harness({ radiusSetting: 'everywhere' });
    await service.offerReadyOrder({} as TxClient, ORDER_ID, {
      actorUserId: null,
      via: 'expiry_redispatch',
    });
    expect(repo.candidates).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ radiusM: 5000 }),
    );
  });

  it('a decided order and a spent order offer nothing, silently', async () => {
    const decided = harness({ order: orderRow({ status: 'rider_assigned', rider_id: RIDER_ID }) });
    expect(
      await decided.service.offerReadyOrder({} as TxClient, ORDER_ID, {
        actorUserId: STORE_USER_ID,
        via: 'ready',
      }),
    ).toBe(0);
    expect(decided.repo.candidates).not.toHaveBeenCalled();

    const spent = harness({ counts: { openOffers: 0, totalOffers: 15 } });
    expect(
      await spent.service.offerReadyOrder({} as TxClient, ORDER_ID, {
        actorUserId: null,
        via: 'expiry_redispatch',
      }),
    ).toBe(0);
    expect(spent.repo.candidates).not.toHaveBeenCalled();
  });
});

describe('listMine', () => {
  it('404 before onboarding, and the offer carries no customer facts', async () => {
    const notOnboarded = harness({ rider: null });
    expect((await codeOf(notOnboarded.service.listMine(RIDER_USER))).code).toBe('NOT_FOUND');

    const offer: OfferRow = {
      id: ASSIGNMENT_ID,
      order_id: ORDER_ID,
      order_number: '100001',
      status: 'offered',
      offered_at: NOW,
      expires_at: new Date(NOW.getTime() + 30_000),
      store_id: STORE_ID,
      store_name_en: 'Tarkari Pasal',
      store_name_ne: 'तरकारी पसल',
      store_address_text: 'Main Road, Kathmandu',
      store_latitude: 28.687,
      store_longitude: 80.589,
      pickup_distance_m: 120,
      delivery_distance_m: 812,
      rider_fee_estimate: '50.00',
      order_total: '290.00',
      payment_method: 'cod',
      item_count: 2,
      ready_at: NOW,
    };
    const { service } = harness({ offers: [offer] });
    const list = await service.listMine(RIDER_USER);
    expect(list.items[0]).toMatchObject({
      id: ASSIGNMENT_ID,
      pickupDistanceM: 120,
      riderFeeEstimate: '50.00',
      store: { nameEn: 'Tarkari Pasal' },
    });
    expect(JSON.stringify(list)).not.toMatch(/phone|recipient|customer/i);
  });
});

describe('accept', () => {
  it('accepts, audits rider_accept, and answers the assigned order', async () => {
    const { service, repo, auditEvents } = harness();
    const result = await service.accept(RIDER_USER, ASSIGNMENT_ID);
    expect(result).toMatchObject({ status: 'accepted', orderStatus: 'rider_assigned' });
    expect(repo.respondToOffer).toHaveBeenCalledWith(expect.anything(), ASSIGNMENT_ID, 'accepted');
    expect(auditEvents).toEqual([
      expect.objectContaining({
        actorUserId: RIDER_USER.id,
        action: 'assignment.accept',
        data: expect.objectContaining({ via: 'rider_accept' }),
      }),
    ]);
  });

  it('the race loser, an expired offer and a decided order are one 409', async () => {
    const loser = harness({ assignment: assignmentRow({ status: 'cancelled' }) });
    const loserError = await codeOf(loser.service.accept(RIDER_USER, ASSIGNMENT_ID));
    expect(loserError.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(loserError.params).toEqual({ assignmentStatus: 'cancelled' });
    expect(loser.repo.respondToOffer).not.toHaveBeenCalled();

    const expired = harness({ assignment: assignmentRow({ is_expired: true }) });
    const expiredError = await codeOf(expired.service.accept(RIDER_USER, ASSIGNMENT_ID));
    expect(expiredError.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(expiredError.params).toMatchObject({ reason: 'expired' });

    const taken = harness({
      assignment: assignmentRow({ order_status: 'rider_assigned', order_rider_id: OTHER_RIDER_ID }),
    });
    expect((await codeOf(taken.service.accept(RIDER_USER, ASSIGNMENT_ID))).code).toBe(
      'ASSIGNMENT_NOT_AVAILABLE',
    );
  });

  it('re-accepting your own live assignment is idempotent, no second audit', async () => {
    const { service, repo, auditEvents } = harness({
      assignment: assignmentRow({
        status: 'accepted',
        order_status: 'rider_assigned',
        order_rider_id: RIDER_ID,
        responded_at: NOW,
      }),
    });
    const result = await service.accept(RIDER_USER, ASSIGNMENT_ID);
    expect(result.status).toBe('accepted');
    expect(repo.respondToOffer).not.toHaveBeenCalled();
    expect(auditEvents).toHaveLength(0);
  });

  it('KYC revoked since the offer is KYC_REQUIRED; offline is the 409', async () => {
    const revoked = harness({ rider: riderRow({ kyc_status: 'rejected', status: 'offline' }) });
    expect((await codeOf(revoked.service.accept(RIDER_USER, ASSIGNMENT_ID))).code).toBe(
      'KYC_REQUIRED',
    );

    const offline = harness({ rider: riderRow({ status: 'offline' }) });
    const error = await codeOf(offline.service.accept(RIDER_USER, ASSIGNMENT_ID));
    expect(error.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(error.params).toEqual({ riderStatus: 'offline' });
  });

  it('another rider’s assignment and a malformed id are the 404', async () => {
    const foreign = harness({ assignmentOrderId: null });
    expect((await codeOf(foreign.service.accept(RIDER_USER, ASSIGNMENT_ID))).code).toBe(
      'NOT_FOUND',
    );
    const { service } = harness();
    expect((await codeOf(service.accept(RIDER_USER, 'nope'))).code).toBe('NOT_FOUND');
    expect((await codeOf(service.accept(ADMIN, ASSIGNMENT_ID))).code).toBe('FORBIDDEN');
  });
});

describe('reject', () => {
  it('rejects, audits, and re-dispatches to the next rider in the same tx', async () => {
    const { service, repo, auditEvents } = harness({
      counts: { openOffers: 4, totalOffers: 5 },
      candidates: [{ rider_id: OTHER_RIDER_ID, user_id: OTHER_RIDER_ID, distance_m: 900 }],
    });
    const result = await service.reject(RIDER_USER, ASSIGNMENT_ID);
    expect(result.status).toBe('rejected');
    expect(repo.insertOffer).toHaveBeenCalledWith(expect.anything(), ORDER_ID, OTHER_RIDER_ID, 30);
    expect(auditEvents.map((event) => event.action)).toEqual([
      'assignment.reject',
      'assignment.offer',
    ]);
    expect(auditEvents[1]).toMatchObject({
      actorUserId: RIDER_USER.id,
      data: expect.objectContaining({ via: 'reject_redispatch' }),
    });
  });

  it('re-rejecting is idempotent; rejecting an accepted offer is the 409', async () => {
    const again = harness({ assignment: assignmentRow({ status: 'rejected' }) });
    expect((await again.service.reject(RIDER_USER, ASSIGNMENT_ID)).status).toBe('rejected');
    expect(again.repo.respondToOffer).not.toHaveBeenCalled();
    expect(again.auditEvents).toHaveLength(0);

    const accepted = harness({ assignment: assignmentRow({ status: 'accepted' }) });
    expect((await codeOf(accepted.service.reject(RIDER_USER, ASSIGNMENT_ID))).code).toBe(
      'ASSIGNMENT_NOT_AVAILABLE',
    );
  });
});

describe('adminAssign', () => {
  it('assigns atomically and audits admin_manual under the admin', async () => {
    const { service, repo, auditEvents } = harness({
      assignment: assignmentRow({
        status: 'accepted',
        order_status: 'rider_assigned',
        order_rider_id: RIDER_ID,
        responded_at: NOW,
      }),
    });
    const result = await service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID });
    expect(result).toMatchObject({ status: 'accepted', orderStatus: 'rider_assigned' });
    expect(repo.insertAccepted).toHaveBeenCalledWith(expect.anything(), ORDER_ID, RIDER_ID, 30);
    expect(auditEvents).toEqual([
      expect.objectContaining({
        actorUserId: ADMIN.id,
        action: 'assignment.accept',
        data: expect.objectContaining({ via: 'admin_manual' }),
      }),
    ]);
  });

  it('no override: pending KYC, offline and busy riders are refused distinctly', async () => {
    const pending = harness({ rider: riderRow({ kyc_status: 'pending', status: 'offline' }) });
    const pendingError = await codeOf(
      pending.service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID }),
    );
    expect(pendingError.code).toBe('KYC_REQUIRED');
    expect(pendingError.params).toEqual({ kycStatus: 'pending' });

    const offline = harness({ rider: riderRow({ status: 'offline' }) });
    expect(
      (await codeOf(offline.service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID }))).code,
    ).toBe('RIDER_OFFLINE');

    const busy = harness({ rider: riderRow({ status: 'busy' }) });
    expect(
      (await codeOf(busy.service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID }))).code,
    ).toBe('RIDER_BUSY');
  });

  it('a non-ready order is INVALID_ORDER_STATE; a non-admin is 403', async () => {
    const preparing = harness({ order: orderRow({ status: 'preparing' }) });
    const error = await codeOf(
      preparing.service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID }),
    );
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toMatchObject({ fromStatus: 'preparing' });

    const { service } = harness();
    expect(
      (await codeOf(service.adminAssign(RIDER_USER, ORDER_ID, { riderId: RIDER_ID }))).code,
    ).toBe('FORBIDDEN');
  });
});

describe('expireStaleOffers', () => {
  it('flips, audits as null actor, re-offers, and isolates a poisoned order', async () => {
    const otherOrder = '99999999-9999-4999-8999-999999999999';
    const { service, auditEvents, txActors } = harness({
      staleOrderIds: [ORDER_ID, otherOrder],
      flippedByOrder: {
        [ORDER_ID]: [
          {
            id: ASSIGNMENT_ID,
            rider_id: RIDER_ID,
            order_id: ORDER_ID,
            order_number: '100001',
            store_id: STORE_ID,
            expires_at: NOW,
          },
        ],
      },
      counts: { openOffers: 0, totalOffers: 5 },
      candidates: [{ rider_id: OTHER_RIDER_ID, user_id: OTHER_RIDER_ID, distance_m: 900 }],
      lockOrderThrowsFor: otherOrder,
    });
    const result = await service.expireStaleOffers(NOW.getTime());
    expect(result).toEqual({ expired: 1, reoffered: 1, failed: 1 });
    expect(txActors.every((actor) => actor === null)).toBe(true);
    expect(auditEvents.map((event) => event.action)).toEqual([
      'assignment.expire',
      'assignment.offer',
    ]);
    expect(auditEvents[0]).toMatchObject({ actorUserId: null });
    expect(auditEvents[1]).toMatchObject({
      actorUserId: null,
      data: expect.objectContaining({ via: 'expiry_redispatch' }),
    });
  });

  it('a rerun with nothing stale is a no-op', async () => {
    const { service, auditEvents } = harness({ staleOrderIds: [] });
    expect(await service.expireStaleOffers(NOW.getTime())).toEqual({
      expired: 0,
      reoffered: 0,
      failed: 0,
    });
    expect(auditEvents).toHaveLength(0);
  });
});

describe('listAvailable', () => {
  const availableRow: AvailableOrderRow = {
    order_id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    store_name_en: 'Tarkari Pasal',
    store_name_ne: 'तरकारी पसल',
    store_address_text: 'Main Road, Kathmandu',
    store_latitude: 28.687,
    store_longitude: 80.589,
    pickup_distance_m: 250,
    delivery_distance_m: 1200,
    rider_fee_estimate: '45.00',
    order_total: '150.00',
    payment_method: 'cod',
    item_count: 2,
    ready_at: NOW,
    ready_age_seconds: 90,
  };

  it('defaults the radius to the dispatch setting and carries no customer facts', async () => {
    const { service, repo } = harness({ available: [availableRow], radiusSetting: 7500 });
    const list = await service.listAvailable(RIDER_USER, {});
    expect(list.radiusM).toBe(7500);
    expect(repo.listAvailableOrders).toHaveBeenCalledWith(expect.anything(), RIDER_ID, 7500, 50);
    expect(list.items[0]).toMatchObject({
      orderId: ORDER_ID,
      riderFeeEstimate: '45.00',
      readyAgeSeconds: 90,
      itemCount: 2,
    });
    expect(JSON.stringify(list)).not.toContain('customer');

    const explicit = harness({ available: [] });
    expect((await explicit.service.listAvailable(RIDER_USER, { radiusM: 900 })).radiusM).toBe(900);
    expect(explicit.repo.dispatchRadiusSetting).not.toHaveBeenCalled();
  });

  it('the pull gate: KYC 403, busy/offline 409, stale pin 422, not onboarded 404', async () => {
    const cases: Array<[HarnessOptions, string]> = [
      [{ rider: null }, 'NOT_FOUND'],
      [{ rider: riderRow({ kyc_status: 'pending', status: 'offline' }) }, 'KYC_REQUIRED'],
      [{ rider: riderRow({ license_expiry: '2020-01-01' }) }, 'KYC_REQUIRED'],
      [{ rider: riderRow({ status: 'busy' }) }, 'RIDER_BUSY'],
      [{ activeDelivery: true }, 'RIDER_BUSY'],
      [{ rider: riderRow({ status: 'offline' }) }, 'RIDER_OFFLINE'],
      [
        { rider: riderRow({ location_updated_at: new Date(Date.now() - 10 * 60_000) }) },
        'LOCATION_REQUIRED',
      ],
      [
        { rider: riderRow({ has_location: false, location_updated_at: null }) },
        'LOCATION_REQUIRED',
      ],
    ];
    for (const [options, code] of cases) {
      const { service, repo } = harness(options);
      expect((await codeOf(service.listAvailable(RIDER_USER, {}))).code, code).toBe(code);
      expect(repo.listAvailableOrders).not.toHaveBeenCalled();
    }
  });
});

describe('claim', () => {
  it('creates the accepted assignment and audits rider_claim', async () => {
    const { service, repo, auditEvents } = harness();
    const claimed = await service.claim(RIDER_USER, ORDER_ID);
    expect(claimed).toMatchObject({ status: 'accepted', orderStatus: 'rider_assigned' });
    expect(repo.insertAccepted).toHaveBeenCalledWith(expect.anything(), ORDER_ID, RIDER_ID, 30);
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      actorUserId: RIDER_USER.id,
      action: 'assignment.accept',
      entityType: 'assignment',
      data: expect.objectContaining({ via: 'rider_claim', orderId: ORDER_ID }),
    });
    expect(auditEvents[0]).not.toHaveProperty('oldData');
  });

  it('claiming your own open offer accepts that offer instead of inserting', async () => {
    const { service, repo, auditEvents } = harness({ ownLive: assignmentRow() });
    const claimed = await service.claim(RIDER_USER, ORDER_ID);
    expect(claimed.status).toBe('accepted');
    expect(repo.respondToOffer).toHaveBeenCalledWith(expect.anything(), ASSIGNMENT_ID, 'accepted');
    expect(repo.insertAccepted).not.toHaveBeenCalled();
    expect(auditEvents[0]).toMatchObject({
      oldData: { status: 'offered' },
      data: expect.objectContaining({ via: 'rider_claim' }),
    });
  });

  it('re-claiming your own live assignment is idempotent, no second audit', async () => {
    const own = assignmentRow({
      status: 'accepted',
      order_status: 'rider_assigned',
      order_rider_id: RIDER_ID,
    });
    const { service, repo, auditEvents } = harness({
      ownLive: own,
      order: orderRow({ status: 'rider_assigned', rider_id: RIDER_ID }),
      rider: riderRow({ status: 'busy' }),
    });
    expect((await service.claim(RIDER_USER, ORDER_ID)).status).toBe('accepted');
    expect(repo.insertAccepted).not.toHaveBeenCalled();
    expect(auditEvents).toHaveLength(0);
  });

  it('taken, non-ready and out-of-range orders are ASSIGNMENT_NOT_AVAILABLE', async () => {
    const taken = harness({
      order: orderRow({ status: 'rider_assigned', rider_id: OTHER_RIDER_ID }),
    });
    expect((await codeOf(taken.service.claim(RIDER_USER, ORDER_ID))).code).toBe(
      'ASSIGNMENT_NOT_AVAILABLE',
    );
    const preparing = harness({ order: orderRow({ status: 'preparing' }) });
    expect((await codeOf(preparing.service.claim(RIDER_USER, ORDER_ID))).code).toBe(
      'ASSIGNMENT_NOT_AVAILABLE',
    );
    const far = harness({ pickupDistanceM: 50_001 });
    const farError = await codeOf(far.service.claim(RIDER_USER, ORDER_ID));
    expect(farError.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(farError.params).toMatchObject({ reason: 'out_of_range' });
    expect(far.repo.insertAccepted).not.toHaveBeenCalled();
  });

  it('busy, offline, pending and stale-pin riders are refused distinctly', async () => {
    const cases: Array<[HarnessOptions, string]> = [
      [{ rider: riderRow({ status: 'busy' }) }, 'RIDER_BUSY'],
      [{ rider: riderRow({ status: 'offline' }) }, 'RIDER_OFFLINE'],
      [{ rider: riderRow({ kyc_status: 'pending', status: 'offline' }) }, 'KYC_REQUIRED'],
      [
        { rider: riderRow({ location_updated_at: new Date(Date.now() - 10 * 60_000) }) },
        'LOCATION_REQUIRED',
      ],
      [{ rider: null }, 'NOT_FOUND'],
      [{ order: null }, 'NOT_FOUND'],
    ];
    for (const [options, code] of cases) {
      const { service, repo } = harness(options);
      expect((await codeOf(service.claim(RIDER_USER, ORDER_ID))).code, code).toBe(code);
      expect(repo.insertAccepted).not.toHaveBeenCalled();
    }
    const malformed = harness();
    expect((await codeOf(malformed.service.claim(RIDER_USER, 'not-a-uuid'))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('an order the caller dropped is not claimable back (T6.06)', async () => {
    const { service, repo, auditEvents } = harness({ droppedOrder: true });
    const error = await codeOf(service.claim(RIDER_USER, ORDER_ID));
    expect(error.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(error.params).toMatchObject({ reason: 'previously_dropped' });
    expect(repo.insertAccepted).not.toHaveBeenCalled();
    expect(auditEvents).toHaveLength(0);
  });
});

describe('temporary-deleted rider (0035)', () => {
  const trashed = () => riderRow({ status: 'offline', temporary_deleted: true });

  it('is excluded from assignment lists and refused available-orders/claim', async () => {
    const { service, repo } = harness({ rider: trashed() });
    await expect(service.listMine(RIDER_USER)).resolves.toEqual({ items: [] });
    expect(repo.listOffers).not.toHaveBeenCalled();
    expect((await codeOf(service.listAvailable(RIDER_USER, {}))).code).toBe('ACCOUNT_SUSPENDED');
    expect((await codeOf(service.claim(RIDER_USER, ORDER_ID))).code).toBe('ACCOUNT_SUSPENDED');
    expect(repo.insertAccepted).not.toHaveBeenCalled();
  });

  it('cannot be admin-assigned (restore first)', async () => {
    const { service, repo } = harness({ rider: trashed() });
    expect((await codeOf(service.adminAssign(ADMIN, ORDER_ID, { riderId: RIDER_ID }))).code).toBe(
      'ACCOUNT_STATUS_CONFLICT',
    );
    expect(repo.insertAccepted).not.toHaveBeenCalled();
  });
});
