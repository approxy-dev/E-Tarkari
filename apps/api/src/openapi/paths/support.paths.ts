import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  ReportOrderIssueBodySchema,
  ReportOrderIssueResponseSchema,
  SupportInfoSchema,
} from '../schemas/support.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the support operations (T7.09). The `x-roles`
 * values duplicate the controllers' `@Public()` /
 * `@Roles('customer')`; `compareRoutes` checks the two agree
 * at boot.
 */
export function registerSupportPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('app', 'support'),
    operationId: 'getAppSupport',
    summary: 'Support contact information',
    description:
      'The published support phone from the `support_phone` platform ' +
      'setting ("" when none is configured; hide the call action). ' +
      'Public, like `GET /app/config`: a customer who cannot sign in ' +
      'is exactly who needs it. No support email or hours exist in ' +
      'settings, so none are published. Briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`); the origin reads the ' +
      'setting per request.',
    tags: ['app'],
    'x-roles': ['public'],
    responses: {
      200: {
        description: 'The current support contact information.',
        content: { 'application/json': { schema: SupportInfoSchema } },
        headers: {
          'Cache-Control': {
            description: '`public, max-age=30, stale-while-revalidate=60`.',
            schema: { type: 'string' },
          },
        },
      },
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', '{id}/report-issue'),
    operationId: 'reportOrderIssue',
    summary: 'Report an issue with one of my orders',
    description:
      'Files a support issue on the caller’s own order, in any ' +
      'status (in-flight, delivered, cancelled): the report is ' +
      'recorded on the admin audit trail and every live admin gets ' +
      'an in-app notification (order number + category only — the ' +
      'description is read by admins on the trail, never pushed). ' +
      'One report per order + category per Asia/Kathmandu day: a ' +
      'repeat the same day answers 200 with the original reference ' +
      'and `deduplicated: true`, writing nothing (the new ' +
      'description is discarded — call support to add detail). A ' +
      'different category, or the same category on a later day, is ' +
      'a new report. Another customer’s order is the same 404 as a ' +
      'missing one. Cookie-authenticated callers must send the ' +
      'CSRF header.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      body: {
        required: true,
        content: { 'application/json': { schema: ReportOrderIssueBodySchema } },
      },
    },
    responses: {
      201: {
        description: 'The report was filed; `referenceId` quotes it to support.',
        content: { 'application/json': { schema: ReportOrderIssueResponseSchema } },
      },
      200: {
        description:
          'Already reported today for this order + category: the ' +
          'original report replays with `deduplicated: true`.',
        content: { 'application/json': { schema: ReportOrderIssueResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: {
        description: '`NOT_FOUND`: no such order of the caller’s.',
        content: { 'application/json': { schema: ErrorEnvelopeSchema } },
      },
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
