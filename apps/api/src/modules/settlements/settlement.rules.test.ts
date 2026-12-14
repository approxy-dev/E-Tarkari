import { describe, expect, it } from 'vitest';
import {
  isSameSettlementPayload,
  judgeSettlementAmounts,
  judgeSettlementDecision,
  settlementPeriodDays,
  type SettlementPayloadFacts,
} from './settlement.rules.js';

/**
 * Pure settlement verdicts (T6.09): amount bounds, the decision
 * state machine, period arithmetic and the idempotent-replay
 * comparison. The DB guards behind them are proved by the SQL
 * suite and the e2e.
 */

describe('settlementPeriodDays', () => {
  it('counts inclusive days', () => {
    expect(settlementPeriodDays('2026-12-01', '2026-12-01')).toBe(1);
    expect(settlementPeriodDays('2026-12-01', '2026-12-31')).toBe(31);
    expect(settlementPeriodDays('2026-01-01', '2026-12-31')).toBe(365);
    expect(settlementPeriodDays('2024-01-01', '2024-12-31')).toBe(366);
  });

  it('is non-positive when inverted', () => {
    expect(settlementPeriodDays('2026-12-02', '2026-12-01')).toBe(0);
    expect(settlementPeriodDays('2026-12-31', '2026-12-01')).toBeLessThan(0);
  });
});

describe('judgeSettlementAmounts', () => {
  const base = {
    grossPaisa: 43000n,
    commissionPaisa: 4300n,
    refundPaisa: 0n,
    adjustmentPaisa: 0n,
  };

  it('derives the net as gross - commission - refund + adjustment', () => {
    expect(judgeSettlementAmounts(base)).toEqual({ ok: true, netPaisa: 38700n });
    expect(
      judgeSettlementAmounts({ ...base, refundPaisa: 5000n, adjustmentPaisa: -1000n }),
    ).toEqual({ ok: true, netPaisa: 32700n });
    expect(judgeSettlementAmounts({ ...base, adjustmentPaisa: 2500n })).toEqual({
      ok: true,
      netPaisa: 41200n,
    });
  });

  it('allows a zero net (a fully refunded batch is a real record)', () => {
    expect(judgeSettlementAmounts({ ...base, refundPaisa: 38700n })).toEqual({
      ok: true,
      netPaisa: 0n,
    });
  });

  it('refuses a negative refund deduction', () => {
    expect(judgeSettlementAmounts({ ...base, refundPaisa: -1n })).toEqual({
      ok: false,
      reason: 'refund_negative',
    });
  });

  it('bounds the adjustment by the batch gross in magnitude', () => {
    expect(judgeSettlementAmounts({ ...base, adjustmentPaisa: 43000n }).ok).toBe(true);
    expect(judgeSettlementAmounts({ ...base, adjustmentPaisa: 43001n })).toEqual({
      ok: false,
      reason: 'adjustment_exceeds_gross',
    });
    expect(judgeSettlementAmounts({ ...base, adjustmentPaisa: -43001n })).toEqual({
      ok: false,
      reason: 'adjustment_exceeds_gross',
    });
  });

  it('refuses a negative net', () => {
    expect(judgeSettlementAmounts({ ...base, refundPaisa: 38701n })).toEqual({
      ok: false,
      reason: 'net_negative',
    });
    // A within-gross negative adjustment can still sink the net.
    expect(judgeSettlementAmounts({ ...base, adjustmentPaisa: -40000n })).toEqual({
      ok: false,
      reason: 'net_negative',
    });
  });
});

describe('judgeSettlementDecision', () => {
  it('decides only open batches', () => {
    expect(judgeSettlementDecision('pending')).toEqual({ ok: true });
    expect(judgeSettlementDecision('processing')).toEqual({ ok: true });
    expect(judgeSettlementDecision('paid')).toEqual({ ok: false, reason: 'already_decided' });
    expect(judgeSettlementDecision('failed')).toEqual({ ok: false, reason: 'already_decided' });
  });
});

describe('isSameSettlementPayload', () => {
  const stored: SettlementPayloadFacts = {
    orderIds: ['order-a', 'order-b'],
    periodStart: '2026-12-01',
    periodEnd: '2026-12-07',
    refundPaisa: 5000n,
    requestedRefundPaisa: null,
    adjustmentPaisa: -1000n,
    note: 'weekly run',
  };

  it('matches the same payload, order ids as a set', () => {
    expect(
      isSameSettlementPayload(stored, {
        ...stored,
        orderIds: ['order-b', 'order-a'],
        requestedRefundPaisa: 5000n,
      }),
    ).toBe(true);
  });

  it('an omitted refundAmount matches whatever was derived', () => {
    expect(isSameSettlementPayload(stored, { ...stored, requestedRefundPaisa: null })).toBe(true);
    // Even when the stored deduction came from an explicit value:
    // "derive it" at replay time cannot re-derive the past.
    expect(
      isSameSettlementPayload(
        { ...stored, refundPaisa: 1234n },
        { ...stored, requestedRefundPaisa: null },
      ),
    ).toBe(true);
  });

  it('refuses a different explicit refund, adjustment, note or period', () => {
    expect(isSameSettlementPayload(stored, { ...stored, requestedRefundPaisa: 5001n })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, adjustmentPaisa: 0n })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, note: null })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, note: 'other' })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, periodEnd: '2026-12-08' })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, periodStart: null })).toBe(false);
  });

  it('refuses a different order set', () => {
    expect(isSameSettlementPayload(stored, { ...stored, orderIds: ['order-a'] })).toBe(false);
    expect(isSameSettlementPayload(stored, { ...stored, orderIds: ['order-a', 'order-c'] })).toBe(
      false,
    );
    expect(
      isSameSettlementPayload(stored, { ...stored, orderIds: ['order-a', 'order-b', 'order-c'] }),
    ).toBe(false);
  });
});
