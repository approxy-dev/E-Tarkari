import { Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import type {
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  RefundStatus,
  WalletTxnReason,
} from '@etarkari/shared/enums';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import { DbService } from '../../db/db.service.js';
import type {
  PaymentsReport,
  PaymentsReportQuery,
} from '../../openapi/schemas/payments-report.schema.js';
import { PaymentsReportRepository } from './payments-report.repository.js';
import { resolveReportRange } from './payments-report.rules.js';
import { runMoneyReconciliation } from './reconciliation.js';

/**
 * The admin payments report (T5.09): range aggregates plus the
 * current reconciliation findings, in one read-only
 * repeatable-read snapshot.
 *
 * Admin-only by the global `RolesGuard` and repeated here for
 * internal callers (the refunds pattern). The transaction is
 * opened with the admin as actor — there are no writes to
 * attribute, but a null actor is reserved for genuinely
 * actor-less work — and immediately set read-only: the report
 * *cannot* move money, and PostgreSQL enforces that rather
 * than this comment. Repeatable-read is what makes the
 * sections agree with each other and with the findings when a
 * payment lands mid-report.
 *
 * Range resolution is `payments-report.rules.ts`: Kathmandu
 * days, defaults, 366-day cap. A lone bound that resolves to an
 * inverted or over-long range refuses here with the same field
 * rules the schema uses when both bounds are present.
 */
@Injectable()
export class PaymentsReportService {
  constructor(
    private readonly db: DbService,
    private readonly reports: PaymentsReportRepository,
  ) {}

  async paymentsReport(
    caller: AuthenticatedUser,
    query: PaymentsReportQuery,
    now: Date = new Date(),
  ): Promise<PaymentsReport> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const resolved = resolveReportRange(query, now);
    if ('refusal' in resolved) {
      throw Errors.validation([
        { field: resolved.refusal === 'range_inverted' ? 'from' : 'to', rule: resolved.refusal },
      ]);
    }
    const { range } = resolved;

    return this.db.withTx(
      caller.id,
      async (client) => {
        const payments = await this.reports.paymentsByMethodStatus(client, range);
        const refunds = await this.reports.refundsByStatus(client, range);
        const walletMovements = await this.reports.walletMovements(client, range);
        const summary = await this.reports.summary(client, range);
        const reconciliation = await runMoneyReconciliation(client, now);

        return {
          from: range.from,
          to: range.to,
          timezone: DEFAULT_TIMEZONE,
          payments: payments.map((row) => ({
            method: row.method as PaymentMethod,
            purpose: row.purpose as PaymentPurpose,
            status: row.status as PaymentStatus,
            count: row.count,
            amount: row.amount,
          })),
          refunds: refunds.map((row) => ({
            status: row.status as RefundStatus,
            count: row.count,
            amount: row.amount,
          })),
          walletMovements: walletMovements.map((row) => ({
            reason: row.reason as WalletTxnReason,
            count: row.count,
            credits: row.credits,
            debits: row.debits,
            net: row.net,
          })),
          summary: {
            orderPaymentsCollected: summary.order_payments_collected,
            walletTopupsCollected: summary.wallet_topups_collected,
            refundsProcessed: summary.refunds_processed,
            netCollected: summary.net_collected,
            pendingRefundCount: summary.pending_refund_count,
            pendingRefundAmount: summary.pending_refund_amount,
            walletBalanceTotal: summary.wallet_balance_total,
            walletCount: summary.wallet_count,
          },
          reconciliation,
        };
      },
      { isolation: 'repeatable read', readOnly: true },
    );
  }
}
