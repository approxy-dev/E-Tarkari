import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService } from '../../db/db.service.js';
import type { DispatchService } from '../riders/dispatch.service.js';
import type { OrderRefundRow, OrdersRepository, PlacedOrderItemRow } from './orders.repository.js';
import type {
  LockedStoreOrderRow,
  StoreOrderDetailRow,
  StoreOrdersRepository,
  StoreOrderSummaryRow,
} from './store-orders.repository.js';
import { StoreOrdersService } from './store-orders.service.js';

/**
 * Store-order decisions against fakes (T4.09): the staff-operate /
 * manager-reject split, cross-store 404s, one-transition
 * judgement with param-carrying codes, the unpaid-online accept
 * guard, ready's unweighed refusal, weighing tolerance for COD
 * vs prepaid, and the audit rows. The e2e suite proves the same
 * against real PostgreSQL, including stock/coupon/refund
 * effects and the total following the weighed quantity.
 */

const OWNER: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'store_owner',
  sessionId: 'family-1',
};
const STAFF: AuthenticatedUser = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'store_staff',
  sessionId: 'family-2',
};
const MANAGER: AuthenticatedUser = {
  id: '33333333-3333-4333-8333-333333333334',
  role: 'store_staff',
  sessionId: 'family-3',
};
const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-4',
};
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const ITEM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';

function detailRow(overrides: Partial<StoreOrderDetailRow> = {}): StoreOrderDetailRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    customer_id: CUSTOMER.id,
    customer_name: 'Test Customer',
    customer_phone: '+9779812345678',
    status: 'pending',
    payment_method: 'cod',
    payment_status: 'pending',
    subtotal: '200.00',
    discount_total: '0.00',
    delivery_fee: '50.00',
    delivery_discount: '0.00',
    tax_total: '0.00',
    packaging_fee: '0.00',
    total: '250.00',
    offer_id: null,
    offer_code: null,
    delivery_address_id: '88888888-8888-4888-8888-888888888888',
    recipient_name: 'Test Customer',
    recipient_phone: '+9779812345678',
    delivery_address_text: 'Main Road, Kathmandu',
    latitude: 28.687,
    longitude: 80.589,
    delivery_instructions: null,
    delivery_distance_m: 812,
    cancellation_reason: null,
    cancelled_by: null,
    placed_at: '2026-12-14T00:00:00.000Z',
    scheduled_for: null,
    accepted_at: null,
    ready_at: null,
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    total_adjusted_at: null,
    updated_at: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function itemRow(overrides: Partial<PlacedOrderItemRow> = {}): PlacedOrderItemRow {
  return {
    id: ITEM_ID,
    variant_id: VARIANT_ID,
    product_name_en: 'Tomato',
    product_name_ne: 'गोलभेडा',
    variant_name_en: 'Per kg',
    variant_name_ne: 'प्रति केजी',
    unit: 'kg',
    quantity: '2.000',
    quantity_fulfilled: null,
    unit_price: '100.00',
    original_unit_price: null,
    flash_deal_id: null,
    flash_deal_qty: null,
    discount_amount: '0.00',
    line_total: '200.00',
    is_returnable: true,
    is_refundable: true,
    return_window_hours: 24,
    ...overrides,
  };
}

interface HarnessOptions {
  staffRole?: 'manager' | 'staff' | null;
  storeMissing?: boolean;
  locked?: LockedStoreOrderRow | null;
  items?: PlacedOrderItemRow[];
  refundsAfter?: OrderRefundRow[];
  detail?: Partial<StoreOrderDetailRow>;
  toleranceSetting?: unknown;
  totalAfterWeigh?: string;
  queue?: StoreOrderSummaryRow[];
}

