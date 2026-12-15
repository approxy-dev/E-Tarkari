import { ApiClientError } from '@etarkari/shared/api-types';
import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  absoluteMoney,
  balanceView,
  earningStatusTone,
  formatExactMoney,
  groupEarningsByDay,
  isRemittance,
  judgeAccountRef,
  maskAccountRef,
  mergeMoneyPage,
  moneySign,
  payoutAttemptFor,
  payoutEligibility,
  payoutFingerprint,
  payoutRefusal,
  payoutStatusTone,
  type RiderPayout,
} from './rider-money';
import type { RiderBalance, RiderEarning } from './rider-ops';

/**
 * T10.08 pure logic: balance display/sign with the display
 * cross-check, payout eligibility mirroring the API's
 * judgePayoutRequest (bundle-all, no minimum, remit-first),
 * account-reference validation mirroring
 * CreateRiderPayoutBodySchema, the idempotency attempt
 * lifecycle, refusal mapping from server params, earnings
 * grouping on the Kathmandu calendar and status mapping.
 */

function balance(overrides: Partial<RiderBalance> = {}): RiderBalance {
  return {
    riderId: 'rider-1',
    earningsUnpaid: '0.00',
    openPayoutAmount: '0.00',
    codCollected: '0.00',
    codRemitted: '0.00',
    codOutstanding: '0.00',
    netPayable: '0.00',
    availableBalance: '0.00',
    paidOutTotal: '0.00',
    codToday: { date: '2026-12-14', orders: 0, codCollected: '0.00' },
    codRecentDays: [],
    ...overrides,
  };
}

function earning(overrides: Partial<RiderEarning> = {}): RiderEarning {
  return {
    id: 'earning-1',
    orderId: 'order-1',
    orderNumber: '1001',
    status: 'pending',
    baseFee: '45.00',
    distanceBonus: '0.00',
    tipAmount: '0.00',
    adjustment: '0.00',
    totalAmount: '45.00',
    payoutId: null,
    breakdown: null,
    deliveredAt: '2026-12-14T04:15:00.000Z',
    createdAt: '2026-12-14T04:15:00.000Z',
    ...overrides,
  };
}

describe('balance display and sign', () => {
  it('classifies positive, zero and negative net payable', () => {
    expect(moneySign('90.00')).toBe('positive');
    expect(moneySign('0.00')).toBe('zero');
    expect(moneySign('-60.00')).toBe('negative');
    expect(moneySign('-0.00')).toBe('zero');
  });

  it('cross-checks net and available in paisa without recomputing them', () => {
    const view = balanceView(
      balance({
        earningsUnpaid: '90.00',
        codCollected: '150.00',
        codOutstanding: '150.00',
        netPayable: '-60.00',
        availableBalance: '-60.00',
      }),
    );
    expect(view).toEqual({
      netSign: 'negative',
      codHeld: true,
      hasOpenPayout: false,
      consistent: true,
    });
    const inconsistent = balanceView(
      balance({ earningsUnpaid: '90.00', netPayable: '91.00', availableBalance: '91.00' }),
    );
    expect(inconsistent.consistent).toBe(false);
  });

  it('formats exact money with paisa, sign and localised digits', () => {
    expect(formatExactMoney('1234.50', 'en')).toBe('Rs 1,234.50');
    expect(formatExactMoney('-60.00', 'en')).toBe('-Rs 60.00');
    expect(formatExactMoney('90.00', 'ne')).toBe('Rs ९०.००');
    expect(absoluteMoney('-60.25')).toBe('60.25');
    expect(absoluteMoney('60.25')).toBe('60.25');
  });
});

