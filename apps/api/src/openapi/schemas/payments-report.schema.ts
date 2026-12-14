import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import {
  PAYMENT_METHODS,
  PAYMENT_PURPOSES,
  PAYMENT_STATUSES,
  REFUND_STATUSES,
  WALLET_TXN_REASONS,
} from '@etarkari/shared/enums';
import { DATE_STRING, isCalendarDate } from '../../modules/batches/batch-rules.js';
import { MAX_REPORT_DAYS, reportRangeDays } from '../../modules/payments/payments-report.rules.js';
import { registry, z } from '../registry.js';

/**
 * Admin payments-report schemas (T5.09):
 * `GET /admin/reports/payments?from&to`.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §9:
 *
 *   - **Whole Kathmandu days, inclusive, bounded.** `from`/`to`
 *     are `YYYY-MM-DD` calendar dates in `Asia/Kathmandu` (the
 *     boundary T7.08's reports will share); both optional
 *     (`to` = today, `from` = 30 days ending at `to`); the span
 *     is capped at 366 days. An inverted or over-long range is a
 *     422 `VALIDATION_ERROR` naming the fields — no new error
 *     code, because the refusal is shape, not state.
 *   - **One timestamp basis per section**, stated on each field:
 *     payments and refunds by `created_at`, the summary's
 *     processed-refund total by `processed_at`, wallet movements
 *     by ledger `created_at`. The pending-refund queue, wallet
 *     liability and reconciliation findings are *current* values
 *     beside the range, labelled as such.
 *   - **Findings ride the report.** The reconciliation section
 *     is computed live in the same read-only snapshot as the
 *     aggregates — the same checks the nightly
 *     `money-reconciliation` job alerts on — so an admin who
 *     sees the alert can open the report and see exactly what
 *     disagrees, without a persisted findings table to keep
 *     honest. Lists are capped at 100 per check with the true
 *     count alongside.
 *   - **Money is decimal strings** throughout (roadmap §3 rule
 *     10); counts are ints. Only method/status/purpose
 *     combinations that occur are returned — a missing row is
 *     zero.
 */

const reportDate = (description: string) =>
  z
    .string()
    .regex(DATE_STRING)
    .refine(isCalendarDate, 'must be a real calendar date')
    .openapi({ description, example: '2026-12-01' });

export const PaymentsReportQuerySchema = registry.register(
  'PaymentsReportQuery',
  z
    .object({
      from: reportDate(
        'First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. ' +
          'Defaults to 30 days ending at `to`.',
      ).optional(),
      to: reportDate(
        'Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. ' +
          'Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.',
      ).optional(),
    })
    .strict()
    .superRefine((query, ctx) => {
      if (query.from === undefined || query.to === undefined) return;
      const days = reportRangeDays({ from: query.from, to: query.to });
      if (days < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['from'],
          message: '`from` must not be after `to`',
        });
      } else if (days > MAX_REPORT_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `range may not exceed ${MAX_REPORT_DAYS} days`,
        });
      }
    })
    .openapi({
      description:
        'Admin payments-report query. Whole Asia/Kathmandu days, inclusive ' +
        'at both ends, at most 366 days.',
      additionalProperties: false,
    }),
);
export type PaymentsReportQuery = z.infer<typeof PaymentsReportQuerySchema>;

const money = (description: string) => z.string().describe(description);

export const PaymentAggregateSchema = registry.register(
  'PaymentAggregate',
  z
    .object({
      method: z.enum(PAYMENT_METHODS),
      purpose: z
        .enum(PAYMENT_PURPOSES)
        .describe('`order` payments, or `wallet_topup` payments funding a wallet.'),
      status: z.enum(PAYMENT_STATUSES).describe('The payments’ current status.'),
      count: z.number().int(),
      amount: money('Sum of payment amounts, NPR decimal string.'),
    })
    .openapi({
      description:
        'Payments created in the range for one method/purpose/status. ' +
        'Combinations with no payments are omitted, not zero-filled.',
      additionalProperties: false,
    }),
);
export type PaymentAggregate = z.infer<typeof PaymentAggregateSchema>;

export const RefundAggregateSchema = registry.register(
  'RefundAggregate',
  z
    .object({
      status: z.enum(REFUND_STATUSES).describe('The refunds’ current status.'),
      count: z.number().int(),
      amount: money('Sum of refund amounts, NPR decimal string.'),
    })
    .openapi({
      description: 'Refunds queued (created) in the range for one status.',
      additionalProperties: false,
    }),
);
export type RefundAggregate = z.infer<typeof RefundAggregateSchema>;

export const WalletMovementAggregateSchema = registry.register(
  'WalletMovementAggregate',
  z
    .object({
      reason: z.enum(WALLET_TXN_REASONS),
      count: z.number().int(),
      credits: money('Sum of positive ledger entries, NPR decimal string.'),
      debits: money('Sum of negative ledger entries as a positive amount, NPR decimal string.'),
      net: money('Credits minus debits, signed NPR decimal string.'),
    })
    .openapi({
      description:
        'Wallet ledger entries created in the range for one reason — ' +
        '`topup` credits, `order_payment` debits, `refund`/`store_credit` ' +
        'credits are visible separately, never netted away.',
      additionalProperties: false,
    }),
);
export type WalletMovementAggregate = z.infer<typeof WalletMovementAggregateSchema>;

