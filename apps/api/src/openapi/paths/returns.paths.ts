import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminReturnListQuerySchema,
  ApproveReturnBodySchema,
  CreateReturnBodySchema,
  RejectReturnBodySchema,
  ReturnDetailSchema,
  ReturnListQuerySchema,
  ReturnListResponseSchema,
} from '../schemas/returns.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the return operations (T5.06): the customer claim,
 * list and detail, and the store review queue, detail and
 * decisions (admin override on the same store routes). The
 * `x-roles` values duplicate the controllers' `@Roles`;
 * `compareRoutes` checks the two agree at boot. Plain staff reach
 * the store routes and are refused decisions by the service
 * (403) — the role declaration is the audience, the
 * manager/staff split is the service's, as with store orders.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

const orderIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The delivered order id.' }),
});
const returnIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The return id.' }),
});
const storeIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});
const storeReturnParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  returnId: z.string().uuid().openapi({ description: 'The return id.' }),
});

const ORDER_NOT_FOUND = errorResponse(
  '`NOT_FOUND`: no such order for this customer (another customer’s ' +
    'order is the same answer).',
);
const RETURN_NOT_FOUND = errorResponse(
  '`NOT_FOUND`: no such return in this scope (another customer’s or ' +
    'another store’s return is the same answer).',
);
const NOT_ELIGIBLE = errorResponse(
  '`RETURN_NOT_ELIGIBLE`: the claim is refused — order not delivered, ' +
    'an item’s claim window closed, the item’s frozen policy does not ' +
    'admit the resolution, or cumulative claims exceed the fulfilled ' +
    'quantity. Params carry `reason` and, per item, `orderItemId`. ' +
    'Also `VALIDATION_ERROR` for a malformed body, duplicate lines, ' +
    'or a photo upload id that is not the caller’s own confirmed ' +
    '`return_photo` upload.',
);
const STATUS_CONFLICT = errorResponse(
  '`RETURN_STATUS_CONFLICT`: the return’s current status does not ' +
    'allow that transition (params carry `fromStatus`/`toStatus`) — ' +
    'decisions are never replayed, so a repeat complete never writes ' +
    'a second refund or replacement order.',
);
const STORE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;

