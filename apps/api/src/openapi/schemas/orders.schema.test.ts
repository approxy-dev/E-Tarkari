import { describe, expect, it } from 'vitest';
import {
  CancelOrderRequestSchema,
  OrderPaymentSummarySchema,
  OrdersQuerySchema,
  PlaceOrderRequestSchema,
  RejectOrderRequestSchema,
  ReorderResponseSchema,
  StoreOrdersQuerySchema,
  WeighOrderItemRequestSchema,
} from './orders.schema.js';

/**
 * Order-placement wire shape (T4.07): the quote's selection
 * (`cartId` xor `items`) delivered to a saved address, a payment
 * method from the DB enum, decimal-string quantities, strict body.
 * The Idempotency-Key is a header, judged in `orders.rules`.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const CART_ID = '77777777-7777-4777-8777-777777777777';
const ADDRESS_ID = '88888888-8888-4888-8888-888888888888';

const BASE = { storeId: STORE_ID, addressId: ADDRESS_ID, paymentMethod: 'cod' };
const ITEMS = [{ variantId: VARIANT_ID, quantity: '1.500' }];

function rulesOf(body: unknown): string[] {
  const result = PlaceOrderRequestSchema.safeParse(body);
  if (result.success) return [];
  return result.error.issues.flatMap((issue) => {
    const params = (issue as { params?: { rule?: string } }).params;
    return params?.rule === undefined ? [] : [params.rule];
  });
}

describe('place order schema', () => {
  it('accepts cart and items selections, every payment method, code and schedule', () => {
    expect(PlaceOrderRequestSchema.parse({ ...BASE, cartId: CART_ID })).toMatchObject({
      cartId: CART_ID,
      paymentMethod: 'cod',
    });
    for (const paymentMethod of ['cod', 'wallet', 'esewa', 'khalti']) {
      expect(
        PlaceOrderRequestSchema.parse({ ...BASE, items: ITEMS, paymentMethod }).paymentMethod,
      ).toBe(paymentMethod);
    }
    expect(
      PlaceOrderRequestSchema.parse({
        ...BASE,
        items: ITEMS,
        offerCode: ' FEST50 ',
        scheduledFor: '2026-12-15T10:00:00+05:45',
        deliveryInstructions: '  Ring twice  ',
      }),
    ).toMatchObject({ offerCode: 'FEST50', deliveryInstructions: 'Ring twice' });
  });

  it('requires exactly one of cartId and items, each variant once', () => {
    expect(rulesOf(BASE)).toContain('cart_or_items_required');
    expect(rulesOf({ ...BASE, cartId: CART_ID, items: ITEMS })).toContain(
      'cart_and_items_conflict',
    );
    expect(rulesOf({ ...BASE, items: [...ITEMS, ...ITEMS] })).toContain('duplicate_variant');
    expect(PlaceOrderRequestSchema.safeParse({ ...BASE, items: [] }).success).toBe(false);
  });

  it('requires the address and payment method; coordinates are not a placement point', () => {
    const { addressId: _addressId, ...noAddress } = BASE;
    expect(PlaceOrderRequestSchema.safeParse({ ...noAddress, items: ITEMS }).success).toBe(false);
    const { paymentMethod: _paymentMethod, ...noMethod } = BASE;
    expect(PlaceOrderRequestSchema.safeParse({ ...noMethod, items: ITEMS }).success).toBe(false);
    expect(
      PlaceOrderRequestSchema.safeParse({
        ...BASE,
        items: ITEMS,
        latitude: 28.687,
        longitude: 80.589,
      }).success,
    ).toBe(false);
    expect(
      PlaceOrderRequestSchema.safeParse({ ...BASE, items: ITEMS, paymentMethod: 'card' }).success,
    ).toBe(false);
  });

  it('quantities are decimal strings; instructions are capped; the body is strict', () => {
    expect(
      PlaceOrderRequestSchema.safeParse({
        ...BASE,
        items: [{ variantId: VARIANT_ID, quantity: 1.5 }],
      }).success,
    ).toBe(false);
    expect(
      PlaceOrderRequestSchema.safeParse({
        ...BASE,
        items: ITEMS,
        deliveryInstructions: 'x'.repeat(501),
      }).success,
    ).toBe(false);
    expect(
      PlaceOrderRequestSchema.safeParse({ ...BASE, items: ITEMS, total: '1.00' }).success,
    ).toBe(false);
  });
});

describe('order reads + cancel schemas (T4.08)', () => {
  it('list query: optional status filter, cursor and clamped limit inputs', () => {
    expect(OrdersQuerySchema.parse({})).toEqual({});
    expect(OrdersQuerySchema.parse({ status: 'preparing', limit: '5' })).toEqual({
      status: 'preparing',
      limit: 5,
    });
    expect(OrdersQuerySchema.safeParse({ status: 'shipped' }).success).toBe(false);
    expect(OrdersQuerySchema.safeParse({ sort: 'total' }).success).toBe(false);
  });

  it('cancel requires a bounded reason and nothing else', () => {
    expect(CancelOrderRequestSchema.parse({ reason: '  Ordered by mistake  ' })).toEqual({
      reason: 'Ordered by mistake',
    });
    expect(CancelOrderRequestSchema.safeParse({}).success).toBe(false);
    expect(CancelOrderRequestSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(CancelOrderRequestSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(CancelOrderRequestSchema.safeParse({ reason: 'x', force: true }).success).toBe(false);
  });
});

describe('store order operations schemas (T4.09)', () => {
  it('queue query: optional status filter, cursor and clamped limit inputs', () => {
    expect(StoreOrdersQuerySchema.parse({})).toEqual({});
    expect(StoreOrdersQuerySchema.parse({ status: 'pending', limit: '5' })).toEqual({
      status: 'pending',
      limit: 5,
    });
    expect(StoreOrdersQuerySchema.safeParse({ status: 'shipped' }).success).toBe(false);
    expect(StoreOrdersQuerySchema.safeParse({ sort: 'newest' }).success).toBe(false);
  });

  it('reject requires a bounded reason and nothing else', () => {
    expect(RejectOrderRequestSchema.parse({ reason: '  Out of tomatoes  ' })).toEqual({
      reason: 'Out of tomatoes',
    });
    expect(RejectOrderRequestSchema.safeParse({}).success).toBe(false);
    expect(RejectOrderRequestSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(RejectOrderRequestSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(RejectOrderRequestSchema.safeParse({ reason: 'x', refund: true }).success).toBe(false);
  });

  it('weigh quantity is a decimal string, zero allowed, numbers refused', () => {
    expect(WeighOrderItemRequestSchema.parse({ quantityFulfilled: '2.100' })).toEqual({
      quantityFulfilled: '2.100',
    });
    expect(WeighOrderItemRequestSchema.parse({ quantityFulfilled: '0' })).toEqual({
      quantityFulfilled: '0',
    });
    expect(WeighOrderItemRequestSchema.safeParse({ quantityFulfilled: 2.1 }).success).toBe(false);
    expect(WeighOrderItemRequestSchema.safeParse({ quantityFulfilled: '-1' }).success).toBe(false);
    expect(WeighOrderItemRequestSchema.safeParse({ quantityFulfilled: '1.0001' }).success).toBe(
      false,
    );
    expect(WeighOrderItemRequestSchema.safeParse({}).success).toBe(false);
    expect(
      WeighOrderItemRequestSchema.safeParse({ quantityFulfilled: '1', note: 'heavy' }).success,
    ).toBe(false);
  });
});

describe('reorder + payment summary schemas (T5.07)', () => {
  it('payment summary carries every amount as a decimal string, split included', () => {
    const summary = {
      method: 'wallet',
      status: 'partially_refunded',
      total: '200.00',
      paidAmount: '250.00',
      refundedAmount: '50.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '200.00',
      amountDue: '0.00',
      paidByMethod: { cod: '0.00', wallet: '250.00', esewa: '0.00', khalti: '0.00' },
    };
    expect(OrderPaymentSummarySchema.parse(summary)).toEqual(summary);
    expect(OrderPaymentSummarySchema.safeParse({ ...summary, paidAmount: 250 }).success).toBe(
      false,
    );
    expect(
      OrderPaymentSummarySchema.safeParse({
        ...summary,
        paidByMethod: { wallet: '250.00' },
      }).success,
    ).toBe(false);
  });

  it('reorder response is the cart envelope plus the skip report', () => {
    const body = {
      sourceOrderId: '99999999-9999-4999-8999-999999999999',
      cart: null,
      storeId: STORE_ID,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
      replacedExistingCart: false,
      addedItemCount: 0,
      skippedItems: [
        {
          variantId: VARIANT_ID,
          productNameEn: 'Tomato',
          productNameNe: 'गोलभेडा',
          variantNameEn: 'Per kg',
          variantNameNe: 'प्रति केजी',
          unit: 'kg',
          quantity: '2.000',
          originalUnitPrice: '90.00',
          currentUnitPrice: '100.00',
          availableUnits: '0',
          reason: 'out_of_stock',
        },
      ],
    };
    expect(ReorderResponseSchema.parse(body)).toEqual(body);
    expect(
      ReorderResponseSchema.safeParse({
        ...body,
        skippedItems: [{ ...body.skippedItems[0], reason: 'gone' }],
      }).success,
    ).toBe(false);
  });
});
