import { describe, expect, it } from 'vitest';
import {
  isOnlineMethod,
  notPayableReason,
  PAYABLE_ORDER_STATUSES,
  type PayableOrderFacts,
} from './payments.rules.js';

/**
 * The payable judgement (T5.02): non-terminal order,
 * `payment_status` pending/failed, a positive total, nothing
 * captured yet — and `cod` refused with guidance whatever the
 * state, because cash needs no initiation.
 */

const PAYABLE: PayableOrderFacts = {
  status: 'pending',
  paymentStatus: 'pending',
  totalPaisa: 29000n,
  paidPaisa: 0n,
};

describe('notPayableReason', () => {
  it('allows every non-terminal status while pending or failed', () => {
    for (const status of PAYABLE_ORDER_STATUSES) {
      for (const paymentStatus of ['pending', 'failed']) {
        expect(notPayableReason({ ...PAYABLE, status, paymentStatus }, 'esewa')).toBeNull();
        expect(notPayableReason({ ...PAYABLE, status, paymentStatus }, 'wallet')).toBeNull();
      }
    }
  });

  it('refuses cod with guidance in every state', () => {
    expect(notPayableReason(PAYABLE, 'cod')).toBe('cod_needs_no_initiation');
    expect(
      notPayableReason({ ...PAYABLE, status: 'delivered', paymentStatus: 'paid' }, 'cod'),
    ).toBe('cod_needs_no_initiation');
  });

  it('refuses terminal orders', () => {
    for (const status of ['cancelled', 'rejected', 'delivered']) {
      expect(notPayableReason({ ...PAYABLE, status }, 'khalti')).toBe('order_terminal');
    }
  });

  it('refuses paid and refunded payment states', () => {
    expect(notPayableReason({ ...PAYABLE, paymentStatus: 'paid' }, 'wallet')).toBe('already_paid');
    for (const paymentStatus of ['refunded', 'partially_refunded']) {
      expect(notPayableReason({ ...PAYABLE, paymentStatus }, 'esewa')).toBe('already_refunded');
    }
  });

  it('refuses a zero total and money already captured', () => {
    expect(notPayableReason({ ...PAYABLE, totalPaisa: 0n }, 'esewa')).toBe('nothing_to_pay');
    expect(notPayableReason({ ...PAYABLE, paidPaisa: 10000n }, 'wallet')).toBe('partially_paid');
  });
});

describe('isOnlineMethod', () => {
  it('is exactly the provider methods', () => {
    expect(isOnlineMethod('esewa')).toBe(true);
    expect(isOnlineMethod('khalti')).toBe(true);
    expect(isOnlineMethod('wallet')).toBe(false);
    expect(isOnlineMethod('cod')).toBe(false);
  });
});
