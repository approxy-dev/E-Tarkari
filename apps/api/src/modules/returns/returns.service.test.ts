import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import type { DbService } from '../../db/db.service.js';
import type { UploadsService } from '../uploads/uploads.service.js';
import type {
  ClaimableItemRow,
  ClaimLineRow,
  ClaimOrderRow,
  ReturnRow,
  ReturnsRepository,
} from './returns.repository.js';
import { ReturnsService } from './returns.service.js';

/**
 * Return decisions against fakes (T5.06): claim eligibility with
 * params (undelivered, window, policy, cumulative quantity),
 * foreign-photo refusal, the staff/manager split, status
 * conflicts, and completion settlement (refund row amount,
 * replacement order, zero-amount no-row). The e2e suite proves
 * the same against real PostgreSQL, including the guard, the
 * refund cap and the wallet credit.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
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
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RETURN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const STORE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const UPLOAD_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

function claimOrder(overrides: Partial<ClaimOrderRow> = {}): ClaimOrderRow {
  return {
    id: ORDER_ID,
    order_number: '1042',
    store_id: STORE_ID,
    status: 'delivered',
    delivered_at: new Date(),
    subtotal: '240.00',
    discount_total: '24.00',
    ...overrides,
  };
}

function claimable(overrides: Partial<ClaimableItemRow> = {}): ClaimableItemRow {
  return {
    id: ITEM_ID,
    variant_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    product_id: '99999999-9999-4999-8999-999999999999',
    product_name_en: 'Tomato',
    quantity_fulfilled: '2.000',
    line_total: '200.00',
    is_returnable: true,
    is_refundable: true,
    return_window_hours: 24,
    already_claimed: '0.000',
    ...overrides,
  };
}

function returnRow(overrides: Partial<ReturnRow> = {}): ReturnRow {
  return {
    id: RETURN_ID,
    order_id: ORDER_ID,
    order_number: '1042',
    store_id: STORE_ID,
    customer_id: CUSTOMER.id,
    customer_full_name: 'Test Customer',
    customer_phone: '+9779800000000',
    status: 'requested',
    reason: 'not_fresh',
    description: null,
    resolution: 'refund',
    subtotal: '240.00',
    discount_total: '24.00',
    refund_id: null,
    replacement_order_id: null,
    replacement_order_number: null,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: '2026-12-14T00:00:00.000Z',
    updated_at: '2026-12-14T00:00:00.000Z',
    created_at_cursor: '2026-12-14T00:00:00.000000Z',
    item_count: 1,
    photo_count: 0,
    delivery_address_id: null,
    recipient_name: 'Test Customer',
    recipient_phone: '+9779800000000',
    delivery_address_text: 'Main Road',
    latitude: 28.687,
    longitude: 80.589,
    delivery_instructions: null,
    ...overrides,
  };
}

function claimLine(overrides: Partial<ClaimLineRow> = {}): ClaimLineRow {
  return {
    return_request_id: RETURN_ID,
    order_item_id: ITEM_ID,
    variant_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    product_id: '99999999-9999-4999-8999-999999999999',
    product_name_en: 'Tomato',
    product_name_ne: 'गोलभेँडा',
    variant_name_en: 'Per kg',
    variant_name_ne: 'प्रति केजी',
    unit: 'kg',
    quantity: '1.000',
    quantity_fulfilled: '2.000',
    unit_price: '100.00',
    line_total: '200.00',
    ...overrides,
  };
}

function harness() {
  const state = { row: returnRow() };
  const repo = {
    lockOwnedOrder: vi.fn(async (): Promise<ClaimOrderRow | null> => claimOrder()),
    claimableItems: vi.fn(async (): Promise<ClaimableItemRow[]> => [claimable()]),
    insertReturn: vi.fn(async () => RETURN_ID),
    insertReturnItems: vi.fn(async () => undefined),
    insertReturnPhotos: vi.fn(async () => undefined),
    listCustomer: vi.fn(async (): Promise<ReturnRow[]> => [state.row]),
    listStore: vi.fn(async (): Promise<ReturnRow[]> => [state.row]),
    findForCustomer: vi.fn(async (): Promise<ReturnRow | null> => state.row),
    findForStore: vi.fn(async (): Promise<ReturnRow | null> => state.row),
    lockForStore: vi.fn(async (): Promise<ReturnRow | null> => state.row),
    claimLines: vi.fn(async (): Promise<ClaimLineRow[]> => [claimLine()]),
    photos: vi.fn(async (): Promise<Array<{ upload_id: string | null }>> => []),
    findStore: vi.fn(async () => ({ id: STORE_ID, owner_id: OWNER.id, staff_role: null })),
    findStoreTx: vi.fn(async () => ({
      id: STORE_ID,
      owner_id: OWNER.id,
      staff_role: 'staff' as const,
    })),
    reviewTransition: vi.fn(async () => true),
    statusTransition: vi.fn(async () => true),
    insertRefund: vi.fn(async () => 'refund-1'),
    insertReplacementOrder: vi.fn(async () => undefined),
    insertReplacementItems: vi.fn(async () => undefined),
  };
  const uploads = {
    assertOwnedConfirmedUploadById: vi.fn(async () => ({
      id: UPLOAD_ID,
      storage_key: `return_photo/${UPLOAD_ID}.png`,
    })),
  };
  const audit = { record: vi.fn(async () => true) };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: object) => Promise<unknown>) => fn({})),
  };
  const service = new ReturnsService(
    db as unknown as DbService,
    repo as unknown as ReturnsRepository,
    uploads as unknown as UploadsService,
    audit as unknown as AuditService,
    mockNotifications().service,
  );
  return { service, repo, uploads, audit, state };
}

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to throw');
}

const claimBody = {
  items: [{ orderItemId: ITEM_ID, quantity: '1' }],
  reason: 'not_fresh' as const,
  resolution: 'refund' as const,
  photoUploadIds: [] as string[],
};

describe('ReturnsService.create', () => {
  it('claims with the coupon-allocated amount and audits return.request', async () => {
    const { service, repo, audit } = harness();
    const detail = await service.create(CUSTOMER, ORDER_ID, claimBody);
    // Half of the 200 line, coupon 10% allocated: 90.00.
    expect(detail.amount).toBe('90.00');
    expect(detail.status).toBe('requested');
    expect(repo.insertReturnItems).toHaveBeenCalledWith(expect.anything(), RETURN_ID, [
      { orderItemId: ITEM_ID, quantity: '1.000' },
    ]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'return.request', entityType: 'return' }),
    );
  });

  it('refuses an undelivered order, a closed window, and a foreign item', async () => {
    const undelivered = harness();
    undelivered.repo.lockOwnedOrder.mockResolvedValue(
      claimOrder({ status: 'picked_up', delivered_at: null }),
    );
    const e1 = await errorOf(undelivered.service.create(CUSTOMER, ORDER_ID, claimBody));
    expect(e1.code).toBe('RETURN_NOT_ELIGIBLE');
    expect(e1.params).toMatchObject({ reason: 'order_not_delivered' });

    const window = harness();
    window.repo.lockOwnedOrder.mockResolvedValue(
      claimOrder({ delivered_at: new Date(Date.now() - 25 * 3_600_000) }),
    );
    const e2 = await errorOf(window.service.create(CUSTOMER, ORDER_ID, claimBody));
    expect(e2.params).toMatchObject({ reason: 'claim_window_closed', returnWindowHours: 24 });

    const foreign = harness();
    foreign.repo.claimableItems.mockResolvedValue([]);
    const e3 = await errorOf(foreign.service.create(CUSTOMER, ORDER_ID, claimBody));
    expect(e3.params).toMatchObject({ reason: 'item_not_in_order' });
  });

  it('refuses cumulative over-quantity and a policy-ineligible resolution', async () => {
    const over = harness();
    over.repo.claimableItems.mockResolvedValue([claimable({ already_claimed: '1.500' })]);
    const e1 = await errorOf(over.service.create(CUSTOMER, ORDER_ID, claimBody));
    expect(e1.code).toBe('RETURN_NOT_ELIGIBLE');
    expect(e1.params).toMatchObject({
      reason: 'quantity_exceeds_purchased',
      claimedQuantity: '2.500',
      purchasedQuantity: '2.000',
    });

    const policy = harness();
    policy.repo.claimableItems.mockResolvedValue([claimable({ is_refundable: false })]);
    const e2 = await errorOf(policy.service.create(CUSTOMER, ORDER_ID, claimBody));
    expect(e2.params).toMatchObject({ reason: 'item_not_eligible', resolution: 'refund' });
    // The same item admits replacement (returnable).
    const ok = await policy.service.create(CUSTOMER, ORDER_ID, {
      ...claimBody,
      resolution: 'replacement',
    });
    expect(ok.status).toBe('requested');
  });

  it('refuses duplicate lines, zero quantity, and a foreign photo', async () => {
    const { service, uploads } = harness();
    const dup = await errorOf(
      service.create(CUSTOMER, ORDER_ID, {
        ...claimBody,
        items: [
          { orderItemId: ITEM_ID, quantity: '1' },
          { orderItemId: ITEM_ID, quantity: '0.5' },
        ],
      }),
    );
    expect(dup.code).toBe('VALIDATION_ERROR');
    const zero = await errorOf(
      service.create(CUSTOMER, ORDER_ID, {
        ...claimBody,
        items: [{ orderItemId: ITEM_ID, quantity: '0' }],
      }),
    );
    expect(zero.code).toBe('VALIDATION_ERROR');

    uploads.assertOwnedConfirmedUploadById.mockRejectedValue(
      Errors.validation([{ field: 'photoUploadIds', rule: 'not_owned_confirmed_upload' }]),
    );
    const photo = await errorOf(
      service.create(CUSTOMER, ORDER_ID, { ...claimBody, photoUploadIds: [UPLOAD_ID] }),
    );
    expect(photo.code).toBe('VALIDATION_ERROR');
  });

  it('another customer’s order is the 404; non-customers are forbidden', async () => {
    const { service, repo } = harness();
    repo.lockOwnedOrder.mockResolvedValue(null);
    expect((await errorOf(service.create(CUSTOMER, ORDER_ID, claimBody))).code).toBe('NOT_FOUND');
    expect((await errorOf(service.create(OWNER, ORDER_ID, claimBody))).code).toBe('FORBIDDEN');
  });
});

describe('ReturnsService.transition', () => {
  it('approve stamps the review and audits; a repeat conflicts', async () => {
    const { service, repo, audit, state } = harness();
    const detail = await service.transition(OWNER, STORE_ID, RETURN_ID, 'approve', {
      note: 'photo is clear',
    });
    expect(detail.id).toBe(RETURN_ID);
    expect(repo.reviewTransition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toStatus: 'approved', reviewNote: 'photo is clear' }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'return.approve' }),
    );

    state.row = returnRow({ status: 'approved' });
    const repeat = await errorOf(service.transition(OWNER, STORE_ID, RETURN_ID, 'approve', {}));
    expect(repeat.code).toBe('RETURN_STATUS_CONFLICT');
    expect(repeat.params).toMatchObject({ fromStatus: 'approved', toStatus: 'approved' });
  });

  it('plain staff work the walk but never decide', async () => {
    const { service, state } = harness();
    state.row = returnRow({ status: 'approved' });
    const received = await service.transition(STAFF, STORE_ID, RETURN_ID, 'receive', undefined);
    expect(received.id).toBe(RETURN_ID);
    const refused = await errorOf(
      service.transition(STAFF, STORE_ID, RETURN_ID, 'complete', undefined),
    );
    expect(refused.code).toBe('FORBIDDEN');
  });

  it('complete queues the refund at the claimed amount', async () => {
    const { service, repo, state } = harness();
    state.row = returnRow({ status: 'received', resolution: 'store_credit' });
    await service.transition(OWNER, STORE_ID, RETURN_ID, 'complete', undefined);
    expect(repo.insertRefund).toHaveBeenCalledWith(expect.anything(), {
      orderId: ORDER_ID,
      returnId: RETURN_ID,
      amount: '90.00',
      reason: 'return store credit',
    });
    expect(repo.statusTransition).toHaveBeenCalledWith(
      expect.anything(),
      RETURN_ID,
      ['approved', 'pickup_scheduled', 'received'],
      'completed',
    );
  });

  it('complete with a zero amount writes no refund row', async () => {
    const { service, repo, state } = harness();
    state.row = returnRow({ status: 'approved', subtotal: '0.00', discount_total: '0.00' });
    await service.transition(OWNER, STORE_ID, RETURN_ID, 'complete', undefined);
    expect(repo.insertRefund).not.toHaveBeenCalled();
    expect(repo.statusTransition).toHaveBeenCalled();
  });

  it('complete replacement creates the zero-total order with the note link', async () => {
    const { service, repo, state } = harness();
    state.row = returnRow({ status: 'approved', resolution: 'replacement' });
    await service.transition(OWNER, STORE_ID, RETURN_ID, 'complete', undefined);
    expect(repo.insertRefund).not.toHaveBeenCalled();
    expect(repo.insertReplacementOrder).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        returnId: RETURN_ID,
        storeId: STORE_ID,
        customerId: CUSTOMER.id,
        deliveryInstructions: `Replacement for return ${RETURN_ID} (original order #1042)`,
      }),
    );
    expect(repo.insertReplacementItems).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      [{ variantId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', quantity: '1.000' }],
    );
  });

  it('complete from requested conflicts and settles nothing', async () => {
    const { service, repo } = harness();
    const error = await errorOf(
      service.transition(OWNER, STORE_ID, RETURN_ID, 'complete', undefined),
    );
    expect(error.code).toBe('RETURN_STATUS_CONFLICT');
    expect(repo.insertRefund).not.toHaveBeenCalled();
    expect(repo.insertReplacementOrder).not.toHaveBeenCalled();
  });
});
