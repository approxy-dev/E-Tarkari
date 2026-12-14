import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  ConfirmDeliveryFailureBodySchema,
  DropOrderBodySchema,
  FailedDeliveryConfirmationSchema,
  ReportDeliveryFailureBodySchema,
  RiderCurrentOrderSchema,
  RiderDeliveryCompletionSchema,
  RiderOrderDropResultSchema,
  VerifyDeliveryCodeBodySchema,
} from '../schemas/rider.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the delivery-execution operations (T6.06): the
 * rider's current order, picked-up, verify-code, delivered,
 * drop and failed-delivery report, plus the admin/store
 * failed-delivery confirm. The `x-roles` values duplicate the
 * controllers' `@Roles(...)`; `compareRoutes` checks the two
 * agree at boot.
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
  id: z.string().uuid().openapi({ description: 'The assigned order id.' }),
});

const confirmParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  orderId: z.string().uuid().openapi({ description: 'The reported order id.' }),
});

export function registerDeliveryPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/orders/current'),
    operationId: 'getRiderCurrentOrder',
    summary: 'Get my active delivery',
    description:
      'Rider role only; 404 before onboarding and when no delivery ' +
      'is active. The assigned/picked-up order with pickup store, ' +
      'drop-off, items, payment method and the COD amount to ' +
      'collect. The customer is named by first name only and the ' +
      'phone is masked until pickup, full after. The delivery ' +
      'code is never returned — only its hash exists server-side.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: ok('The active delivery.', RiderCurrentOrderSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: not onboarded, or no active delivery.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/orders/{id}/picked-up'),
    operationId: 'pickUpRiderOrder',
    summary: 'Mark my assigned order picked up',
    description:
      'Rider role only, own assigned order only (another rider’s ' +
      'is 404). Moves `rider_assigned` to `picked_up` and ' +
      'unmasks the customer phone in the answer. Repeating while ' +
      'picked up is an idempotent success. No body. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { params: orderIdParam },
    responses: {
      200: ok('Picked up; phone unmasked.', RiderCurrentOrderSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order for this rider.'),
      409: errorResponse('`INVALID_ORDER_STATE`: the order is not `rider_assigned`.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/orders/{id}/verify-code'),
    operationId: 'verifyRiderDeliveryCode',
    summary: 'Verify the customer delivery code',
    description:
      'Rider role only, own picked-up order only. Judges the ' +
      '4-digit code against the stored HMAC and stamps ' +
      '`deliveryVerifiedAt`, which delivery requires. A wrong ' +
      'code is 422 `DELIVERY_CODE_INVALID` and spends one of the ' +
      'order’s attempts (rate-limited per order and rider); ' +
      'exhausting them locks verification with 429 ' +
      '`DELIVERY_CODE_LOCKED`, even for the correct code. ' +
      'Verifying before pickup is 409; re-verifying is an ' +
      'idempotent success. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: VerifyDeliveryCodeBodySchema } } },
    },
    responses: {
      200: ok('Verified; the order may be delivered.', RiderCurrentOrderSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order for this rider.'),
      409: errorResponse('`INVALID_ORDER_STATE`: not picked up yet.'),
      422: errorResponse(
        '`DELIVERY_CODE_INVALID` for a wrong code (params carry ' +
          '`attemptsRemaining`), or `VALIDATION_ERROR` for a malformed code.',
      ),
      ...COMMON_ERROR_RESPONSES,
      429: errorResponse(
        '`DELIVERY_CODE_LOCKED` when the attempts are spent, or ' +
          '`RATE_LIMITED` for trying too fast.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/orders/{id}/delivered'),
    operationId: 'deliverRiderOrder',
    summary: 'Complete my delivery',
    description:
      'Rider role only, own picked-up order only. Requires the ' +
      'code verified first (409 `DELIVERY_CODE_NOT_VERIFIED`). ' +
      'The database records the rider earning, the paid COD ' +
      'payment collected by the rider, and frees the rider ' +
      'back to online (unless forced offline mid-delivery). ' +
      'Repeating answers the same completion. No body. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { params: orderIdParam },
    responses: {
      200: ok('Delivered; earning and COD recorded.', RiderDeliveryCompletionSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order for this rider.'),
      409: errorResponse(
        '`DELIVERY_CODE_NOT_VERIFIED` before verification, or ' +
          '`INVALID_ORDER_STATE` when not picked up.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/orders/{id}/drop'),
    operationId: 'dropRiderOrder',
    summary: 'Drop my assigned order before pickup',
    description:
      'Rider role only, own assigned order only, before pickup ' +
      'only — after pickup, report a failed delivery instead. ' +
      'The order returns to `ready_for_pickup`, the rider is ' +
      'freed, and the order is immediately re-offered to other ' +
      'riders; the dropper is never re-offered it and cannot ' +
      'claim it from the pull listing. The optional reason is ' +
      'audited. Cookie-authenticated callers must send the ' +
      'CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: DropOrderBodySchema } } },
    },
    responses: {
      200: ok('Dropped and re-dispatched.', RiderOrderDropResultSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order for this rider.'),
      409: errorResponse(
        '`INVALID_ORDER_STATE`: not assigned, or already picked up ' +
          '(report a failed delivery instead).',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/orders/{id}/failed'),
    operationId: 'reportRiderDeliveryFailure',
    summary: 'Report a failed delivery',
    description:
      'Rider role only, own picked-up order only, with a ' +
      'required reason (customer unreachable, refused, wrong ' +
      'address…). The order stays `picked_up` with the report ' +
      'stamped until an admin or the store confirms, which ' +
      'cancels it; reporting again updates the reason. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: ReportDeliveryFailureBodySchema } } },
    },
    responses: {
      200: ok('Reported; awaiting admin/store confirm.', RiderCurrentOrderSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order for this rider.'),
      409: errorResponse('`INVALID_ORDER_STATE`: the order is not picked up.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/orders/{orderId}/failed-delivery/confirm'),
    operationId: 'confirmFailedDelivery',
    summary: 'Confirm a reported failed delivery',
    description:
      'Admin, store owner or store manager (plain staff 403; a ' +
      'cross-store order is 404). Confirms the rider’s ' +
      'failed-delivery report and cancels the order from ' +
      '`picked_up`: prepaid money is queued as a refund, the ' +
      'coupon released and the rider freed, all by the ' +
      'database. The optional reason replaces the report reason ' +
      'as the cancellation reason shown to the customer. ' +
      'Confirming an order with no report is 409; repeating a ' +
      'confirm answers the same cancellation. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: {
      params: confirmParams,
      body: { content: { 'application/json': { schema: ConfirmDeliveryFailureBodySchema } } },
    },
    responses: {
      200: ok('Cancelled; refund queued for prepaid money.', FailedDeliveryConfirmationSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN`: plain staff may not confirm a cancellation.'),
      404: errorResponse('`NOT_FOUND`: no such store/order for this caller.'),
      409: errorResponse(
        '`INVALID_ORDER_STATE`: not picked up, or no failed-delivery ' + 'report to confirm.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