function harness(options: HarnessOptions = {}) {
  const calls: string[] = [];
  const auditEvents: Array<Record<string, unknown>> = [];
  const locked: LockedStoreOrderRow | null =
    options.locked === undefined
      ? { status: 'pending', payment_method: 'cod', payment_status: 'pending', total: '250.00' }
      : options.locked;
  const store = options.storeMissing
    ? null
    : { id: STORE_ID, owner_id: OWNER.id, staff_role: options.staffRole ?? null };

  const repo = {
    findStore: vi.fn(async () => store),
    findStoreTx: vi.fn(async () => store),
    listQueue: vi.fn(async () => options.queue ?? []),
    findStoreOrderDetail: vi.fn(async () => detailRow(options.detail)),
    statusHistory: vi.fn(async () => [
      {
        from_status: null,
        to_status: 'pending',
        changed_by: CUSTOMER.id,
        at: '2026-12-14T00:00:00.000Z',
      },
    ]),
    lockStoreOrder: vi.fn(async () => locked),
    transition: vi.fn(async () => {
      calls.push('transition');
      return 1;
    }),
    findItem: vi.fn(async () => ({
      id: ITEM_ID,
      variant_id: VARIANT_ID,
      quantity: '2.000',
      quantity_fulfilled: null,
    })),
    weighItem: vi.fn(async () => {
      calls.push('weighItem');
      return 1;
    }),
    orderTotal: vi.fn(async () => options.totalAfterWeigh ?? '250.00'),
    markTotalAdjusted: vi.fn(async () => {
      calls.push('markTotalAdjusted');
    }),
    weightToleranceSetting: vi.fn(async () => options.toleranceSetting ?? 5),
  };
  let refundReads = 0;
  const ordersRepo = {
    orderItems: vi.fn(async () => options.items ?? [itemRow()]),
    refunds: vi.fn(async () => {
      refundReads += 1;
      // First read is the pre-transition snapshot; later reads
      // (the detail) see what the transition queued.
      return refundReads === 1 && options.refundsAfter !== undefined
        ? []
        : (options.refundsAfter ?? []);
    }),
    paymentSummary: vi.fn(async () => ({
      paid_amount: '0.00',
      refunded_amount: '0.00',
      pending_refund_amount: '0.00',
      paid_cod: '0.00',
      paid_wallet: '0.00',
      paid_esewa: '0.00',
      paid_khalti: '0.00',
    })),
  };
  const audit = {
    record: vi.fn(async (_client: unknown, event: Record<string, unknown>) => {
      auditEvents.push(event);
      return true;
    }),
  };
  const db = {
    withTx: vi.fn(async (_actor: string, work: (client: unknown) => Promise<unknown>) => work({})),
  };
  const dispatch = {
    offerReadyOrder: vi.fn(async () => {
      calls.push('dispatch');
      return 2;
    }),
  };
  const service = new StoreOrdersService(
    db as unknown as DbService,
    repo as unknown as StoreOrdersRepository,
    ordersRepo as unknown as OrdersRepository,
    audit as unknown as AuditService,
    dispatch as unknown as DispatchService,
    mockNotifications().service,
  );
  return { service, repo, ordersRepo, auditEvents, calls, dispatch };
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

describe('store order queue + detail', () => {
  it('lists the queue for plain staff, cursor from the last row', async () => {
    const row: StoreOrderSummaryRow = {
      id: ORDER_ID,
      order_number: '100001',
      status: 'pending',
      payment_method: 'cod',
      payment_status: 'pending',
      total: '250.00',
      item_count: 1,
      recipient_name: 'Test Customer',
      placed_at: '2026-12-14T00:00:00.000Z',
      placed_at_cursor: '2026-12-14T00:00:00.000000Z',
      priority: 0,
      scheduled_for: null,
    };
    const { service, repo } = harness({ staffRole: 'staff', queue: [row, row] });
    const page = await service.list(STAFF, STORE_ID, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: ORDER_ID, recipientName: 'Test Customer' });
    expect(page.items[0]).not.toHaveProperty('customerPhone');
    expect(page.nextCursor).not.toBeNull();
    expect(repo.listQueue).toHaveBeenCalledWith(STORE_ID, {
      status: null,
      cursor: null,
      fetchLimit: 2,
    });
  });

  it('detail carries the full customer phone and history actors', async () => {
    const { service } = harness({ staffRole: 'staff' });
    const detail = await service.detail(STAFF, STORE_ID, ORDER_ID);
    expect(detail.customerPhone).toBe('+9779812345678');
    expect(detail.statusHistory[0]?.changedBy).toBe(CUSTOMER.id);
    expect(detail).not.toHaveProperty('deliveryCode');
  });

  it('cross-store and customer callers are refused before any order read', async () => {
    const stranger = harness({ staffRole: null });
    expect((await codeOf(stranger.service.detail(STAFF, STORE_ID, ORDER_ID))).code).toBe(
      'NOT_FOUND',
    );
    const missing = harness({ storeMissing: true });
    expect((await codeOf(missing.service.list(OWNER, STORE_ID, {}))).code).toBe('NOT_FOUND');
    const { service } = harness();
    expect((await codeOf(service.list(CUSTOMER, STORE_ID, {}))).code).toBe('FORBIDDEN');
  });
});

