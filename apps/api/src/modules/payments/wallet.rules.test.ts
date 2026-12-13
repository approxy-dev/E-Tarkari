import { describe, expect, it } from 'vitest';
import { TOPUP_MAX_AMOUNT, TOPUP_MIN_AMOUNT, topupAmountVerdict } from './wallet.rules.js';

/**
 * Top-up bounds (T5.04): NPR 10–100,000 per initiation,
 * inclusive at both ends, judged in paisa so `9.99` and
 * `100000.01` refuse while `10`, `10.00` and `100000` pass.
 */
describe('topupAmountVerdict', () => {
  it('accepts the bounds themselves and everything between', () => {
    for (const amount of ['10', '10.00', '10.01', '500.50', '99999.99', '100000', '100000.00']) {
      expect(topupAmountVerdict(amount), amount).toBeNull();
    }
    expect(TOPUP_MIN_AMOUNT).toBe('10.00');
    expect(TOPUP_MAX_AMOUNT).toBe('100000.00');
  });

  it('refuses below the minimum, zero included', () => {
    for (const amount of ['0', '0.00', '0.01', '9.99']) {
      expect(topupAmountVerdict(amount), amount).toBe('topup_amount_below_min');
    }
  });

  it('refuses above the maximum', () => {
    for (const amount of ['100000.01', '100001', '9999999999.99']) {
      expect(topupAmountVerdict(amount), amount).toBe('topup_amount_above_max');
    }
  });
});
