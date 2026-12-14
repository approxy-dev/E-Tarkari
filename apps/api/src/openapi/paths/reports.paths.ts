import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminOverviewReportSchema,
  AdminRidersReportSchema,
  ReportRangeQuerySchema,
  StoreSalesReportSchema,
} from '../schemas/reports.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the T7.08 reports. The `x-roles` values duplicate
 * the controllers' declarations; `compareRoutes` checks the
 * two agree at boot.
 */

const storeIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});

const STORE_NOT_FOUND_RESPONSE = {
  description:
    '`NOT_FOUND`: no such store, or the caller has no relationship ' +
    'to it (existence is not confirmed).',
  content: { 'application/json': { schema: ErrorEnvelopeSchema } },
};

const RANGE =
  'whole-Asia/Kathmandu-day range (`from`/`to`, inclusive, at most ' +
  '366 days; defaults to the last 30 days)';

export function registerReportsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/reports', 'overview'),
    operationId: 'getAdminOverviewReport',
    summary: 'Platform overview report (admin)',
    description:
      `Admin only. Aggregates for a ${RANGE}: orders placed in range ` +
      'by current status (every status, zero-filled) with the ' +
      'cancellation rate, and the delivered cohort’s money — GMV ' +
      '(settlement gross: goods after store-funded discount plus ' +
      'packaging, delivery fee and tax excluded), average order ' +
      'value, commission earned and delivery margin from ' +
      '`v_order_settlement` — plus refunds processed in range and ' +
      'new users by role, stores and riders created in range. ' +
      'Money is NPR decimal strings; an inverted or over-long ' +
      'range is 422.',
    tags: ['admin', 'reports'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: ReportRangeQuerySchema },
    responses: {
      200: {
        description: 'The admin overview report.',
        content: { 'application/json': { schema: AdminOverviewReportSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/reports', 'riders'),
    operationId: 'getAdminRidersReport',
    summary: 'Riders report: deliveries, earnings, COD outstanding (admin)',
    description:
      `Admin only. For a ${RANGE}: deliveries and the rider ` +
      'earnings they created, per rider and in total, beside each ' +
      'rider’s COD cash still held — a current value from ' +
      '`v_rider_balance`, not a range value. Rows are riders with ' +
      'deliveries in range or COD outstanding now, at most 100 ' +
      'with the true total; ids only, no names or phones. Money ' +
      'is NPR decimal strings; an inverted or over-long range ' +
      'is 422.',
    tags: ['admin', 'reports'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: ReportRangeQuerySchema },
    responses: {
      200: {
        description: 'The admin riders report.',
        content: { 'application/json': { schema: AdminRidersReportSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/reports/sales'),
    operationId: 'getStoreSalesReport',
    summary: 'Store sales report: daily orders/revenue, top products',
    description:
      `The store’s owner, managers and plain staff (and admins). ` +
      `For a ${RANGE}: one zero-filled row per day with orders ` +
      'placed that day and orders delivered that day with their ' +
      'settlement-gross revenue (goods after store-funded ' +
      'discount plus packaging; delivery fee and tax excluded), ' +
      'range totals, and the top 10 products by delivered line ' +
      'revenue. No commission or settlement-net figures — those ' +
      'stay owner/manager. Another store’s people answer 404. ' +
      'Money is NPR decimal strings; an inverted or over-long ' +
      'range is 422.',
    tags: ['stores', 'reports'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam, query: ReportRangeQuerySchema },
    responses: {
      200: {
        description: 'The store sales report.',
        content: { 'application/json': { schema: StoreSalesReportSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: STORE_NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
