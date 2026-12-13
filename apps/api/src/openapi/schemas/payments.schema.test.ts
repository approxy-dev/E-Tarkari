import { describe, expect, it } from 'vitest';
import { InitiatePaymentRequestSchema, OrderPaymentSchema } from './payments.schema.js';

/**
 * Payment-initiation wire shape (T5.02): the body is the method
 * only — the amount is the order's current total, read
 * server-side, so an `amount` field is a strictness refusal, not
 * an input. `cod` parses (the service refuses it with guidance);
 * the response carries no provider payload.
 */

const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const PAYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('initiate payment schema', () => {
  it('accepts every payment method, cod included', () => {
    for (const method of ['cod', 'esewa', 'khalti', 'wallet']) {
      expect(InitiatePaymentRequestSchema.parse({ method })).toEqual({ method });
    }
  });

  it('refuses a client-supplied amount and any other extra field', () => {
    expect(
      InitiatePaymentRequestSchema.safeParse({ method: 'esewa', amount: '1.00' }).success,
    ).toBe(false);
    expect(InitiatePaymentRequestSchema.safeParse({}).success).toBe(false);
    expect(InitiatePaymentRequestSchema.safeParse({ method: 'card' }).success).toBe(false);
  });

  it('renders a payment without provider payload fields', () => {
    const payment = OrderPaymentSchema.parse({
      id: PAYMENT_ID,
      orderId: ORDER_ID,
      purpose: 'order',
      method: 'esewa',
      status: 'pending',
      amount: '290.00',
      provider: 'esewa',
      redirect: null,
      createdAt: '2026-12-14T00:00:00.000Z',
      paidAt: null,
    });
    expect(Object.keys(payment).sort()).toEqual(
      [
        'amount',
        'createdAt',
        'id',
        'method',
        'orderId',
        'paidAt',
        'provider',
        'purpose',
        'redirect',
        'status',
      ].sort(),
    );
  });
});
