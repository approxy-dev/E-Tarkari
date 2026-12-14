import { describe, expect, it } from 'vitest';
import {
  judgeCodRemittance,
  judgePayoutDecision,
  judgePayoutRequest,
  maskAccountRef,
  methodNeedsAccountRef,
  paisaToMoney,
  signedMoneyToPaisa,
} from './money.rules.js';

/**
 * Rider-money pure decisions (T6.08): signed paisa arithmetic,
 * account masking, and the payout/remittance/decision verdicts
 * the services answer before the DB guard has to.
 */

describe('signed money arithmetic', () => {
  it('parses signed decimal strings to paisa exactly', () => {
    expect(signedMoneyToPaisa('45.00')).toBe(4500n);
    expect(signedMoneyToPaisa('-105.50')).toBe(-10550n);
    expect(signedMoneyToPaisa('0.00')).toBe(0n);
    expect(signedMoneyToPaisa('-0.01')).toBe(-1n);
    expect(signedMoneyToPaisa('150')).toBe(15000n);
    expect(signedMoneyToPaisa('7.5')).toBe(750n);
  });

  it('renders paisa back to two-decimal strings, sign included', () => {
    expect(paisaToMoney(4500n)).toBe('45.00');
    expect(paisaToMoney(-10550n)).toBe('-105.50');
    expect(paisaToMoney(0n)).toBe('0.00');
    expect(paisaToMoney(-1n)).toBe('-0.01');
  });
});

describe('account reference masking', () => {
  it('keeps only the last four', () => {
    expect(maskAccountRef('9812345678')).toBe('****5678');
    expect(maskAccountRef('123456')).toBe('****3456');
  });

  it('masks short legacy values fully', () => {
    expect(maskAccountRef('1234')).toBe('****');
    expect(maskAccountRef('12')).toBe('****');
  });

  it('cash needs no account reference; the rails do', () => {
    expect(methodNeedsAccountRef('cash')).toBe(false);
    expect(methodNeedsAccountRef('bank')).toBe(true);
    expect(methodNeedsAccountRef('esewa')).toBe(true);
    expect(methodNeedsAccountRef('khalti')).toBe(true);
  });
});

describe('judgePayoutRequest', () => {
  const base = {
    bundlePaisa: 9000n,
    netPayablePaisa: 9000n,
    openPayoutPaisa: 0n,
    codOutstandingPaisa: 0n,
  };

  it('allows a bundle that fits the available balance', () => {
    expect(judgePayoutRequest(base)).toEqual({ ok: true });
    // Exactly at the bound fits (remitted, then requested).
    expect(judgePayoutRequest({ ...base, bundlePaisa: 9000n }).ok).toBe(true);
  });

  it('refuses when nothing is unpaid, whatever the balance says', () => {
    expect(judgePayoutRequest({ ...base, bundlePaisa: 0n })).toEqual({
      ok: false,
      reason: 'nothing_to_pay_out',
      availablePaisa: 9000n,
    });
  });

  it('names COD cash held when it blocks the bundle', () => {
    // Earnings 90, COD held 150: net payable -60, bundle 90.
    expect(
      judgePayoutRequest({
        bundlePaisa: 9000n,
        netPayablePaisa: -6000n,
        openPayoutPaisa: 0n,
        codOutstandingPaisa: 15000n,
      }),
    ).toEqual({ ok: false, reason: 'cod_cash_held', availablePaisa: -6000n });
  });

  it('names an open payout when it blocks the bundle', () => {
    expect(judgePayoutRequest({ ...base, bundlePaisa: 4500n, openPayoutPaisa: 9000n })).toEqual({
      ok: false,
      reason: 'open_payout_exists',
      availablePaisa: 0n,
    });
  });
});

describe('judgeCodRemittance', () => {
  it('allows partial and exact remittances', () => {
    expect(judgeCodRemittance(5000n, 15000n)).toEqual({ ok: true });
    expect(judgeCodRemittance(15000n, 15000n)).toEqual({ ok: true });
  });

  it('refuses over-remittance and non-positive amounts', () => {
    expect(judgeCodRemittance(15001n, 15000n)).toEqual({
      ok: false,
      reason: 'exceeds_outstanding',
    });
    expect(judgeCodRemittance(0n, 15000n)).toEqual({
      ok: false,
      reason: 'amount_not_positive',
    });
    expect(judgeCodRemittance(100n, 0n)).toEqual({
      ok: false,
      reason: 'exceeds_outstanding',
    });
  });
});

describe('judgePayoutDecision', () => {
  it('allows deciding an open payout', () => {
    expect(judgePayoutDecision('requested', 9000n)).toEqual({ ok: true });
    expect(judgePayoutDecision('processing', 9000n)).toEqual({ ok: true });
  });

  it('refuses decided payouts, double-process included', () => {
    for (const status of ['paid', 'rejected', 'cancelled'] as const) {
      expect(judgePayoutDecision(status, 9000n)).toEqual({
        ok: false,
        reason: 'already_decided',
      });
    }
  });

  it('refuses deciding a remittance row', () => {
    expect(judgePayoutDecision('paid', -15000n)).toEqual({
      ok: false,
      reason: 'not_a_payout',
    });
  });
});
