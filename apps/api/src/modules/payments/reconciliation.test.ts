import { describe, expect, it } from 'vitest';
import type { TxClient } from '../../db/db.service.js';
import {
  RECONCILIATION_FINDINGS_LIMIT,
  runMoneyReconciliation,
  STALE_PENDING_REFUND_HOURS,
} from './reconciliation.js';

/**
 * Money reconciliation checks (T5.09) against a fake client:
 * row mapping, the true-count/truncation contract, and the
 * bound parameters (the 48-hour stale boundary is the injected
 * clock, never SQL `now()`). The SQL itself — the expected
 * status ladder mirroring `recompute_payment_status`, the
 * wallet full join — is proven against real PostgreSQL in
 * `test/payments-report.e2e.test.ts` with owner-corrupted rows.
 */

const NOW = new Date('2026-12-14T00:00:00.000Z');

function fakeClient(rowSets: unknown[][]): {
  client: TxClient;
  queries: Array<{ text: string; params: readonly unknown[] }>;
} {
  const queries: Array<{ text: string; params: readonly unknown[] }> = [];
  let call = 0;
  const client = {
    query: async (text: string, params: readonly unknown[] = []) => {
      queries.push({ text, params });
      const rows = rowSets[call] ?? [];
      call += 1;
      return { rows, rowCount: rows.length };
    },
  } as unknown as TxClient;
  return { client, queries };
}

describe('runMoneyReconciliation', () => {
  it('clean data is zero findings in all three checks', async () => {
    const { client, queries } = fakeClient([[], [], []]);
    const findings = await runMoneyReconciliation(client, NOW);
    expect(findings).toEqual({
      checkedAt: NOW.toISOString(),
      totalFindings: 0,
      orderPaymentStatusMismatches: { count: 0, truncated: false, items: [] },
      walletBalanceMismatches: { count: 0, truncated: false, items: [] },
      stalePendingRefunds: { count: 0, truncated: false, items: [] },
    });
    expect(queries).toHaveLength(3);
    // The stale boundary binds the injected clock and the 48h
    // threshold; the cap binds the findings limit.
    expect(queries[2]?.params).toEqual([NOW, STALE_PENDING_REFUND_HOURS, 100]);
    expect(queries[0]?.params).toEqual([RECONCILIATION_FINDINGS_LIMIT]);
  });

  it('maps rows, keeps decimal strings, and reports truncation from the window count', async () => {
    const { client } = fakeClient([
      [
        {
          order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          order_number: '1042',
          expected_status: 'partially_refunded',
          actual_status: 'pending',
          order_total: '200.00',
          paid_total: '200.00',
          refunded_total: '60.00',
          total_count: 3,
        },
      ],
      [
        {
          user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          balance: null,
          ledger_sum: '25.50',
          difference: '-25.50',
          total_count: 1,
        },
      ],
      [
        {
          refund_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          order_number: '1042',
          amount: '30.00',
          created_at: '2026-12-11T00:00:00.000Z',
          age_seconds: 259_200,
          total_count: 1,
        },
      ],
    ]);
    const findings = await runMoneyReconciliation(client, NOW, 1);
    expect(findings.totalFindings).toBe(5);
    expect(findings.orderPaymentStatusMismatches).toEqual({
      count: 3,
      truncated: true,
      items: [
        {
          orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          orderNumber: '1042',
          expectedStatus: 'partially_refunded',
          actualStatus: 'pending',
          orderTotal: '200.00',
          paidTotal: '200.00',
          refundedTotal: '60.00',
        },
      ],
    });
    expect(findings.walletBalanceMismatches.items[0]).toEqual({
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      balance: null,
      ledgerSum: '25.50',
      difference: '-25.50',
    });
    expect(findings.stalePendingRefunds.items[0]?.ageSeconds).toBe(259_200);
    expect(findings.stalePendingRefunds.truncated).toBe(false);
  });
});