export const PaymentsReportSummarySchema = registry.register(
  'PaymentsReportSummary',
  z
    .object({
      orderPaymentsCollected: money(
        'Order payments created in range whose money was taken ' +
          '(paid/partially_refunded/refunded), NPR decimal string.',
      ),
      walletTopupsCollected: money(
        'Wallet top-up payments created in range whose money was taken, NPR decimal string.',
      ),
      refundsProcessed: money('Refunds processed in range (by processed_at), NPR decimal string.'),
      netCollected: money(
        'Collected (order + top-up) minus refunds processed; may be ' +
          'negative when a refund settles in range for a payment created ' +
          'before it. Signed NPR decimal string.',
      ),
      pendingRefundCount: z
        .number()
        .int()
        .describe('Refunds currently pending, all ages — a current value, not a range value.'),
      pendingRefundAmount: money(
        'Amount currently pending in the refund queue, NPR decimal string.',
      ),
      walletBalanceTotal: money(
        'Sum of all wallet balances right now — the platform’s wallet ' +
          'liability. A current value, not a range value.',
      ),
      walletCount: z.number().int().describe('Wallets that exist right now.'),
    })
    .openapi({ description: 'The report’s headline totals.', additionalProperties: false }),
);
export type PaymentsReportSummary = z.infer<typeof PaymentsReportSummarySchema>;

export const OrderPaymentStatusMismatchSchema = registry.register(
  'OrderPaymentStatusMismatch',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      expectedStatus: z
        .enum(PAYMENT_STATUSES)
        .describe('The status the payments/refunds derive — what recompute would write.'),
      actualStatus: z.enum(PAYMENT_STATUSES).describe('The status stored on the order.'),
      orderTotal: money('Order total, NPR decimal string.'),
      paidTotal: money('Sum of paid/partially-refunded/refunded payments, NPR decimal string.'),
      refundedTotal: money('Sum of processed refunds, NPR decimal string.'),
    })
    .openapi({
      description: 'One order whose stored payment status disagrees with its money rows.',
      additionalProperties: false,
    }),
);
export type OrderPaymentStatusMismatch = z.infer<typeof OrderPaymentStatusMismatchSchema>;

export const WalletBalanceMismatchSchema = registry.register(
  'WalletBalanceMismatch',
  z
    .object({
      userId: z.string().uuid(),
      balance: money('Stored wallet balance, NPR decimal string.')
        .nullable()
        .describe('Null when ledger rows exist with no wallet row.'),
      ledgerSum: money('Sum of the wallet ledger, signed NPR decimal string.'),
      difference: money('Balance minus ledger sum, signed NPR decimal string.'),
    })
    .openapi({
      description: 'One wallet whose balance disagrees with its ledger sum.',
      additionalProperties: false,
    }),
);
export type WalletBalanceMismatch = z.infer<typeof WalletBalanceMismatchSchema>;

export const StalePendingRefundSchema = registry.register(
  'StalePendingRefund',
  z
    .object({
      refundId: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      amount: money('Refund amount, NPR decimal string.'),
      createdAt: z.string().describe('When the refund was queued, ISO 8601 UTC.'),
      ageSeconds: z.number().int().describe('Seconds the refund has waited.'),
    })
    .openapi({
      description: 'One refund pending for more than 48 hours.',
      additionalProperties: false,
    }),
);
export type StalePendingRefund = z.infer<typeof StalePendingRefundSchema>;

function findingList<T extends z.ZodType>(item: T, description: string) {
  return z
    .object({
      count: z.number().int().describe('True number of findings, capped list or not.'),
      truncated: z.boolean().describe('True when `items` was capped below `count`.'),
      items: z.array(item).describe('At most 100 findings.'),
    })
    .openapi({ description, additionalProperties: false });
}

export const MoneyReconciliationSchema = registry.register(
  'MoneyReconciliation',
  z
    .object({
      checkedAt: z.string().describe('When the checks ran, ISO 8601 UTC.'),
      totalFindings: z
        .number()
        .int()
        .describe('Sum of the three counts. Zero is the only healthy answer.'),
      orderPaymentStatusMismatches: findingList(
        OrderPaymentStatusMismatchSchema,
        'Orders whose stored payment status disagrees with their payments/refunds.',
      ),
      walletBalanceMismatches: findingList(
        WalletBalanceMismatchSchema,
        'Wallets whose balance disagrees with their ledger sum.',
      ),
      stalePendingRefunds: findingList(
        StalePendingRefundSchema,
        'Refunds pending for more than 48 hours, oldest first.',
      ),
    })
    .openapi({
      description:
        'Current money-reconciliation findings, computed live in the same ' +
        'snapshot as the aggregates — the same checks the nightly ' +
        'money-reconciliation job alerts on. Not range-bound: a discrepancy ' +
        'is a discrepancy whenever it was created. Report-only: nothing ' +
        'here auto-fixes a status or a balance.',
      additionalProperties: false,
    }),
);
export type MoneyReconciliationReport = z.infer<typeof MoneyReconciliationSchema>;

export const PaymentsReportSchema = registry.register(
  'PaymentsReport',
  z
    .object({
      from: z.string().describe('Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.'),
      to: z.string().describe('Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.'),
      timezone: z.literal(DEFAULT_TIMEZONE),
      payments: z.array(PaymentAggregateSchema),
      refunds: z.array(RefundAggregateSchema),
      walletMovements: z.array(WalletMovementAggregateSchema),
      summary: PaymentsReportSummarySchema,
      reconciliation: MoneyReconciliationSchema,
    })
    .openapi({
      description:
        'The admin payments report for a Kathmandu date range, with ' +
        'current reconciliation findings beside it.',
      additionalProperties: false,
    }),
);
export type PaymentsReport = z.infer<typeof PaymentsReportSchema>;