describe('payout eligibility mirrors judgePayoutRequest', () => {
  it('bundles every unpaid earning with no minimum', () => {
    expect(
      payoutEligibility(
        balance({ earningsUnpaid: '0.01', netPayable: '0.01', availableBalance: '0.01' }),
      ),
    ).toEqual({ ok: true, bundleAmount: '0.01' });
  });

  it('refuses when nothing is unpaid', () => {
    expect(payoutEligibility(balance())).toEqual({
      ok: false,
      reason: 'nothing_to_pay_out',
      codOutstanding: null,
      openPayoutAmount: null,
    });
  });

  it('refuses while any COD cash is held, naming the amount to hand in', () => {
    expect(
      payoutEligibility(
        balance({
          earningsUnpaid: '90.00',
          codOutstanding: '150.00',
          netPayable: '-60.00',
          availableBalance: '-60.00',
        }),
      ),
    ).toEqual({
      ok: false,
      reason: 'cod_cash_held',
      codOutstanding: '150.00',
      openPayoutAmount: null,
    });
    // Even a paisa held blocks the full bundle (bundle > available).
    expect(
      payoutEligibility(
        balance({
          earningsUnpaid: '90.00',
          codOutstanding: '0.01',
          netPayable: '89.99',
          availableBalance: '89.99',
        }),
      ).ok,
    ).toBe(false);
  });

  it('refuses when everything unpaid is already bundled in an open payout', () => {
    expect(
      payoutEligibility(
        balance({
          earningsUnpaid: '90.00',
          openPayoutAmount: '90.00',
          netPayable: '90.00',
          availableBalance: '0.00',
        }),
      ),
    ).toEqual({
      ok: false,
      reason: 'open_payout_exists',
      codOutstanding: null,
      openPayoutAmount: '90.00',
    });
  });

  it('allows new earnings beside an open payout when no COD is held', () => {
    expect(
      payoutEligibility(
        balance({
          earningsUnpaid: '135.00',
          openPayoutAmount: '90.00',
          netPayable: '135.00',
          availableBalance: '45.00',
        }),
      ),
    ).toEqual({ ok: true, bundleAmount: '45.00' });
  });
});

describe('account reference validation mirrors the API schema', () => {
  it('requires a reference for bank/esewa/khalti and refuses one for cash', () => {
    expect(judgeAccountRef('esewa', '')).toEqual({ ok: false, error: 'required' });
    expect(judgeAccountRef('bank', '   ')).toEqual({ ok: false, error: 'required' });
    expect(judgeAccountRef('cash', '')).toEqual({ ok: true, accountRef: null });
    expect(judgeAccountRef('cash', '9800000000')).toEqual({
      ok: false,
      error: 'notAllowedForCash',
    });
  });

  it('enforces 6-100 chars and the account shape after trimming', () => {
    expect(judgeAccountRef('esewa', '12345')).toEqual({ ok: false, error: 'tooShort' });
    expect(judgeAccountRef('esewa', '1'.repeat(101))).toEqual({ ok: false, error: 'tooLong' });
    expect(judgeAccountRef('esewa', '98@0000000')).toEqual({ ok: false, error: 'shape' });
    expect(judgeAccountRef('esewa', '-980000000')).toEqual({ ok: false, error: 'shape' });
    expect(judgeAccountRef('bank', '  0123-4567/89.01  ')).toEqual({
      ok: true,
      accountRef: '0123-4567/89.01',
    });
  });

  it('converts Devanagari digits before judging', () => {
    expect(judgeAccountRef('khalti', '९८००००००००')).toEqual({
      ok: true,
      accountRef: '9800000000',
    });
  });

  it('masks like the API', () => {
    expect(maskAccountRef('9800004567')).toBe('****4567');
    expect(maskAccountRef('1234')).toBe('****');
  });
});

describe('idempotency attempt lifecycle', () => {
  it('reuses the key for the same payload and remints on change', () => {
    let minted = 0;
    const mint = () => `key-${(minted += 1)}`;
    const first = payoutAttemptFor(null, payoutFingerprint('esewa', '9800004567'), mint);
    const retry = payoutAttemptFor(first, payoutFingerprint('esewa', '9800004567'), mint);
    expect(retry).toBe(first);
    const changed = payoutAttemptFor(first, payoutFingerprint('khalti', '9800004567'), mint);
    expect(changed.key).not.toBe(first.key);
    const cash = payoutAttemptFor(changed, payoutFingerprint('cash', null), mint);
    expect(cash.key).not.toBe(changed.key);
  });
});

