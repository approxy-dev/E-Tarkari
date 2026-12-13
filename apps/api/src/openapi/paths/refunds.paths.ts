import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminRefundListQuerySchema,
  AdminRefundListResponseSchema,
  AdminRefundSchema,
  FailRefundBodySchema,
} from '../schemas/refunds.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the admin refund operations (T5.05). The `x-roles`
 * values duplicate the controller's `@Roles('admin')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const refundIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The refund id.' }),
});

const NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such refund.');
const CONFLICT_RESPONSE = errorResponse(
  '`REFUND_STATUS_CONFLICT`: the refund is already decided ' +
    '(params carry `fromStatus`/`toStatus`) — processed and failed ' +
    'are terminal, so a repeat decision never moves money twice.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerRefundsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/refunds', ''),
    operationId: 'listAdminRefunds',
    summary: 'List refunds (admin queue, oldest first)',
    description:
      'Admin only. Keyset pages oldest first — the refund waiting ' +
      'longest is first, and `status=pending` is the processing ' +
      'queue. Weight-adjustment and cancellation refunds the ' +
      'database queued appear automatically; there is no create. ' +
      'Each row carries the order, customer, original payment ' +
      '`method`, where processing sends the money ' +
      '(`destination`: wallet credit for wallet/COD, store credit ' +
      'for a store-credit return, back through the provider for ' +
      'eSewa/Khalti), the amount, reason and queue `ageSeconds`.',
    tags: ['admin', 'payments'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminRefundListQuerySchema },
    responses: {
      200: ok('One page of refunds, oldest first.', AdminRefundListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/refunds', '{id}'),
    operationId: 'getAdminRefund',
    summary: 'Get one refund (admin)',
    description: 'Admin only. The queue row in full, decided or pending.',
    tags: ['admin', 'payments'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: refundIdParam },
    responses: {
      200: ok('The refund.', AdminRefundSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/refunds', '{id}/process'),
    operationId: 'processAdminRefund',
    summary: 'Process a pending refund (admin)',
    description:
      'Admin only. Routes by the original payment method: a ' +
      'wallet, COD or store-credit refund credits the customer’s ' +
      'wallet (collected COD cash becomes wallet credit — it is ' +
      'never handed back through a rider); an eSewa/Khalti refund ' +
      'is asked of the provider adapter first and transitions ' +
      'only when the provider confirms, storing its ' +
      '`providerRef`. Until the adapters go live (T11.05) a ' +
      'provider refund answers 501 `NOT_IMPLEMENTED` and stays ' +
      '`pending`, unchanged. A provider that accepts without ' +
      'settling answers the still-`pending` refund with its ' +
      'reference recorded. `processedBy`/`processedAt` stamp the ' +
      'decision, the payment and order payment status sync, and ' +
      'the decision is audited. Processing an already-decided ' +
      'refund is 409 — it never credits twice. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin', 'payments'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: refundIdParam },
    responses: {
      200: ok(
        'The refund as decided — or still `pending` with a ' +
          '`providerRef` when the provider accepted without settling.',
        AdminRefundSchema,
      ),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      501: errorResponse(
        '`NOT_IMPLEMENTED`: the eSewa/Khalti adapter is not live ' +
          'yet (T11.05). The refund is unchanged and still ' +
          '`pending`; process it once the provider is live.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/refunds', '{id}/fail'),
    operationId: 'failAdminRefund',
    summary: 'Fail a pending refund (admin)',
    description:
      'Admin only. Terminal: a failed refund cannot later be ' +
      'processed, and its amount is freed under the refund cap ' +
      'so a corrected refund can be queued. The required ' +
      '`reason` is stored on the refund — the customer sees it ' +
      'on the order detail — and the decision is audited with ' +
      'the queued reason preserved. Failing an already-decided ' +
      'refund is 409. Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['admin', 'payments'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: refundIdParam,
      body: { content: { 'application/json': { schema: FailRefundBodySchema } } },
    },
    responses: {
      200: ok('The refund as failed.', AdminRefundSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
