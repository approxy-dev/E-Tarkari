import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { CreateSettlementBody } from '../../openapi/schemas/settlement.schema.js';
import type { OwnershipService } from '../ownership/ownership.service.js';
import type {
  SettlementOrderFactsRow,
  SettlementRepository,
  SettlementRow,
} from './settlement.repository.js';
import { SettlementService } from './settlement.service.js';

/**
 * Settlement service against fakes (T6.09): create judging
 * (derived refund, whole-batch refusals, settled conflict,
 * idempotent replay/conflict), process/fail state judging, and
 * owner/manager financial visibility. The e2e suite proves the
 * DB snapshot copy, totals derivation, release and races
 * against real PostgreSQL.
 */

const ADMIN: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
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
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const SETTLEMENT_ID = '55555555-5555-4555-8555-555555555555';
const ORDER_A = '66666666-6666-4666-8666-666666666666';
const ORDER_B = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-12-14T03:04:05.000Z');

function settlementRow(overrides: Partial<SettlementRow> = {}): SettlementRow {
  return {
    id: SETTLEMENT_ID,
    store_id: STORE_ID,
    store_name_en: 'Settlement Store',
    store_name_ne: 'हिसाब पसल',
    store_slug: 'settlement-store',
    period_start: '2026-12-01',
    period_end: '2026-12-07',
    gross_amount: '200.00',
    commission_amount: '20.00',
    refund_amount: '30.00',
    adjustment: '0.00',
    net_amount: '150.00',
    status: 'pending',
    reference: null,
    note: null,
    failure_reason: null,
    orders_count: 2,
    created_at: NOW,
    created_at_cursor: '2026-12-14T03:04:05.000000Z',
    processed_at: null,
    ...overrides,
  };
}

function orderFacts(overrides: Partial<SettlementOrderFactsRow> = {}): SettlementOrderFactsRow {
  return {
    id: ORDER_A,
    store_id: STORE_ID,
    status: 'delivered',
    delivered_date: '2026-12-03',
    gross_amount: '100.00',
    commission_amount: '10.00',
    refunded_amount: '0.00',
    already_settled: false,
    ...overrides,
  };
}

function createBody(overrides: Partial<CreateSettlementBody> = {}): CreateSettlementBody {
  return {
    storeId: STORE_ID,
    orderIds: [ORDER_A, ORDER_B],
    periodStart: '2026-12-01',
    periodEnd: '2026-12-07',
    idempotencyKey: 'settlement-key-1',
    ...overrides,
  };
}

interface HarnessOptions {
  existing?: SettlementRow | null;
  facts?: SettlementOrderFactsRow[];
  current?: SettlementRow | null;
  staffRole?: 'manager' | 'staff' | null;
  ownerId?: string;
}

function harness(options: HarnessOptions = {}) {
  const auditEvents: Array<Record<string, unknown>> = [];
  const writes: Array<[string, ...unknown[]]> = [];
  const facts = options.facts ?? [
    orderFacts(),
    orderFacts({ id: ORDER_B, refunded_amount: '30.00' }),
  ];
  const current = options.current === undefined ? settlementRow() : options.current;

  const repo = {
    storeExists: vi.fn(async () => true),
    lockStore: vi.fn(async () => true),
    kathmanduToday: vi.fn(async () => '2026-12-14'),
    settlementByIdempotencyKey: vi.fn(async () => options.existing ?? null),
    itemOrderIds: vi.fn(async () => [ORDER_A, ORDER_B]),
    lockOrders: vi.fn(async () => facts),
    insertSettlement: vi.fn(async (_client: TxClient, input: unknown) => {
      writes.push(['insertSettlement', input]);
      return SETTLEMENT_ID;
    }),
    insertItems: vi.fn(async (_client: TxClient, id: string, orderIds: string[]) => {
      writes.push(['insertItems', id, orderIds]);
    }),
    settlementInTx: vi.fn(async () => settlementRow()),
    settlement: vi.fn(async () => current),
    items: vi.fn(async () => []),
    settlementStoreId: vi.fn(async () => (current === null ? null : STORE_ID)),
    lockSettlement: vi.fn(async () => current),
    processSettlement: vi.fn(async (...args: unknown[]) => {
      writes.push(['process', ...args.slice(1)]);
    }),
    failSettlement: vi.fn(async (...args: unknown[]) => {
      writes.push(['fail', ...args.slice(1)]);
      return 2;
    }),
    storeAccessFacts: vi.fn(async () => ({
      owner_id: options.ownerId ?? OWNER.id,
      staff_role: options.staffRole ?? null,
    })),
    listCandidates: vi.fn(async () => []),
    candidatesSummary: vi.fn(async () => ({
      order_count: 0,
      gross_amount: '0.00',
      commission_amount: '0.00',
      store_net_amount: '0.00',
      refunded_amount: '0.00',
      net_after_refunds_amount: '0.00',
    })),
    listAdminSettlements: vi.fn(async () => []),
    listStoreSettlements: vi.fn(async () => []),
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: TxClient) => Promise<unknown>) =>
      fn({} as TxClient),
    ),
  };
  const audit = {
    record: vi.fn(async (_client: TxClient, event: Record<string, unknown>) => {
      auditEvents.push(event);
      return true;
    }),
  };
  const ownership = { assertStoreAccess: vi.fn(async () => undefined) };

  const service = new SettlementService(
    db as unknown as DbService,
    repo as unknown as SettlementRepository,
    ownership as unknown as OwnershipService,
    audit as unknown as AuditService,
    mockNotifications().service,
  );
  return { service, repo, auditEvents, writes };
}

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`expected ${code}, but the call succeeded`);
}