describe('store order transitions', () => {
  it('plain staff accept; the audit row names the decision', async () => {
    const { service, repo, auditEvents } = harness({
      staffRole: 'staff',
      detail: { status: 'accepted' },
    });
    const detail = await service.transition(STAFF, STORE_ID, ORDER_ID, 'accept', undefined);
    expect(detail.status).toBe('accepted');
    expect(repo.transition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fromStatus: 'pending', toStatus: 'accepted', reason: null }),
    );
    expect(auditEvents).toEqual([
      expect.objectContaining({
        action: 'order.accept',
        entityType: 'order',
        entityId: ORDER_ID,
        actorUserId: STAFF.id,
        data: expect.objectContaining({ storeId: STORE_ID, paymentMethod: 'cod' }),
      }),
    ]);
  });

  it('accepting an unpaid online order is ORDER_NOT_PAYABLE; paid wallet accepts', async () => {
    const unpaid = harness({
      locked: {
        status: 'pending',
        payment_method: 'esewa',
        payment_status: 'pending',
        total: '250.00',
      },
    });
    const error = await codeOf(
      unpaid.service.transition(OWNER, STORE_ID, ORDER_ID, 'accept', undefined),
    );
    expect(error.code).toBe('ORDER_NOT_PAYABLE');
    expect(error.params).toMatchObject({ paymentMethod: 'esewa', paymentStatus: 'pending' });
    expect(unpaid.repo.transition).not.toHaveBeenCalled();

    const paid = harness({
      locked: {
        status: 'pending',
        payment_method: 'wallet',
        payment_status: 'paid',
        total: '250.00',
      },
      detail: { status: 'accepted', payment_method: 'wallet', payment_status: 'paid' },
    });
    await expect(
      paid.service.transition(OWNER, STORE_ID, ORDER_ID, 'accept', undefined),
    ).resolves.toMatchObject({ status: 'accepted' });
  });

  it('wrong-status and repeat transitions are INVALID_ORDER_STATE naming both', async () => {
    const { service, repo } = harness({
      locked: {
        status: 'accepted',
        payment_method: 'cod',
        payment_status: 'pending',
        total: '250.00',
      },
    });
    const error = await codeOf(service.transition(OWNER, STORE_ID, ORDER_ID, 'accept', undefined));
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toEqual({ fromStatus: 'accepted', toStatus: 'accepted' });
    const rejectLate = await codeOf(
      service.transition(OWNER, STORE_ID, ORDER_ID, 'reject', { reason: 'too late' }),
    );
    expect(rejectLate.params).toEqual({ fromStatus: 'accepted', toStatus: 'rejected' });
    expect(repo.transition).not.toHaveBeenCalled();
  });

  it('plain staff may not reject; a manager rejects with reason and refund audit', async () => {
    const staff = harness({ staffRole: 'staff' });
    const error = await codeOf(
      staff.service.transition(STAFF, STORE_ID, ORDER_ID, 'reject', { reason: 'no stock' }),
    );
    expect(error.code).toBe('FORBIDDEN');
    expect(staff.repo.transition).not.toHaveBeenCalled();

    const refund: OrderRefundRow = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      payment_id: null,
      return_request_id: null,
      method: 'wallet',
      resolution: null,
      amount: '250.00',
      status: 'pending',
      reason: 'order rejected',
      created_at: '2026-12-14T00:01:00.000Z',
      processed_at: null,
    };
    const manager = harness({
      staffRole: 'manager',
      locked: {
        status: 'pending',
        payment_method: 'wallet',
        payment_status: 'paid',
        total: '250.00',
      },
      detail: { status: 'rejected', cancellation_reason: 'no stock', cancelled_by: MANAGER.id },
      refundsAfter: [refund],
    });
    const detail = await manager.service.transition(MANAGER, STORE_ID, ORDER_ID, 'reject', {
      reason: '  no stock  ',
    });
    expect(detail.status).toBe('rejected');
    expect(manager.repo.transition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toStatus: 'rejected', reason: 'no stock', actorId: MANAGER.id }),
    );
    expect(manager.auditEvents[0]).toMatchObject({
      action: 'order.reject',
      data: expect.objectContaining({ reason: 'no stock', refundQueued: '250.00' }),
    });
  });

  it('ready refuses unweighed lines with the count, then succeeds weighed', async () => {
    const preparing = {
      status: 'preparing',
      payment_method: 'cod',
      payment_status: 'pending',
      total: '250.00',
    };
    const unweighed = harness({
      locked: preparing,
      items: [
        itemRow(),
        itemRow({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', quantity_fulfilled: '1.000' }),
      ],
    });
    const error = await codeOf(
      unweighed.service.transition(OWNER, STORE_ID, ORDER_ID, 'ready', undefined),
    );
    expect(error.code).toBe('ORDER_ITEMS_UNWEIGHED');
    expect(error.params).toEqual({ unweighedCount: 1 });
    expect(unweighed.repo.transition).not.toHaveBeenCalled();
    expect(unweighed.dispatch.offerReadyOrder).not.toHaveBeenCalled();

    const weighed = harness({
      locked: preparing,
      items: [itemRow({ quantity_fulfilled: '2.100' })],
      detail: { status: 'ready_for_pickup', total: '260.00' },
    });
    const detail = await weighed.service.transition(OWNER, STORE_ID, ORDER_ID, 'ready', undefined);
    expect(detail.status).toBe('ready_for_pickup');
    // Ready dispatches synchronously in the same transaction
    // (T6.04), after the transition, with the store caller as
    // the offers' audit actor.
    expect(weighed.calls).toEqual(['transition', 'dispatch']);
    expect(weighed.dispatch.offerReadyOrder).toHaveBeenCalledWith(expect.anything(), ORDER_ID, {
      actorUserId: OWNER.id,
      via: 'ready',
      ip: null,
    });
    expect(weighed.auditEvents[0]).toMatchObject({
      action: 'order.ready',
      data: expect.objectContaining({ total: '260.00', refundQueued: null }),
    });
  });

  it('a foreign order under the store is the 404, transitions included', async () => {
    const { service } = harness({ locked: null });
    expect(
      (await codeOf(service.transition(OWNER, STORE_ID, ORDER_ID, 'accept', undefined))).code,
    ).toBe('NOT_FOUND');
    expect(
      (await codeOf(service.transition(OWNER, STORE_ID, 'nope', 'accept', undefined))).code,
    ).toBe('NOT_FOUND');
  });
});

