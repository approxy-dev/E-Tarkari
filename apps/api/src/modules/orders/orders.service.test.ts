import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { AppConfig } from '../../config/config.module.js';
import type { DbService } from '../../db/db.service.js';
import type { PlaceOrderRequest } from '../../openapi/schemas/orders.schema.js';
import type {
  CheckoutRepository,
  QuoteLineRow,
  StoreQuoteRow,
} from '../checkout/checkout.repository.js';
import type { CartService } from '../cart/cart.service.js';
import type { OfferDiscountService } from '../offers/offer-discount.service.js';
import type { OfferEvaluation } from '../offers/offer-discount.rules.js';
import type {
  AddressSnapshotRow,
  LockedCustomerRow,
  OrderDetailRow,
  OrderHistoryRow,
  OrderRefundRow,
  OrderSummaryRow,
  OrdersRepository,
  PaymentSummaryRow,
  PlacedOrderItemRow,
  ReorderLineRow,
  ReorderSourceRow,
  PlacedOrderRow,
} from './orders.repository.js';
import { deliveryCodeHash } from './orders.rules.js';
import { OrdersService } from './orders.service.js';

/**
 * Placement decisions against fakes (T4.07): idempotent replay and
 * conflict, verdicts thrown in quote order, COD/wallet/eSewa
 * payment handling, discount-before-insert, cart conversion and
 * the audit row. The e2e suite proves the same against real
 * PostgreSQL, including reservation, oversell and double-submit.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_STORE_ID = '44444444-4444-4444-8444-444444444445';
const PRODUCT_ID = '55555555-5555-4555-8555-555555555555';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const CART_ID = '77777777-7777-4777-8777-777777777777';
const ADDRESS_ID = '88888888-8888-4888-8888-888888888888';
const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const KEY = 'checkout-key-0001';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long';

const BODY: PlaceOrderRequest = {
  storeId: STORE_ID,
  items: [{ variantId: VARIANT_ID, quantity: '2' }],
  addressId: ADDRESS_ID,
  paymentMethod: 'cod',
};

function storeRow(overrides: Partial<StoreQuoteRow> = {}): StoreQuoteRow {
  return {
    store_id: STORE_ID,
    open_now: true,
    free_delivery_above: null,
    serviceable: true,
    distance_m: '812.4',
    fee: '50.00',
    min_order: '200.00',
    reason: null,
    zone_covers: false,
    ...overrides,
  };
}

function lineRow(overrides: Partial<QuoteLineRow> = {}): QuoteLineRow {
  return {
    id: '66666666-6666-4666-8666-666666666667',
    variant_id: VARIANT_ID,
    product_id: PRODUCT_ID,
    store_id: STORE_ID,
    product_name_en: 'Tomato',
    product_name_ne: 'गोलभेडा',
    variant_name_en: 'Per kg',
    variant_name_ne: 'प्रति केजी',
    unit: 'kg',
    price: '100.00',
    deal_id: null,
    deal_price: null,
    deal_ends_at: null,
    deal_remaining: null,
    quantity: null,
    is_live: true,
    allow_fractional: true,
    min_order_qty: '0.500',
    qty_step: '0.250',
    max_order_qty: null,
    available_units: '10.25',
    category_ancestor_ids: [],
    ...overrides,
  };
}

function placedRow(overrides: Partial<PlacedOrderRow> = {}): PlacedOrderRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    delivery_address_id: ADDRESS_ID,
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
    delivery_instructions: null,
    scheduled_for_ms: null,
    scheduled_for: null,
    placed_at: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function placedItem(overrides: Partial<PlacedOrderItemRow> = {}): PlacedOrderItemRow {
  return {
    id: '66666666-6666-4666-8666-666666666667',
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

function evaluation(overrides: Partial<OfferEvaluation> = {}): OfferEvaluation {
  return {
    offer: {
      id: '99999999-9999-4999-8999-999999999998',
      scope: 'store',
      storeId: STORE_ID,
      code: 'FEST50',
      titleEn: 'Festival',
      titleNe: 'चाड',
      discountType: 'fixed_amount',
      discountValue: '50.00',
      maxDiscountAmount: null,
      minOrderAmount: '0.00',
      appliesTo: 'all_products',
      targetProductIds: [],
      targetCategoryIds: [],
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 3600_000),
      usageLimitTotal: null,
      usageLimitPerUser: 1,
      usedCount: 0,
      firstOrderOnly: false,
      approval: 'approved',
      isActive: true,
      userRedemptionCount: 0,
    },
    applied: true,
    rejectionCode: null,
    generic: false,
    eligibleSubtotalPaisa: 20000n,
    discountPaisa: 5000n,
    deliveryDiscountPaisa: 0n,
    ...overrides,
  };
}

function summaryRow(overrides: Partial<OrderSummaryRow> = {}): OrderSummaryRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    status: 'pending',
    payment_method: 'cod',
    payment_status: 'pending',
    total: '250.00',
    item_count: 1,
    placed_at: '2026-12-14T00:00:00.000Z',
    placed_at_cursor: '2026-12-14T00:00:00.000000Z',
    scheduled_for: null,
    store_id: STORE_ID,
    store_slug: 'test-store',
    store_name_en: 'Test Store',
    store_name_ne: 'परीक्षण पसल',
    store_logo_url: null,
    store_phone: '+9779812345678',
    ...overrides,
  };
}

function detailRow(overrides: Partial<OrderDetailRow> = {}): OrderDetailRow {
  return {
    ...summaryRow(),
    delivery_address_id: ADDRESS_ID,
    subtotal: '200.00',
    discount_total: '0.00',
    delivery_fee: '50.00',
    delivery_discount: '0.00',
    tax_total: '0.00',
    packaging_fee: '0.00',
    offer_id: null,
    offer_code: null,
    recipient_name: 'Test User',
    recipient_phone: '+9779812345678',
    delivery_address_text: 'Main Road, Kathmandu',
    latitude: 28.687,
    longitude: 80.589,
    delivery_instructions: null,
    delivery_distance_m: 812,
    cancellation_reason: null,
    accepted_at: null,
    ready_at: null,
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    updated_at: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function paymentSummaryRow(overrides: Partial<PaymentSummaryRow> = {}): PaymentSummaryRow {
  return {
    paid_amount: '0.00',
    refunded_amount: '0.00',
    pending_refund_amount: '0.00',
    paid_cod: '0.00',
    paid_wallet: '0.00',
    paid_esewa: '0.00',
    paid_khalti: '0.00',
    ...overrides,
  };
}

function reorderLine(overrides: Partial<ReorderLineRow> = {}): ReorderLineRow {
  return {
    variant_id: VARIANT_ID,
    product_name_en: 'Tomato',
    product_name_ne: 'गोलभेडा',
    variant_name_en: 'Per kg',
    variant_name_ne: 'प्रति केजी',
    unit: 'kg',
    quantity: '2.000',
    unit_price: '90.00',
    current_unit_price: '100.00',
    store_live: true,
    is_live: true,
    variant_store_matches: true,
    allow_fractional: true,
    min_order_qty: '0.500',
    qty_step: '0.250',
    max_order_qty: null,
    available_units: '10.25',
    ...overrides,
  };
}

function reorderSource(overrides: Partial<ReorderSourceRow> = {}): ReorderSourceRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: STORE_ID,
    status: 'delivered',
    replacement_return_id: null,
    lines: [reorderLine()],
    ...overrides,
  };
}

interface BuildOptions {
  summaries?: OrderSummaryRow[];
  detail?: OrderDetailRow | null;
  history?: OrderHistoryRow[];
  refundRows?: OrderRefundRow[];
  lockedOrder?: { status: string; payment_method: string; total: string } | null;
  cancelUpdated?: number;
  customer?: LockedCustomerRow | null;
  existing?: PlacedOrderRow | null;
  existingItems?: PlacedOrderItemRow[];
  address?: AddressSnapshotRow | null;
  store?: StoreQuoteRow | null;
  lines?: QuoteLineRow[];
  cart?: { store_id: string; status: string } | null;
  codEnabled?: boolean;
  maintenanceMode?: boolean;
  walletBalance?: string;
  outcome?: { evaluation: OfferEvaluation | null; requestedCode: string | null };
  placed?: PlacedOrderRow;
  paymentSummary?: PaymentSummaryRow;
  reorderSource?: ReorderSourceRow | null;
  replacedCartId?: string | null;
  existingCartItems?: number;
}

function build(options: BuildOptions = {}) {
  const calls: string[] = [];
  const repo = {
    lockCustomer: vi.fn(async (): Promise<LockedCustomerRow | null> =>
      options.customer === undefined
        ? { status: 'active', full_name: 'Test User', phone: '+9779812345678', deleted_at: null }
        : options.customer,
    ),
    findByIdempotencyKey: vi.fn(async () => options.existing ?? null),
    findOrder: vi.fn(async () => options.placed ?? placedRow()),
    orderItems: vi.fn(async () => options.existingItems ?? [placedItem()]),
    findOwnedAddress: vi.fn(async (): Promise<AddressSnapshotRow | null> =>
      options.address === undefined
        ? {
            recipient_name: null,
            recipient_phone: null,
            address_text: 'Main Road, Kathmandu',
            latitude: 28.687,
            longitude: 80.589,
          }
        : options.address,
    ),
    codEnabled: vi.fn(async () => options.codEnabled ?? true),
    maintenanceMode: vi.fn(async () => options.maintenanceMode ?? false),
    walletBalance: vi.fn(async () => options.walletBalance ?? '0.00'),
    insertOrder: vi.fn(async () => {
      calls.push('insertOrder');
    }),
    insertItems: vi.fn(async () => {
      calls.push('insertItems');
    }),
    insertRedemption: vi.fn(async () => {
      calls.push('insertRedemption');
    }),
    debitWallet: vi.fn(async () => {
      calls.push('debitWallet');
    }),
    convertCart: vi.fn(async () => {
      calls.push('convertCart');
      return 1;
    }),
    listOrders: vi.fn(async () => options.summaries ?? [summaryRow()]),
    findOwnedOrderDetail: vi.fn(async (): Promise<OrderDetailRow | null> =>
      options.detail === undefined ? detailRow() : options.detail,
    ),
    statusHistory: vi.fn(
      async (): Promise<OrderHistoryRow[]> =>
        options.history ?? [
          { from_status: null, to_status: 'pending', at: '2026-12-14T00:00:00.000Z' },
        ],
    ),
    refunds: vi.fn(async (): Promise<OrderRefundRow[]> => options.refundRows ?? []),
    paymentSummary: vi.fn(
      async (): Promise<PaymentSummaryRow> => options.paymentSummary ?? paymentSummaryRow(),
    ),
    findOwnedReorderSource: vi.fn(async (): Promise<ReorderSourceRow | null> =>
      options.reorderSource === undefined ? reorderSource() : options.reorderSource,
    ),
    lockOwnedOrder: vi.fn(async () =>
      options.lockedOrder === undefined
        ? { status: 'pending', payment_method: 'cod', total: '250.00' }
        : options.lockedOrder,
    ),
    cancelOrder: vi.fn(async () => {
      calls.push('cancelOrder');
      return options.cancelUpdated ?? 1;
    }),
  };
  const checkoutRepo = {
    storeQuote: vi.fn(async () => (options.store === undefined ? storeRow() : options.store)),
    findOwnedCart: vi.fn(async () =>
      options.cart === undefined ? { store_id: STORE_ID, status: 'active' } : options.cart,
    ),
    cartLines: vi.fn(async () =>
      (options.lines ?? [lineRow()]).map((row) => ({ ...row, quantity: '2.000' })),
    ),
    variantLines: vi.fn(async () => options.lines ?? [lineRow()]),
  };
  const discounts = {
    evaluate: vi.fn(async () => {
      calls.push('evaluate');
      return options.outcome ?? { evaluation: null, requestedCode: null };
    }),
  };
  const cart = {
    replaceWithReorderLines: vi.fn(
      async (
        _client: unknown,
        _customerId: string,
        storeId: string,
        lines: readonly { variantId: string; quantity: string; unitPriceAtAdd: string }[],
      ) => {
        calls.push('replaceCart');
        return {
          cart: {
            cart: {
              id: CART_ID,
              storeId,
              status: 'active' as const,
              createdAt: '2026-12-14T00:00:00.000Z',
              updatedAt: '2026-12-14T00:00:00.000Z',
            },
            storeId,
            items: lines.map((line) => ({
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              variantId: line.variantId,
              quantity: line.quantity,
              unitPriceAtAdd: line.unitPriceAtAdd,
              priceChanged: line.unitPriceAtAdd !== '100.00',
            })),
            subtotal: '200.00',
            itemCount: lines.length,
          },
          replacedCartId: options.replacedCartId === undefined ? null : options.replacedCartId,
        };
      },
    ),
    currentEnvelope: vi.fn(async (_client: unknown, _customerId: string, storeId: string) => ({
      cart:
        (options.existingCartItems ?? 0) > 0
          ? {
              id: CART_ID,
              storeId,
              status: 'active' as const,
              createdAt: '2026-12-14T00:00:00.000Z',
              updatedAt: '2026-12-14T00:00:00.000Z',
            }
          : null,
      storeId,
      items: [],
      subtotal: '0.00',
      itemCount: options.existingCartItems ?? 0,
    })),
  };
  const audit = { record: vi.fn(async () => true) };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: object) => Promise<unknown>) => fn({})),
  };
  const config = { requireSecret: vi.fn(() => HMAC_KEY) };
  const service = new OrdersService(
    db as unknown as DbService,
    repo as unknown as OrdersRepository,
    checkoutRepo as unknown as CheckoutRepository,
    discounts as unknown as OfferDiscountService,
    cart as unknown as CartService,
    audit as unknown as AuditService,
    config as unknown as AppConfig,
    mockNotifications().service,
  );
  return { service, repo, checkoutRepo, discounts, cart, audit, calls };
}

async function codeOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected placement to throw');
}

describe('order placement', () => {
  it('places a COD order: snapshot fallback, hashed code returned once, audit row', async () => {
    const { service, repo, audit, calls } = build();
    const result = await service.place(CUSTOMER, BODY, KEY, { ip: '198.51.100.1' });

    expect(result.replayed).toBe(false);
    expect(result.order).toMatchObject({
      id: ORDER_ID,
      orderNumber: '100001',
      status: 'pending',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      subtotal: '200.00',
      deliveryFee: '50.00',
      total: '250.00',
      offerId: null,
    });
    expect(result.order.deliveryCode).toMatch(/^\d{4}$/);
    expect(result.order.items).toHaveLength(1);

    const inserted = repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    // Address recipient unset: the account's name/phone snapshot.
    expect(inserted.recipientName).toBe('Test User');
    expect(inserted.recipientPhone).toBe('+9779812345678');
    expect(inserted.idempotencyKey).toBe(KEY);
    // Only the HMAC is stored, bound to the generated order id.
    expect(inserted.deliveryCodeHash).toBe(
      deliveryCodeHash(HMAC_KEY, inserted.id as string, result.order.deliveryCode!),
    );
    expect(repo.insertItems).toHaveBeenCalledWith(expect.anything(), inserted.id, [
      { variantId: VARIANT_ID, quantity: '2.000' },
    ]);
    expect(repo.insertRedemption).not.toHaveBeenCalled();
    expect(repo.debitWallet).not.toHaveBeenCalled();
    expect(repo.convertCart).not.toHaveBeenCalled();
    // Discount judged before the order row exists (first-order rule).
    expect(calls.indexOf('evaluate')).toBeLessThan(calls.indexOf('insertOrder'));
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'order.place', entityType: 'order' }),
    );
    const auditData = (audit.record.mock.calls[0]![1] as { data: Record<string, unknown> }).data;
    expect(JSON.stringify(auditData)).not.toContain(result.order.deliveryCode);
    expect(JSON.stringify(auditData)).not.toContain(KEY);
  });

  it('places from a cart and converts it', async () => {
    const { service, repo } = build();
    const result = await service.place(
      CUSTOMER,
      { storeId: STORE_ID, cartId: CART_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' },
      KEY,
    );
    expect(result.replayed).toBe(false);
    expect(repo.convertCart).toHaveBeenCalledWith(expect.anything(), CART_ID);
  });

  it('replays the same key and order without writing again', async () => {
    const { service, repo, audit } = build({ existing: placedRow() });
    // Quantity spelling differs; the order is the same.
    const result = await service.place(
      CUSTOMER,
      { ...BODY, items: [{ variantId: VARIANT_ID, quantity: '2.000' }] },
      KEY,
    );
    expect(result.replayed).toBe(true);
    expect(result.order.id).toBe(ORDER_ID);
    expect(result.order.deliveryCode).toBeNull();
    expect(repo.insertOrder).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('replays even when the store has since closed and the schedule passed', async () => {
    const scheduled = new Date(Date.now() - 3600_000);
    const { service } = build({
      existing: placedRow({
        scheduled_for_ms: String(scheduled.getTime()),
        scheduled_for: scheduled.toISOString(),
      }),
      store: storeRow({ open_now: false }),
    });
    const result = await service.place(
      CUSTOMER,
      { ...BODY, scheduledFor: scheduled.toISOString() },
      KEY,
    );
    expect(result.replayed).toBe(true);
  });

  it('refuses the same key with a different order as a conflict', async () => {
    for (const body of [
      { ...BODY, paymentMethod: 'wallet' as const },
      { ...BODY, items: [{ variantId: VARIANT_ID, quantity: '3' }] },
      { ...BODY, offerCode: 'FEST50' },
      { ...BODY, deliveryInstructions: 'Ring twice' },
    ]) {
      const { service, repo } = build({ existing: placedRow() });
      const error = await codeOf(service.place(CUSTOMER, body, KEY));
      expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(error.statusCode).toBe(409);
      expect(repo.insertOrder).not.toHaveBeenCalled();
    }
  });

  it('requires the key and the customer role before any read', async () => {
    const { service, repo } = build();
    expect((await codeOf(service.place(CUSTOMER, BODY, undefined))).code).toBe('VALIDATION_ERROR');
    expect((await codeOf(service.place(CUSTOMER, BODY, 'short'))).code).toBe('VALIDATION_ERROR');
    const rider: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };
    expect((await codeOf(service.place(rider, BODY, KEY))).code).toBe('FORBIDDEN');
    expect(repo.lockCustomer).not.toHaveBeenCalled();
  });

  it('rejects a suspended customer and a deleted account distinctly', async () => {
    const suspended = build({
      customer: { status: 'suspended', full_name: 'T', phone: '+9779812345678', deleted_at: null },
    });
    expect((await codeOf(suspended.service.place(CUSTOMER, BODY, KEY))).code).toBe(
      'ACCOUNT_UNAVAILABLE',
    );
    const deleted = build({
      customer: {
        status: 'deleted',
        full_name: 'T',
        phone: '+9779812345678',
        deleted_at: new Date(),
      },
    });
    expect((await codeOf(deleted.service.place(CUSTOMER, BODY, KEY))).code).toBe('UNAUTHORIZED');
    const gone = build({ customer: null });
    expect((await codeOf(gone.service.place(CUSTOMER, BODY, KEY))).code).toBe('UNAUTHORIZED');
  });

  it('answers maintenance 503, eSewa/Khalti 501 and switched-off COD 422, writing nothing', async () => {
    const maintenance = build({ maintenanceMode: true });
    const maintenanceError = await codeOf(maintenance.service.place(CUSTOMER, BODY, KEY));
    expect(maintenanceError.code).toBe('MAINTENANCE_MODE');
    expect(maintenanceError.statusCode).toBe(503);
    expect(maintenance.repo.insertOrder).not.toHaveBeenCalled();
    for (const paymentMethod of ['esewa', 'khalti'] as const) {
      const { service, repo } = build();
      const error = await codeOf(service.place(CUSTOMER, { ...BODY, paymentMethod }, KEY));
      expect(error.code).toBe('NOT_IMPLEMENTED');
      expect(error.statusCode).toBe(501);
      expect(repo.insertOrder).not.toHaveBeenCalled();
    }
    const { service, repo } = build({ codEnabled: false });
    const error = await codeOf(service.place(CUSTOMER, BODY, KEY));
    expect(error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    expect(error.params).toEqual({ paymentMethod: 'cod' });
    expect(repo.insertOrder).not.toHaveBeenCalled();
    // Wallet is unaffected by the COD switch.
    const wallet = build({ codEnabled: false, walletBalance: '1000.00' });
    await expect(
      wallet.service.place(CUSTOMER, { ...BODY, paymentMethod: 'wallet' }, KEY),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('judges the scheduled window and passes the schedule through', async () => {
    const { service } = build();
    const soon = new Date(Date.now() + 10 * 60_000).toISOString();
    const error = await codeOf(service.place(CUSTOMER, { ...BODY, scheduledFor: soon }, KEY));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.params?.fields).toEqual([
      { field: 'scheduledFor', rule: 'scheduled_for_too_soon' },
    ]);
    const far = new Date(Date.now() + 8 * 24 * 3600_000).toISOString();
    expect(
      (await codeOf(service.place(CUSTOMER, { ...BODY, scheduledFor: far }, KEY))).params?.fields,
    ).toEqual([{ field: 'scheduledFor', rule: 'scheduled_for_too_far' }]);

    const ok = build();
    const scheduledFor = new Date(Date.now() + 2 * 3600_000).toISOString();
    await ok.service.place(CUSTOMER, { ...BODY, scheduledFor }, KEY);
    expect(ok.checkoutRepo.storeQuote).toHaveBeenCalledWith(
      STORE_ID,
      28.687,
      80.589,
      scheduledFor,
      expect.anything(),
    );
    const inserted = ok.repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.scheduledFor).toBe(scheduledFor);
  });

  it('throws quote verdicts as hard errors in the fixed order, with bounds', async () => {
    const closed = build({ store: storeRow({ open_now: false }) });
    expect((await codeOf(closed.service.place(CUSTOMER, BODY, KEY))).code).toBe('STORE_CLOSED');
    expect(closed.discounts.evaluate).not.toHaveBeenCalled();

    const range = build({
      store: storeRow({ serviceable: false, fee: null, min_order: null, reason: 'out_of_range' }),
    });
    const rangeError = await codeOf(range.service.place(CUSTOMER, BODY, KEY));
    expect(rangeError.code).toBe('OUT_OF_RANGE');
    expect(rangeError.params).toEqual({ distanceM: 812 });

    const noTier = build({
      store: storeRow({ serviceable: false, fee: null, min_order: null, reason: 'no_fee_tier' }),
    });
    expect((await codeOf(noTier.service.place(CUSTOMER, BODY, KEY))).code).toBe(
      'DELIVERY_UNAVAILABLE',
    );

    const minimum = build({ store: storeRow({ min_order: '300.00' }) });
    const minError = await codeOf(minimum.service.place(CUSTOMER, BODY, KEY));
    expect(minError.code).toBe('MIN_ORDER_NOT_MET');
    expect(minError.params).toEqual({ minOrderAmount: '300.00', subtotal: '200.00' });

    const short = build({ lines: [lineRow({ available_units: '1.5' })] });
    const stockError = await codeOf(short.service.place(CUSTOMER, BODY, KEY));
    expect(stockError.code).toBe('OUT_OF_STOCK');
    expect(stockError.params).toEqual({
      variantId: VARIANT_ID,
      quantity: '2.000',
      availableUnits: '1.5',
    });

    const gone = build({ lines: [lineRow({ is_live: false, available_units: '0' })] });
    expect((await codeOf(gone.service.place(CUSTOMER, BODY, KEY))).code).toBe('ITEM_UNAVAILABLE');

    const tooSmall = build({ store: storeRow({ min_order: '0.00' }) });
    const qtyError = await codeOf(
      tooSmall.service.place(
        CUSTOMER,
        { ...BODY, items: [{ variantId: VARIANT_ID, quantity: '0.25' }] },
        KEY,
      ),
    );
    expect(qtyError.code).toBe('QTY_MIN_INVALID');
    expect(qtyError.params).toMatchObject({ minOrderQty: '0.500' });
  });

  it('refuses a rejected coupon with its code; an unknown code is generic', async () => {
    const expired = build({
      outcome: {
        evaluation: evaluation({ applied: false, rejectionCode: 'COUPON_EXPIRED' }),
        requestedCode: 'FEST50',
      },
    });
    const error = await codeOf(
      expired.service.place(CUSTOMER, { ...BODY, offerCode: 'FEST50' }, KEY),
    );
    expect(error.code).toBe('COUPON_EXPIRED');
    expect(expired.repo.insertOrder).not.toHaveBeenCalled();

    const unknown = build({ outcome: { evaluation: null, requestedCode: 'NOPE' } });
    expect(
      (await codeOf(unknown.service.place(CUSTOMER, { ...BODY, offerCode: 'NOPE' }, KEY))).code,
    ).toBe('COUPON_INVALID');
  });

  it('redeems an applied coupon for its total benefit', async () => {
    const { service, repo } = build({
      outcome: { evaluation: evaluation(), requestedCode: 'FEST50' },
      placed: placedRow({
        discount_total: '50.00',
        total: '200.00',
        offer_id: evaluation().offer.id,
        offer_code: 'FEST50',
      }),
    });
    const result = await service.place(CUSTOMER, { ...BODY, offerCode: 'fest50' }, KEY);
    expect(result.order.discount).toBe('50.00');
    const inserted = repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.discountTotal).toBe('50.00');
    expect(inserted.deliveryDiscount).toBe('0.00');
    expect(repo.insertRedemption).toHaveBeenCalledWith(expect.anything(), {
      offerId: evaluation().offer.id,
      customerId: CUSTOMER.id,
      orderId: inserted.id,
      discountAmount: '50.00',
    });
  });

  it('redeems a free-delivery offer for the waived fee, discount_total zero', async () => {
    const freeDelivery = evaluation({
      discountPaisa: 0n,
      deliveryDiscountPaisa: 5000n,
      offer: { ...evaluation().offer, discountType: 'free_delivery', code: null },
    });
    const { service, repo } = build({
      outcome: { evaluation: freeDelivery, requestedCode: null },
    });
    await service.place(CUSTOMER, BODY, KEY);
    const inserted = repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.discountTotal).toBe('0.00');
    expect(inserted.deliveryDiscount).toBe('50.00');
    expect(repo.insertRedemption).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ discountAmount: '50.00' }),
    );
  });

  it('debits the wallet for the total; insufficient balance places nothing', async () => {
    const ok = build({
      walletBalance: '250.00',
      placed: placedRow({ payment_method: 'wallet', payment_status: 'paid' }),
    });
    const result = await ok.service.place(CUSTOMER, { ...BODY, paymentMethod: 'wallet' }, KEY);
    expect(result.order.paymentStatus).toBe('paid');
    const inserted = ok.repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    expect(ok.repo.debitWallet).toHaveBeenCalledWith(expect.anything(), {
      customerId: CUSTOMER.id,
      orderId: inserted.id,
      amount: '250.00',
    });

    const short = build({ walletBalance: '100.00' });
    const error = await codeOf(
      short.service.place(CUSTOMER, { ...BODY, paymentMethod: 'wallet' }, KEY),
    );
    expect(error.code).toBe('INSUFFICIENT_WALLET_BALANCE');
    expect(error.params).toEqual({ total: '250.00', balance: '100.00' });
    expect(short.repo.insertOrder).not.toHaveBeenCalled();
  });

  it('a zero-total wallet order is paid by construction, with no debit', async () => {
    const { service, repo } = build({
      store: storeRow({ free_delivery_above: '200.00' }),
      outcome: {
        evaluation: evaluation({ discountPaisa: 20000n }),
        requestedCode: 'FEST50',
      },
      placed: placedRow({
        payment_method: 'wallet',
        payment_status: 'paid',
        discount_total: '200.00',
        delivery_discount: '50.00',
        total: '0.00',
      }),
    });
    await service.place(CUSTOMER, { ...BODY, paymentMethod: 'wallet', offerCode: 'FEST50' }, KEY);
    const inserted = repo.insertOrder.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.paymentStatus).toBe('paid');
    expect(repo.debitWallet).not.toHaveBeenCalled();
  });

  it('hard incoherence is the quote matrix: foreign address/cart, cross-store, empty cart', async () => {
    const noAddress = build({ address: null });
    expect((await codeOf(noAddress.service.place(CUSTOMER, BODY, KEY))).code).toBe('NOT_FOUND');

    const noStore = build({ store: null });
    expect((await codeOf(noStore.service.place(CUSTOMER, BODY, KEY))).code).toBe('NOT_FOUND');

    const foreignCart = build({ cart: null });
    expect(
      (
        await codeOf(
          foreignCart.service.place(
            CUSTOMER,
            { storeId: STORE_ID, cartId: CART_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' },
            KEY,
          ),
        )
      ).code,
    ).toBe('NOT_FOUND');

    const convertedCart = build({ cart: { store_id: STORE_ID, status: 'converted' } });
    expect(
      (
        await codeOf(
          convertedCart.service.place(
            CUSTOMER,
            { storeId: STORE_ID, cartId: CART_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' },
            KEY,
          ),
        )
      ).code,
    ).toBe('NOT_FOUND');

    const otherStoreCart = build({ cart: { store_id: OTHER_STORE_ID, status: 'active' } });
    const cartError = await codeOf(
      otherStoreCart.service.place(
        CUSTOMER,
        { storeId: STORE_ID, cartId: CART_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' },
        KEY,
      ),
    );
    expect(cartError.params?.fields).toEqual([{ field: 'cartId', rule: 'cart_store_mismatch' }]);

    const emptyCart = build({ lines: [] });
    const emptyError = await codeOf(
      emptyCart.service.place(
        CUSTOMER,
        { storeId: STORE_ID, cartId: CART_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' },
        KEY,
      ),
    );
    expect(emptyError.params?.fields).toEqual([{ field: 'cartId', rule: 'cart_empty' }]);

    const crossStore = build({ lines: [lineRow({ store_id: OTHER_STORE_ID })] });
    const crossError = await codeOf(crossStore.service.place(CUSTOMER, BODY, KEY));
    expect(crossError.params?.fields).toEqual([{ field: 'items', rule: 'variant_store_mismatch' }]);

    const missingVariant = build({ lines: [] });
    expect((await codeOf(missingVariant.service.place(CUSTOMER, BODY, KEY))).code).toBe(
      'NOT_FOUND',
    );
  });
});

describe('customer order reads + cancel (T4.08)', () => {
  const RIDER: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };

  it('lists newest-first cards and mints the cursor from the last returned row', async () => {
    const rows = [
      summaryRow(),
      summaryRow({ id: '99999999-9999-4999-8999-999999999998', order_number: '100000' }),
    ];
    const { service, repo } = build({ summaries: rows });
    const page = await service.list(CUSTOMER, { status: 'pending', limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: ORDER_ID,
      orderNumber: '100001',
      itemCount: 1,
      store: { slug: 'test-store', nameEn: 'Test Store' },
    });
    expect(page.items[0]).not.toHaveProperty('deliveryCode');
    expect(page.nextCursor).not.toBeNull();
    expect(repo.listOrders).toHaveBeenCalledWith(CUSTOMER.id, {
      status: 'pending',
      cursor: null,
      fetchLimit: 2,
    });

    const last = await build({ summaries: rows }).service.list(CUSTOMER, { limit: 2 });
    expect(last.nextCursor).toBeNull();
    // A malformed cursor is a 422 before the database; a rider is a 403.
    expect((await codeOf(service.list(CUSTOMER, { cursor: 'garbage!!' }))).code).toBe(
      'VALIDATION_ERROR',
    );
    expect((await codeOf(service.list(RIDER, {}))).code).toBe('FORBIDDEN');
  });

  it('detail renders snapshots, history and refunds — never a delivery code', async () => {
    const { service } = build({
      detail: detailRow({ status: 'cancelled', cancellation_reason: 'Changed my mind' }),
      history: [
        { from_status: null, to_status: 'pending', at: '2026-12-14T00:00:00.000Z' },
        { from_status: 'pending', to_status: 'cancelled', at: '2026-12-14T00:05:00.000Z' },
      ],
      refundRows: [
        {
          id: '99999999-9999-4999-8999-999999999997',
          payment_id: null,
          return_request_id: null,
          method: 'wallet',
          resolution: null,
          amount: '250.00',
          status: 'pending',
          reason: 'order cancelled',
          created_at: '2026-12-14T00:05:00.000Z',
          processed_at: null,
        },
      ],
    });
    const detail = await service.detail(CUSTOMER, ORDER_ID);
    expect(detail).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Changed my mind',
      subtotal: '200.00',
      delivery: { addressText: 'Main Road, Kathmandu', distanceM: 812 },
    });
    expect(detail.items[0]).toMatchObject({ quantityFulfilled: null, lineTotal: '200.00' });
    expect(detail.statusHistory.map((entry) => entry.toStatus)).toEqual(['pending', 'cancelled']);
    expect(detail.refunds[0]).toMatchObject({ amount: '250.00', status: 'pending' });
    expect(detail).not.toHaveProperty('deliveryCode');
    expect(JSON.stringify(detail)).not.toContain('deliveryCode');
  });

  it('detail and cancel hide foreign, missing and malformed ids behind one 404', async () => {
    const { service, repo } = build({ detail: null, lockedOrder: null });
    expect((await codeOf(service.detail(CUSTOMER, ORDER_ID))).code).toBe('NOT_FOUND');
    expect((await codeOf(service.detail(CUSTOMER, 'not-a-uuid'))).code).toBe('NOT_FOUND');
    expect((await codeOf(service.cancel(CUSTOMER, ORDER_ID, { reason: 'x' }))).code).toBe(
      'NOT_FOUND',
    );
    expect((await codeOf(service.cancel(CUSTOMER, 'not-a-uuid', { reason: 'x' }))).code).toBe(
      'NOT_FOUND',
    );
    expect(repo.cancelOrder).not.toHaveBeenCalled();
    expect((await codeOf(service.detail(RIDER, ORDER_ID))).code).toBe('FORBIDDEN');
    expect((await codeOf(service.cancel(RIDER, ORDER_ID, { reason: 'x' }))).code).toBe('FORBIDDEN');
  });

  it('cancels from preparing, audits the decision with the queued refund', async () => {
    const { service, repo, audit } = build({
      lockedOrder: { status: 'preparing', payment_method: 'wallet', total: '250.00' },
      detail: detailRow({
        status: 'cancelled',
        payment_method: 'wallet',
        cancellation_reason: 'Ordered by mistake',
        cancelled_at: '2026-12-14T00:05:00.000Z',
      }),
      refundRows: [
        {
          id: '99999999-9999-4999-8999-999999999997',
          payment_id: null,
          return_request_id: null,
          method: 'wallet',
          resolution: null,
          amount: '250.00',
          status: 'pending',
          reason: 'order cancelled',
          created_at: '2026-12-14T00:05:00.000Z',
          processed_at: null,
        },
      ],
    });
    const detail = await service.cancel(
      CUSTOMER,
      ORDER_ID,
      { reason: '  Ordered by mistake  ' },
      { ip: '198.51.100.1' },
    );
    expect(detail.status).toBe('cancelled');
    expect(detail.refunds).toHaveLength(1);
    // The reason is stored trimmed, against this customer.
    expect(repo.cancelOrder).toHaveBeenCalledWith(expect.anything(), {
      orderId: ORDER_ID,
      customerId: CUSTOMER.id,
      reason: 'Ordered by mistake',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'order.cancel',
        entityType: 'order',
        entityId: ORDER_ID,
        data: expect.objectContaining({
          fromStatus: 'preparing',
          reason: 'Ordered by mistake',
          paymentMethod: 'wallet',
          refundQueued: '250.00',
        }),
      }),
    );
  });

  it('refuses ready and repeat cancels with INVALID_ORDER_STATE naming the status', async () => {
    for (const status of ['ready_for_pickup', 'rider_assigned', 'delivered', 'cancelled']) {
      const { service, repo, audit } = build({
        lockedOrder: { status, payment_method: 'cod', total: '250.00' },
      });
      const error = await codeOf(service.cancel(CUSTOMER, ORDER_ID, { reason: 'x' }));
      expect(error.code).toBe('INVALID_ORDER_STATE');
      expect(error.statusCode).toBe(409);
      expect(error.params).toMatchObject({ fromStatus: status, toStatus: 'cancelled' });
      expect(repo.cancelOrder).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    }
  });

  it('a suspended customer may cancel; a deleted account is 401', async () => {
    const suspended = build({
      customer: {
        status: 'suspended',
        full_name: 'Test User',
        phone: '+9779812345678',
        deleted_at: null,
      },
      detail: detailRow({ status: 'cancelled', cancellation_reason: 'x' }),
    });
    await expect(
      suspended.service.cancel(CUSTOMER, ORDER_ID, { reason: 'x' }),
    ).resolves.toMatchObject({ status: 'cancelled' });

    const deleted = build({
      customer: {
        status: 'active',
        full_name: 'Test User',
        phone: '+9779812345678',
        deleted_at: new Date(),
      },
    });
    expect((await codeOf(deleted.service.cancel(CUSTOMER, ORDER_ID, { reason: 'x' }))).code).toBe(
      'UNAUTHORIZED',
    );
    expect(deleted.repo.cancelOrder).not.toHaveBeenCalled();
  });
});

describe('reorder + payment summary (T5.07)', () => {
  const RIDER: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };
  it('detail carries the payment summary and refund destination', async () => {
    const { service } = build({
      detail: detailRow({
        status: 'delivered',
        payment_method: 'wallet',
        payment_status: 'partially_refunded',
        total: '200.00',
      }),
      paymentSummary: paymentSummaryRow({
        paid_amount: '250.00',
        refunded_amount: '50.00',
        pending_refund_amount: '0.00',
        paid_wallet: '250.00',
      }),
      refundRows: [
        {
          id: '99999999-9999-4999-8999-999999999997',
          payment_id: '99999999-9999-4999-8999-999999999996',
          return_request_id: null,
          method: 'wallet',
          resolution: null,
          amount: '50.00',
          status: 'processed',
          reason: 'weight adjustment',
          created_at: '2026-12-14T00:05:00.000Z',
          processed_at: '2026-12-14T01:05:00.000Z',
        },
      ],
    });
    const detail = await service.detail(CUSTOMER, ORDER_ID);
    expect(detail.paymentSummary).toEqual({
      method: 'wallet',
      status: 'partially_refunded',
      total: '200.00',
      paidAmount: '250.00',
      refundedAmount: '50.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '200.00',
      amountDue: '0.00',
      paidByMethod: { cod: '0.00', wallet: '250.00', esewa: '0.00', khalti: '0.00' },
    });
    expect(detail.refunds[0]).toMatchObject({
      paymentId: '99999999-9999-4999-8999-999999999996',
      method: 'wallet',
      destination: 'wallet',
    });
  });

  it('builds the fresh cart at snapshot-baseline prices and audits the replacement', async () => {
    const { service, cart, audit } = build({ replacedCartId: CART_ID });
    const result = await service.reorder(CUSTOMER, ORDER_ID, { ip: '198.51.100.1' });
    expect(result).toMatchObject({
      sourceOrderId: ORDER_ID,
      storeId: STORE_ID,
      replacedExistingCart: true,
      addedItemCount: 1,
      skippedItems: [],
      itemCount: 1,
    });
    // The line handed to the cart carries the source snapshot
    // price (90) as its flag baseline, not today's price (100).
    expect(cart.replaceWithReorderLines).toHaveBeenCalledWith(
      expect.anything(),
      CUSTOMER.id,
      STORE_ID,
      [{ variantId: VARIANT_ID, quantity: '2.000', unitPriceAtAdd: '90.00' }],
    );
    expect(result.items[0]).toMatchObject({ unitPriceAtAdd: '90.00', priceChanged: true });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'order.reorder',
        entityType: 'order',
        entityId: ORDER_ID,
        data: expect.objectContaining({
          replacedCartId: CART_ID,
          addedItemCount: 1,
          skippedItemCount: 0,
          replacementOrder: false,
        }),
      }),
    );
  });

  it('skips unavailable lines with reasons and still lands the rest', async () => {
    const otherVariant = '66666666-6666-4666-8666-666666666667';
    const thirdVariant = '66666666-6666-4666-8666-666666666668';
    const { service, cart } = build({
      reorderSource: reorderSource({
        status: 'cancelled',
        lines: [
          reorderLine(),
          reorderLine({ variant_id: otherVariant, is_live: false, available_units: '5' }),
          reorderLine({ variant_id: thirdVariant, available_units: '1.5' }),
        ],
      }),
    });
    const result = await service.reorder(CUSTOMER, ORDER_ID);
    expect(result.addedItemCount).toBe(1);
    expect(result.skippedItems).toEqual([
      expect.objectContaining({
        variantId: otherVariant,
        reason: 'variant_unavailable',
        availableUnits: '0',
        quantity: '2.000',
        originalUnitPrice: '90.00',
        currentUnitPrice: '100.00',
      }),
      expect.objectContaining({
        variantId: thirdVariant,
        reason: 'insufficient_stock',
        availableUnits: '1.5',
      }),
    ]);
    expect(cart.replaceWithReorderLines).toHaveBeenCalledOnce();
  });

  it('all-skipped writes nothing, leaves the existing cart, audits nothing', async () => {
    const { service, cart, audit } = build({
      existingCartItems: 3,
      reorderSource: reorderSource({
        status: 'delivered',
        lines: [reorderLine({ store_live: false, is_live: false })],
      }),
    });
    const result = await service.reorder(CUSTOMER, ORDER_ID);
    expect(result).toMatchObject({
      addedItemCount: 0,
      replacedExistingCart: false,
      itemCount: 3,
    });
    expect(result.skippedItems[0]?.reason).toBe('store_unavailable');
    expect(cart.replaceWithReorderLines).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a replacement order reorders its claimed quantities as a priced cart', async () => {
    const { service, audit } = build({
      reorderSource: reorderSource({
        status: 'delivered',
        replacement_return_id: '99999999-9999-4999-8999-999999999995',
        lines: [reorderLine({ quantity: '0.500', unit_price: '100.00' })],
      }),
    });
    const result = await service.reorder(CUSTOMER, ORDER_ID);
    expect(result.addedItemCount).toBe(1);
    expect(result.items[0]).toMatchObject({ quantity: '0.500', priceChanged: false });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: expect.objectContaining({ replacementOrder: true }),
      }),
    );
  });

  it('foreign, missing and malformed source ids are one 404; a rider is 403', async () => {
    const { service, cart } = build({ reorderSource: null });
    expect((await codeOf(service.reorder(CUSTOMER, ORDER_ID))).code).toBe('NOT_FOUND');
    expect((await codeOf(service.reorder(CUSTOMER, 'not-a-uuid'))).code).toBe('NOT_FOUND');
    expect((await codeOf(service.reorder(RIDER, ORDER_ID))).code).toBe('FORBIDDEN');
    expect(cart.replaceWithReorderLines).not.toHaveBeenCalled();
  });
});

describe('flash-deal placement pricing (0032)', () => {
  const dealLine = () =>
    lineRow({
      deal_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      deal_price: '79.00',
      deal_ends_at: new Date('2026-12-18T00:00:00.000Z'),
      deal_remaining: '50',
    });
  it('places at the deal subtotal the DB snapshot derives', async () => {
    const { service } = build({
      store: storeRow({ min_order: '0.00' }),
      lines: [dealLine()],
      placed: placedRow({ subtotal: '158.00', total: '208.00' }),
      existingItems: [
        placedItem({
          unit_price: '79.00',
          original_unit_price: '100.00',
          flash_deal_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          flash_deal_qty: '2.000',
          line_total: '158.00',
        }),
      ],
    });
    const result = await service.place(CUSTOMER, BODY, KEY);
    expect(result.order.subtotal).toBe('158.00');
    expect(result.order.items[0]).toMatchObject({
      unitPrice: '79.00',
      originalUnitPrice: '100.00',
      flashDealQty: '2.000',
      lineTotal: '158.00',
    });
  });
  it('refuses PRICE_CHANGED when the cap was taken before the claim', async () => {
    const { service } = build({
      store: storeRow({ min_order: '0.00' }),
      lines: [dealLine()],
      placed: placedRow({ subtotal: '200.00', total: '250.00' }),
    });
    await expect(service.place(CUSTOMER, BODY, KEY)).rejects.toMatchObject({
      code: 'PRICE_CHANGED',
    });
  });
});
