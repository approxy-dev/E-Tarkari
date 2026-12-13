import { describe, expect, it } from 'vitest';
import { refundRoute } from './refunds.rules.js';

/**
 * Refund routing (T5.05): the table `refund_effects` (0009)
 * applies in the DB, pinned here so the two cannot drift
 * silently — `db/tests/0009_refund_effects.test.sql` pins the
 * DB half.
 */
describe('refundRoute', () => {
  it('credits the wallet for wallet and COD payments', () => {
    expect(refundRoute({ method: 'wallet', resolution: null })).toEqual({
      destination: 'wallet',
      provider: null,
    });
    // Cash already collected becomes wallet credit, never cash
    // back through a rider.
    expect(refundRoute({ method: 'cod', resolution: null })).toEqual({
      destination: 'wallet',
      provider: null,
    });
  });

  it('returns provider payments through the provider', () => {
    expect(refundRoute({ method: 'esewa', resolution: null })).toEqual({
      destination: 'provider',
      provider: 'esewa',
    });
    expect(refundRoute({ method: 'khalti', resolution: 'refund' })).toEqual({
      destination: 'provider',
      provider: 'khalti',
    });
  });

  it('store-credit resolution beats every method', () => {
    for (const method of ['cod', 'esewa', 'khalti', 'wallet'] as const) {
      expect(refundRoute({ method, resolution: 'store_credit' })).toEqual({
        destination: 'store_credit',
        provider: null,
      });
    }
  });

  it('a refund/replacement resolution does not reroute', () => {
    expect(refundRoute({ method: 'wallet', resolution: 'refund' }).destination).toBe('wallet');
    expect(refundRoute({ method: 'cod', resolution: 'replacement' }).destination).toBe('wallet');
  });
});