describe('weighing', () => {
  const preparingCod = {
    status: 'preparing',
    payment_method: 'cod',
    payment_status: 'pending',
    total: '250.00',
  };

  it('COD over-weigh within 5% weighs, stamps the adjustment, audits before/after', async () => {
    const { service, repo, auditEvents, calls } = harness({
      staffRole: 'staff',
      locked: preparingCod,
      totalAfterWeigh: '260.00',
      detail: { status: 'preparing', total: '260.00' },
    });
    const detail = await service.weigh(STAFF, STORE_ID, ORDER_ID, ITEM_ID, {
      quantityFulfilled: '2.100',
    });
    expect(detail.total).toBe('260.00');
    expect(repo.weighItem).toHaveBeenCalledWith(expect.anything(), ORDER_ID, ITEM_ID, '2.100');
    expect(calls).toContain('markTotalAdjusted');
    expect(auditEvents[0]).toMatchObject({
      action: 'order.weigh',
      data: expect.objectContaining({
        itemId: ITEM_ID,
        quantity: '2.000',
        quantityFulfilledBefore: null,
        quantityFulfilled: '2.100',
        totalBefore: '250.00',
        totalAfter: '260.00',
      }),
    });
  });

  it('COD beyond 5% and any prepaid excess are WEIGHT_TOLERANCE_EXCEEDED with bounds', async () => {
    const cod = harness({ locked: preparingCod });
    const codError = await codeOf(
      cod.service.weigh(OWNER, STORE_ID, ORDER_ID, ITEM_ID, { quantityFulfilled: '2.101' }),
    );
    expect(codError.code).toBe('WEIGHT_TOLERANCE_EXCEEDED');
    expect(codError.params).toEqual({
      quantity: '2.000',
      quantityFulfilled: '2.101',
      tolerancePct: '5.000',
    });
    expect(cod.repo.weighItem).not.toHaveBeenCalled();

    const prepaid = harness({
      locked: { ...preparingCod, payment_method: 'wallet', payment_status: 'paid' },
    });
    const prepaidError = await codeOf(
      prepaid.service.weigh(OWNER, STORE_ID, ORDER_ID, ITEM_ID, { quantityFulfilled: '2.001' }),
    );
    expect(prepaidError.code).toBe('WEIGHT_TOLERANCE_EXCEEDED');
    expect(prepaidError.params).toMatchObject({ tolerancePct: '0.000' });
    // The setting is not even read for prepaid: tolerance is 0 by rule.
    expect(prepaid.repo.weightToleranceSetting).not.toHaveBeenCalled();
  });

  it('under-weighing (zero included) always weighs; unchanged total stamps nothing', async () => {
    const { service, calls } = harness({
      locked: preparingCod,
      totalAfterWeigh: '250.00',
      detail: { status: 'preparing' },
    });
    await service.weigh(OWNER, STORE_ID, ORDER_ID, ITEM_ID, { quantityFulfilled: '0' });
    expect(calls).toContain('weighItem');
    expect(calls).not.toContain('markTotalAdjusted');
  });

  it('weighing outside preparing is INVALID_ORDER_STATE; a foreign line is 404', async () => {
    const accepted = harness({
      locked: {
        status: 'accepted',
        payment_method: 'cod',
        payment_status: 'pending',
        total: '250.00',
      },
    });
    const error = await codeOf(
      accepted.service.weigh(OWNER, STORE_ID, ORDER_ID, ITEM_ID, { quantityFulfilled: '2' }),
    );
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toEqual({ fromStatus: 'accepted', requiredStatus: 'preparing' });

    const foreign = harness({ locked: preparingCod });
    foreign.repo.findItem.mockResolvedValueOnce(null);
    expect(
      (
        await codeOf(
          foreign.service.weigh(OWNER, STORE_ID, ORDER_ID, ITEM_ID, { quantityFulfilled: '2' }),
        )
      ).code,
    ).toBe('NOT_FOUND');
  });
});
