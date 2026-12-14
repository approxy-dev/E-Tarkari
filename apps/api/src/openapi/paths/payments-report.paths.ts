import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  PaymentsReportQuerySchema,
  PaymentsReportSchema,
} from '../schemas/payments-report.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the admin payments report (T5.09). The `x-roles`
 * value duplicates the controller's `@Roles('admin')`;
 * `compareRoutes` checks the two agree at boot.
 */

export function registerPaymentsReportPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/reports', 'payments'),
    operationId: 'getAdminPaymentsReport',
    summary: 'Payments report + money reconciliation findings (admin)',
    description:
      'Admin only. Aggregates for a whole-Asia/Kathmandu-day range ' +
      '(`from`/`to`, inclusive, at most 366 days; defaults to the last ' +
      '30 days): payments created in range by method/purpose/status, ' +
      'refunds queued in range by status, wallet ledger movements in ' +
      'range by reason with credits/debits split, and headline totals ' +
      '(collected split order vs wallet top-up, refunds processed in ' +
      'range, net). Beside the range, current values: the pending ' +
      'refund queue, total wallet liability, and the live ' +
      'reconciliation findings — orders whose stored payment status ' +
      'disagrees with their payments/refunds, wallets whose balance ' +
      'disagrees with their ledger, refunds pending over 48 hours — ' +
      'the same checks the nightly money-reconciliation job alerts ' +
      'on, computed in the same read-only snapshot. Report-only: ' +
      'nothing is auto-fixed. Money is NPR decimal strings; an ' +
      'inverted or over-long range is 422.',
    tags: ['admin', 'payments'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: PaymentsReportQuerySchema },
    responses: {
      200: {
        description: 'The payments report with current reconciliation findings.',
        content: { 'application/json': { schema: PaymentsReportSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