describe('refusal mapping', () => {
  const refusal = (code: string, params?: Record<string, string>) =>
    new ApiClientError({
      status: 422,
      code: code as never,
      messageKey: `errors.${code}`,
      params,
      requestId: null,
    });

  it('maps PAYOUT_EXCEEDS_BALANCE reasons with the server amounts', () => {
    expect(
      payoutRefusal(
        refusal('PAYOUT_EXCEEDS_BALANCE', {
          reason: 'cod_cash_held',
          bundleAmount: '90.00',
          availableBalance: '-60.00',
          codOutstanding: '150.00',
          openPayoutAmount: '0.00',
        }),
      ),
    ).toEqual({
      kind: 'exceedsBalance',
      reason: 'cod_cash_held',
      bundleAmount: '90.00',
      availableBalance: '-60.00',
      codOutstanding: '150.00',
      openPayoutAmount: '0.00',
    });
    expect(payoutRefusal(refusal('PAYOUT_EXCEEDS_BALANCE', { reason: 'mystery' }))).toMatchObject({
      kind: 'exceedsBalance',
      reason: 'exceeds_available_balance',
    });
  });

  it('maps idempotency conflicts and leaves the rest to the error funnel', () => {
    expect(payoutRefusal(refusal('IDEMPOTENCY_CONFLICT'))).toEqual({
      kind: 'idempotencyConflict',
    });
    expect(payoutRefusal(refusal('RATE_LIMITED'))).toEqual({ kind: 'other' });
    expect(payoutRefusal(new Error('boom'))).toEqual({ kind: 'other' });
  });
});

describe('earnings grouping', () => {
  it('groups by Kathmandu day, newest first, with shown-row totals', () => {
    const groups = groupEarningsByDay([
      earning({ id: 'e3', deliveredAt: '2026-12-14T04:15:00.000Z', totalAmount: '45.00' }),
      // 2026-12-14 00:45 Kathmandu — same day as e3 despite the UTC date.
      earning({ id: 'e2', deliveredAt: '2026-12-13T19:00:00.000Z', totalAmount: '60.25' }),
      // 2026-12-13 23:45 Kathmandu.
      earning({ id: 'e1', deliveredAt: '2026-12-13T18:00:00.000Z', totalAmount: '99.99' }),
    ]);
    expect(groups.map((group) => group.date)).toEqual(['2026-12-14', '2026-12-13']);
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['e3', 'e2']);
    expect(groups[0]?.totalAmount).toBe('105.25');
    expect(groups[1]?.totalAmount).toBe('99.99');
  });

  it('falls back to createdAt and handles signed adjustments in totals', () => {
    const groups = groupEarningsByDay([
      earning({ id: 'e1', deliveredAt: null, totalAmount: '-5.50' }),
      earning({ id: 'e2', totalAmount: '45.00' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.totalAmount).toBe('39.50');
  });

  it('merges keyset pages without duplicating rows', () => {
    const merged = mergeMoneyPage([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]);
    expect(merged.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('status mapping', () => {
  it('maps payout and earning statuses to tones', () => {
    expect(payoutStatusTone('paid')).toBe('green');
    expect(payoutStatusTone('requested')).toBe('orange');
    expect(payoutStatusTone('processing')).toBe('orange');
    expect(payoutStatusTone('rejected')).toBe('muted');
    expect(payoutStatusTone('cancelled')).toBe('muted');
    expect(earningStatusTone('paid')).toBe('green');
    expect(earningStatusTone('pending')).toBe('orange');
    expect(earningStatusTone('approved')).toBe('orange');
    expect(earningStatusTone('voided')).toBe('muted');
  });

  it('recognises remittance rows', () => {
    expect(isRemittance({ type: 'cod_remittance' } as RiderPayout)).toBe(true);
    expect(isRemittance({ type: 'payout' } as RiderPayout)).toBe(false);
  });

  it('resolves rider-money strings in both languages', () => {
    for (const locale of ['en', 'ne'] as const) {
      const t = createTranslator(locale);
      for (const key of [
        'mobile.riderMoneyBalanceTitle',
        'mobile.riderMoneyNetOwed',
        'mobile.riderMoneyCodGuidance',
        'mobile.riderMoneyPayoutAmountNote',
        'mobile.riderMoneyAccountHint',
        'mobile.riderMoneyBlockedCod',
        'mobile.riderMoneyRefusedCod',
        'mobile.riderMoneyStatusHint.rejected',
        'mobile.riderMoneyHistoryTitle',
        'console.admin.payouts.status.requested',
        'console.admin.payouts.method.esewa',
        'console.admin.payouts.type.cod_remittance',
        'console.admin.payouts.earningStatus.pending',
      ]) {
        expect(t(key), `${locale} ${key}`).not.toBe(key);
      }
    }
  });
});
