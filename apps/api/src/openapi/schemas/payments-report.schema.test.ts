import { describe, expect, it } from 'vitest';
import { PaymentsReportQuerySchema, PaymentsReportSchema } from './payments-report.schema.js';

/**
 * Admin payments-report wire shapes (T5.09): the bounded
 * Kathmandu-day range query and the report with its live
 * reconciliation findings.
 */
describe('PaymentsReportQuerySchema', () => {
  it('accepts the bare route, one bound, and a bounded range', () => {
    expect(PaymentsReportQuerySchema.parse({})).toEqual({});
    expect(PaymentsReportQuerySchema.parse({ from: '2026-12-01' })).toEqual({
      from: '2026-12-01',
    });
    expect(PaymentsReportQuerySchema.parse({ from: '2026-12-01', to: '2026-12-14' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-14',
    });
  });

  it('refuses malformed and unreal dates, unknown keys', () => {
    expect(() => PaymentsReportQuerySchema.parse({ from: '14-12-2026' })).toThrow();
    expect(() => PaymentsReportQuerySchema.parse({ from: '2026-02-30' })).toThrow();
    expect(() => PaymentsReportQuerySchema.parse({ storeId: 'x' })).toThrow();
  });

  it('refuses inverted and over-long ranges when both bounds are present', () => {
    expect(() =>
      PaymentsReportQuerySchema.parse({ from: '2026-12-15', to: '2026-12-14' }),
    ).toThrow();
    expect(() =>
      PaymentsReportQuerySchema.parse({ from: '2024-01-01', to: '2025-01-01' }),
    ).toThrow();
    expect(PaymentsReportQuerySchema.parse({ from: '2024-01-01', to: '2024-12-31' })).toEqual({
      from: '2024-01-01',
      to: '2024-12-31',
    });
  });
});

describe('PaymentsReportSchema', () => {
  it('carries decimal-string aggregates and capped findings', () => {
    const report = PaymentsReportSchema.parse({
      from: '2026-11-15',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      payments: [{ method: 'esewa', purpose: 'order', status: 'paid', count: 2, amount: '400.00' }],
      refunds: [{ status: 'processed', count: 1, amount: '60.00' }],
      walletMovements: [
        { reason: 'topup', count: 1, credits: '500.00', debits: '0.00', net: '500.00' },
      ],
      summary: {
        orderPaymentsCollected: '400.00',
        walletTopupsCollected: '500.00',
        refundsProcessed: '60.00',
        netCollected: '840.00',
        pendingRefundCount: 1,
        pendingRefundAmount: '30.00',
        walletBalanceTotal: '1234.50',
        walletCount: 7,
      },
      reconciliation: {
        checkedAt: '2026-12-14T00:00:00.000Z',
        totalFindings: 1,
        orderPaymentStatusMismatches: { count: 0, truncated: false, items: [] },
        walletBalanceMismatches: {
          count: 1,
          truncated: false,
          items: [
            {
              userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              balance: '107.77',
              ledgerSum: '100.00',
              difference: '7.77',
            },
          ],
        },
        stalePendingRefunds: { count: 0, truncated: false, items: [] },
      },
    });
    expect(report.summary.netCollected).toBe('840.00');
    expect(report.reconciliation.walletBalanceMismatches.items[0]?.difference).toBe('7.77');
  });
});