export function registerReturnsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'orders/{id}/returns'),
    operationId: 'createReturn',
    summary: 'Claim a return against a delivered order',
    description:
      'Customer only, own delivered order only. Each claimed line must ' +
      'be inside its claim window (hours from delivery, frozen at sale ' +
      'time), its frozen policy must admit the resolution (money ' +
      'resolutions need a refundable item, replacement a returnable ' +
      'one), and cumulative claims against a line never exceed the ' +
      'fulfilled quantity — rejected claims free their quantities. ' +
      '`amount` in the answer is the claimed share: line totals less ' +
      'their pro-rata share of the order coupon, times ' +
      'claimed/fulfilled quantity, floored to the paisa; delivery ' +
      'fee, tax and packaging are not refunded. Evidence photos are ' +
      'confirmed `return_photo` upload ids owned by the caller ' +
      '(private; download through `/me/uploads/:id/download`). ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['returns'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: CreateReturnBodySchema } } },
    },
    responses: {
      201: ok('The return as requested.', ReturnDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: ORDER_NOT_FOUND,
      422: NOT_ELIGIBLE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'returns'),
    operationId: 'listMyReturns',
    summary: 'List my returns (newest first)',
    description:
      'Customer only. Keyset pages newest first, optionally one status. ' +
      'Each row carries the claimed `amount`, the settlement ids once ' +
      'completed (`refundId` / `replacementOrderId`), and the review ' +
      'note — a rejection reason is visible here.',
    tags: ['returns'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: ReturnListQuerySchema },
    responses: {
      200: ok('One page of returns, newest first.', ReturnListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'returns/{id}'),
    operationId: 'getMyReturn',
    summary: 'Get one of my returns',
    description:
      'Customer only. The claim in full: lines with their claimed ' +
      'shares, evidence photo upload ids (private — download as owner ' +
      'through `/me/uploads/:id/download`), review state and settlement.',
    tags: ['returns'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: returnIdParam },
    responses: {
      200: ok('The return.', ReturnDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: RETURN_NOT_FOUND,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/returns', ''),
    operationId: 'listAdminReturns',
    summary: 'List all returns (admin review queue, oldest first)',
    description:
      'Admin only. The global returns queue (T7.04): every store’s ' +
      'claims, keyset pages oldest first, `status=requested` is the ' +
      'review queue behind the `returns` count in `GET /admin/queues`, ' +
      'optionally scoped with `storeId`. Read-only — decisions stay on ' +
      'the store routes, where the admin override already lives.',
    tags: ['admin', 'returns'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminReturnListQuerySchema },
    responses: {
      200: ok('One page of returns, oldest first.', ReturnListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/returns'),
    operationId: 'listStoreReturns',
    summary: 'List store returns (review queue, oldest first)',
    description:
      'Admin, the store owner, or store staff. Keyset pages oldest ' +
      'first — the claim waiting longest is first, and ' +
      '`status=requested` is the review queue. A store the caller ' +
      'does not belong to is the ownership 404.',
    tags: ['returns', 'stores'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam, query: ReturnListQuerySchema },
    responses: {
      200: ok('One page of returns, oldest first.', ReturnListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: RETURN_NOT_FOUND,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/returns/{returnId}'),
    operationId: 'getStoreReturn',
    summary: 'Get one store return',
    description:
      'Admin, the store owner, or store staff. The claim in full, ' +
      'including the customer’s phone and evidence photo upload ids ' +
      '(the bytes download through `/me/uploads/:id/download` for the ' +
      'photo’s owner or an admin — photos are private).',
    tags: ['returns', 'stores'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeReturnParams },
    responses: {
      200: ok('The return.', ReturnDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: RETURN_NOT_FOUND,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  const decisions = [
    {
      action: 'approve',
      operationId: 'approveStoreReturn',
      summary: 'Approve a requested return',
      description:
        'Store owner/manager or admin (plain staff 403). ' +
        '`requested → approved`, stamping reviewer and the optional ' +
        'note the customer sees. Cookie-authenticated callers must ' +
        'send the CSRF header.',
      body: ApproveReturnBodySchema,
      extra: {},
    },
    {
      action: 'reject',
      operationId: 'rejectStoreReturn',
      summary: 'Reject a return',
      description:
        'Store owner/manager or admin (plain staff 403). Terminal: ' +
        'the required `reason` is stored as the review note the ' +
        'customer sees, and the claimed quantities are freed for a ' +
        'corrected claim inside the window. Rejecting is allowed ' +
        'from `requested`, `approved` and `pickup_scheduled`, never ' +
        'once goods are `received`. Cookie-authenticated callers ' +
        'must send the CSRF header.',
      body: RejectReturnBodySchema,
      extra: {},
    },
    {
      action: 'schedule-pickup',
      operationId: 'scheduleStoreReturnPickup',
      summary: 'Schedule return pickup',
      description:
        'Any store staff, owner, manager or admin. ' +
        '`approved → pickup_scheduled`: the physical walk is staff ' +
        'work. Optional — completion settles from any approved state. ' +
        'Cookie-authenticated callers must send the CSRF header.',
      body: undefined,
      extra: {},
    },
    {
      action: 'receive',
      operationId: 'receiveStoreReturn',
      summary: 'Mark returned goods received',
      description:
        'Any store staff, owner, manager or admin. `approved` or ' +
        '`pickup_scheduled → received`. Optional tracking: spoiled ' +
        'produce verified by photo need not travel, and completion ' +
        'settles from any approved state. Once received, the return ' +
        'can no longer be rejected. Cookie-authenticated callers ' +
        'must send the CSRF header.',
      body: undefined,
      extra: {},
    },
    {
      action: 'complete',
      operationId: 'completeStoreReturn',
      summary: 'Complete a return and settle it',
      description:
        'Store owner/manager or admin (plain staff 403). ' +
        '`approved`/`pickup_scheduled`/`received → completed`, ' +
        'settling in the same transaction: a `refund` or ' +
        '`store_credit` claim queues a pending refund of the claimed ' +
        '`amount` (money moves when an admin processes it — wallet ' +
        'credit for wallet/COD/store-credit, back through the ' +
        'provider otherwise); a `replacement` claim creates a ' +
        'zero-total replacement order for the claimed quantities, ' +
        'stock reserved like a normal order. A refund beyond the ' +
        'amount paid refuses completion whole (409 ' +
        '`PAYMENT_AMOUNT_MISMATCH`, return uncompleted); insufficient ' +
        'replacement stock likewise (409 `OUT_OF_STOCK`). A zero ' +
        'claimed amount completes without a refund row. ' +
        'Cookie-authenticated callers must send the CSRF header.',
      body: undefined,
      extra: {
        409: errorResponse(
          '`RETURN_STATUS_CONFLICT` (wrong status for completion), ' +
            '`PAYMENT_AMOUNT_MISMATCH` (the refund would exceed the ' +
            'amount paid), or `OUT_OF_STOCK` (the replacement cannot ' +
            'be stocked). The return is unchanged and uncompleted.',
        ),
      },
    },
  ] as const;

  for (const decision of decisions) {
    registry.registerPath({
      method: 'post',
      path: servedPath('stores', `{id}/returns/{returnId}/${decision.action}`),
      operationId: decision.operationId,
      summary: decision.summary,
      description: decision.description,
      tags: ['returns', 'stores'],
      'x-roles': [...STORE_ROLES],
      security: [{ bearerAuth: [] }],
      request: {
        params: storeReturnParams,
        ...(decision.body === undefined
          ? {}
          : { body: { content: { 'application/json': { schema: decision.body } } } }),
      },
      responses: {
        200: ok('The return as decided.', ReturnDetailSchema),
        401: UNAUTHORIZED_RESPONSE,
        403: FORBIDDEN_RESPONSE,
        404: RETURN_NOT_FOUND,
        ...(decision.action === 'complete' ? decision.extra : { 409: STATUS_CONFLICT }),
        422: VALIDATION_ERROR_RESPONSE,
        ...COMMON_ERROR_RESPONSES,
      },
    });
  }
}
