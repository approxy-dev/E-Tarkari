import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { AdminOpsSummarySchema } from '../schemas/ops.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
} from './health.paths.js';

/**
 * Registers the ops summary (T11.07). The `x-roles` value
 * duplicates `AdminOpsController`'s class-level `@Roles('admin')`;
 * `compareRoutes` checks the two agree.
 */
export function registerOpsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/ops/summary', ''),
    operationId: 'getAdminOpsSummary',
    summary: 'Ops dashboard summary (admin)',
    description:
      'Admin only. One screen of operations: today (Asia/Kathmandu) orders ' +
      'placed/delivered/cancelled and GMV, payments paid and refunds ' +
      'processed, dispatch offers/accepts and riders online/busy; the live ' +
      'alert signals (inventory drift, refunds pending over 48h, low-stock ' +
      'count, stale ready orders, queue depths) read exactly as the ' +
      'alert-evaluation job judges them; readiness; and this process’s ' +
      'alert dispatch + maintenance-job health (on a split api/worker ' +
      'deployment those live on the worker — `evaluatedInThisProcess` says ' +
      'which truth the answer carries). Range history stays on ' +
      '`/admin/reports/*`; queue drill-down on `/admin/queues`. Counts and ' +
      'money totals only: no PII, ids, webhook URLs or DSNs.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The ops summary snapshot.',
        content: { 'application/json': { schema: AdminOpsSummarySchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