describe('SettlementService.create', () => {
  it('derives the refund deduction from processed refunds and audits without the key', async () => {
    const { service, writes, auditEvents } = harness();
    const result = await service.create(ADMIN, createBody());
    expect(result.created).toBe(true);
    expect(result.settlement).toMatchObject({ id: SETTLEMENT_ID, netAmount: '150.00' });
    expect(writes).toEqual([
      [
        'insertSettlement',
        expect.objectContaining({ refundAmount: '30.00', adjustment: '0.00', note: null }),
      ],
      ['insertItems', SETTLEMENT_ID, [ORDER_A, ORDER_B]],
    ]);
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      action: 'settlement.create',
      entityType: 'settlement',
      data: expect.objectContaining({ refundDerived: true, ordersCount: 2 }),
    });
    expect(JSON.stringify(auditEvents)).not.toContain('settlement-key-1');
  });

  it('an explicit refundAmount overrides the derived deduction', async () => {
    const { service, writes } = harness();
    await service.create(ADMIN, createBody({ refundAmount: '0.00', adjustment: '-5.00' }));
    expect(writes[0]?.[1]).toMatchObject({ refundAmount: '0.00', adjustment: '-5.00' });
  });

  it('refuses the whole batch when an order belongs to another store', async () => {
    const { service, writes } = harness({
      facts: [orderFacts(), orderFacts({ id: ORDER_B, store_id: 'other-store' })],
    });
    const error = await expectAppError(service.create(ADMIN, createBody()), 'VALIDATION_ERROR');
    expect(error.params).toMatchObject({ reason: 'order_other_store', orderIds: ORDER_B });
    expect(writes).toEqual([]);
  });

  it('refuses undelivered and outside-period orders, naming them', async () => {
    const undelivered = harness({
      facts: [orderFacts({ status: 'picked_up' }), orderFacts({ id: ORDER_B })],
    });
    const first = await expectAppError(
      undelivered.service.create(ADMIN, createBody()),
      'VALIDATION_ERROR',
    );
    expect(first.params).toMatchObject({ reason: 'order_not_delivered', orderIds: ORDER_A });

    const outside = harness({
      facts: [orderFacts(), orderFacts({ id: ORDER_B, delivered_date: '2026-11-30' })],
    });
    const second = await expectAppError(
      outside.service.create(ADMIN, createBody()),
      'VALIDATION_ERROR',
    );
    expect(second.params).toMatchObject({ reason: 'order_outside_period', orderIds: ORDER_B });
  });

  it('an already-settled order is SETTLEMENT_CONFLICT naming it', async () => {
    const { service, writes } = harness({
      facts: [orderFacts(), orderFacts({ id: ORDER_B, already_settled: true })],
    });
    const error = await expectAppError(service.create(ADMIN, createBody()), 'SETTLEMENT_CONFLICT');
    expect(error.statusCode).toBe(409);
    expect(error.params).toMatchObject({ reason: 'already_settled', orderIds: ORDER_B });
    expect(writes).toEqual([]);
  });

  it('refuses a negative net and an over-gross adjustment with amounts', async () => {
    const { service } = harness();
    const net = await expectAppError(
      service.create(ADMIN, createBody({ refundAmount: '180.01' })),
      'VALIDATION_ERROR',
    );
    expect(net.params).toMatchObject({ reason: 'net_negative', netAmount: '-0.01' });
    const adjustment = await expectAppError(
      service.create(ADMIN, createBody({ adjustment: '200.01' })),
      'VALIDATION_ERROR',
    );
    expect(adjustment.params).toMatchObject({ reason: 'adjustment_exceeds_gross' });
  });

  it('refuses a future period end', async () => {
    const { service } = harness();
    const error = await expectAppError(
      service.create(ADMIN, createBody({ periodEnd: '2026-12-15' })),
      'VALIDATION_ERROR',
    );
    expect(error.params).toMatchObject({ reason: 'period_in_future' });
  });

  it('replays the same payload under the key, conflicts on a different one', async () => {
    const { service, writes, auditEvents } = harness({ existing: settlementRow() });
    const replay = await service.create(ADMIN, createBody());
    expect(replay.created).toBe(false);
    expect(replay.settlement.id).toBe(SETTLEMENT_ID);
    expect(writes).toEqual([]);
    expect(auditEvents).toEqual([]);

    await expectAppError(
      service.create(ADMIN, createBody({ adjustment: '1.00' })),
      'IDEMPOTENCY_CONFLICT',
    );
    await expectAppError(
      service.create(ADMIN, createBody({ orderIds: [ORDER_A] })),
      'IDEMPOTENCY_CONFLICT',
    );
  });

  it('non-admins cannot create', async () => {
    const { service } = harness();
    await expectAppError(service.create(OWNER, createBody()), 'FORBIDDEN');
  });
});

