import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { AdminQueuesResponseSchema } from '../schemas/admin-queues.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
} from './health.paths.js';

/**
 * Registers the approval-queue summary (T7.04). The `x-roles`
 * value duplicates `AdminQueuesController`'s class-level
 * `@Roles('admin')`; `compareRoutes` checks the two agree.
 */
export function registerAdminQueuesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/queues', ''),
    operationId: 'getAdminQueues',
    summary: 'Approval-queue summary (admin)',
    description:
      'Admin only. One snapshot of every back-office queue — pending ' +
      'stores, pending offers, pending rider KYC, pending refunds (with ' +
      'the >48h stale subset), requested returns, requested rider ' +
      'payouts, pending settlements, unconfirmed failed-delivery ' +
      'reports, stale ready orders and today’s customer support ' +
      'issue reports — each as a count plus the ' +
      'oldest waiting item’s queue-entry instant (`oldestAt`, null ' +
      'when empty). All counts are read in one statement against ' +
      '`generatedAt`, and each matches its underlying list’s queue ' +
      'filter (e.g. `stores` is `GET /admin/stores?status=pending`). ' +
      'Counts and timestamps only: no PII, ids or amounts.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The queue summary snapshot.',
        content: { 'application/json': { schema: AdminQueuesResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
