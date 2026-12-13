import { describe, expect, it } from 'vitest';
import {
  WalletQuerySchema,
  WalletResponseSchema,
  WalletTopupRequestSchema,
  WalletTopupSchema,
} from './wallet.schema.js';

/**
 * Wallet wire shape (T5.04): the top-up body is amount +
 * provider method only (`wallet`/`cod` top-ups are a shape
 * refusal), amounts are money strings (bounds are the
 * service's field rules, not the schema's), and the read
 * renders balance + currency + a ledger page whose entries
 * carry signed amounts and no note/created-by internals.
 */

const PAYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORDER_ID = '99999999-9999-4999-8999-999999999999';

describe('wallet top-up schema', () => {
  it('accepts esewa/khalti money-string amounts', () => {
    for (const method of ['esewa', 'khalti']) {
      expect(WalletTopupRequestSchema.parse({ amount: '500.00', method })).toEqual({
        amount: '500.00',
        method,
      });
    }
    // Bounds are service rules: the schema passes 9.99 through
    // so the refusal can name the bound.
    expect(WalletTopupRequestSchema.safeParse({ amount: '9.99', method: 'esewa' }).success).toBe(
      true,
    );
  });

  it('refuses wallet/cod methods, non-money amounts and extra fields', () => {
    for (const body of [
      { amount: '500.00', method: 'wallet' },
      { amount: '500.00', method: 'cod' },
      { amount: 500, method: 'esewa' },
      { amount: '-500.00', method: 'esewa' },
      { amount: '500.001', method: 'esewa' },
      { amount: '5e2', method: 'esewa' },
      { method: 'esewa' },
      { amount: '500.00' },
      { amount: '500.00', method: 'esewa', userId: PAYMENT_ID },
    ]) {
      expect(WalletTopupRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('renders a top-up without order or provider payload fields', () => {
    const topup = WalletTopupSchema.parse({
      id: PAYMENT_ID,
      purpose: 'wallet_topup',
      method: 'khalti',
      status: 'pending',
      amount: '500.00',
      provider: 'khalti',
      redirect: { url: 'https://provider.example.invalid/pay', fields: null },
      createdAt: '2026-12-14T00:00:00.000Z',
      paidAt: null,
    });
    expect(Object.keys(topup).sort()).toEqual(
      [
        'amount',
        'createdAt',
        'id',
        'method',
        'paidAt',
        'provider',
        'purpose',
        'redirect',
        'status',
      ].sort(),
    );
  });
});

describe('wallet read schema', () => {
  it('parses the cursor query and refuses extras', () => {
    expect(WalletQuerySchema.parse({})).toEqual({});
    expect(WalletQuerySchema.parse({ cursor: 'abc', limit: '5' })).toEqual({
      cursor: 'abc',
      limit: 5,
    });
    expect(WalletQuerySchema.safeParse({ userId: PAYMENT_ID }).success).toBe(false);
  });

  it('renders balance, NPR and signed ledger entries', () => {
    const wallet = WalletResponseSchema.parse({
      balance: '250.00',
      currency: 'NPR',
      ledger: {
        items: [
          {
            id: '42',
            reason: 'order_payment',
            amount: '-250.00',
            balanceAfter: '250.00',
            orderId: ORDER_ID,
            paymentId: null,
            createdAt: '2026-12-14T00:00:00.000Z',
          },
          {
            id: '41',
            reason: 'topup',
            amount: '500.00',
            balanceAfter: '500.00',
            orderId: null,
            paymentId: PAYMENT_ID,
            createdAt: '2026-12-13T00:00:00.000Z',
          },
        ],
        nextCursor: null,
      },
    });
    expect(wallet.ledger.items).toHaveLength(2);
    expect(
      WalletResponseSchema.safeParse({ balance: '0.00', currency: 'USD', ledger: wallet.ledger })
        .success,
    ).toBe(false);
  });
});