describe('SettlementService decisions', () => {
  it('processes a pending batch and audits the reference', async () => {
    const { service, writes, auditEvents } = harness();
    await service.process(ADMIN, SETTLEMENT_ID, { reference: 'TXN-1' });
    expect(writes).toEqual([['process', SETTLEMENT_ID, ADMIN.id, 'TXN-1']]);
    expect(auditEvents[0]).toMatchObject({ action: 'settlement.process' });
  });

  it('double-process and fail-after-paid are status conflicts', async () => {
    const paid = harness({ current: settlementRow({ status: 'paid' }) });
    const error = await expectAppError(
      paid.service.process(ADMIN, SETTLEMENT_ID, {}),
      'SETTLEMENT_STATUS_CONFLICT',
    );
    expect(error.params).toMatchObject({ fromStatus: 'paid' });
    await expectAppError(
      paid.service.fail(ADMIN, SETTLEMENT_ID, { reason: 'too late' }),
      'SETTLEMENT_STATUS_CONFLICT',
    );
    expect(paid.writes).toEqual([]);
  });

  it('fails an open batch, releasing orders, reason audited', async () => {
    const { service, writes, auditEvents } = harness({
      current: settlementRow({ status: 'processing' }),
    });
    await service.fail(ADMIN, SETTLEMENT_ID, { reason: 'bank rejected' });
    expect(writes).toEqual([['fail', SETTLEMENT_ID, ADMIN.id, 'bank rejected']]);
    expect(auditEvents[0]).toMatchObject({
      action: 'settlement.fail',
      data: expect.objectContaining({ reason: 'bank rejected', ordersReleased: 2 }),
    });
  });

  it('a missing settlement is 404', async () => {
    const { service } = harness({ current: null });
    await expectAppError(service.process(ADMIN, SETTLEMENT_ID, {}), 'NOT_FOUND');
    await expectAppError(service.getAdmin(ADMIN, 'not-a-uuid'), 'NOT_FOUND');
  });
});

describe('SettlementService store reads', () => {
  it('the owner and a manager may read; plain staff answer 403', async () => {
    const owner = harness();
    await expect(owner.service.listStore(OWNER, STORE_ID, {})).resolves.toMatchObject({
      items: [],
    });

    const manager = harness({ staffRole: 'manager' });
    await expect(manager.service.listStore(STAFF, STORE_ID, {})).resolves.toMatchObject({
      items: [],
    });

    const staff = harness({ staffRole: 'staff' });
    await expectAppError(staff.service.listStore(STAFF, STORE_ID, {}), 'FORBIDDEN');
    await expectAppError(staff.service.getStore(STAFF, STORE_ID, SETTLEMENT_ID), 'FORBIDDEN');
  });

  it('another store’s settlement is 404 even for the owner', async () => {
    const { service } = harness({
      current: settlementRow({ store_id: '99999999-9999-4999-8999-999999999999' }),
    });
    await expectAppError(service.getStore(OWNER, STORE_ID, SETTLEMENT_ID), 'NOT_FOUND');
  });
});
