import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminAssignOrderBodySchema,
  RiderAssignmentOffersSchema,
  RiderAssignmentSchema,
} from '../schemas/rider.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the dispatch operations (T6.04): the rider's open
 * offers, accept/reject, and the admin manual assign. The
 * `x-roles` values duplicate the controllers' `@Roles(...)`;
 * `compareRoutes` checks the two agree at boot.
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

const assignmentIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The assignment (offer) id.' }),
});

const orderIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The ready order to assign.' }),
});

export function registerDispatchPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/assignments'),
    operationId: 'listRiderAssignments',
    summary: 'List my open dispatch offers',
    description:
      'Rider role only; 404 before onboarding. Open, unexpired ' +
      'offers made to the caller, soonest to expire first (at ' +
      'most 50). Offers live 30 seconds and are made to the ' +
      'nearest online KYC-approved riders when an order becomes ' +
      'ready; poll while online. Each offer carries the store, ' +
      'pickup and delivery distances and the fee estimate — no ' +
      'customer name, phone, address or drop location before ' +
      'acceptance.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: ok('The open offers.', RiderAssignmentOffersSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/assignments/{id}/accept'),
    operationId: 'acceptRiderAssignment',
    summary: 'Accept a dispatch offer',
    description:
      'Rider role only. Accepting assigns the order to the ' +
      'caller, marks them busy and cancels the other open ' +
      'offers, atomically. The loser of an accept race, an ' +
      'expired offer and an already-decided offer are the one ' +
      '409 `ASSIGNMENT_NOT_AVAILABLE` (params name the status); ' +
      'drop the card. Re-accepting your own live assignment is ' +
      'an idempotent success. Another rider’s assignment is ' +
      '404. No body. Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { params: assignmentIdParam },
    responses: {
      200: ok('Accepted; the order is `rider_assigned`.', RiderAssignmentSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is no longer approved.',
      ),
      404: errorResponse('`NOT_FOUND`: no such assignment for this rider.'),
      409: errorResponse(
        '`ASSIGNMENT_NOT_AVAILABLE`: the offer expired, was decided, ' +
          'or another rider took the order.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/assignments/{id}/reject'),
    operationId: 'rejectRiderAssignment',
    summary: 'Reject a dispatch offer',
    description:
      'Rider role only. Rejecting immediately re-offers the ' +
      'order to the next-nearest eligible riders in the same ' +
      'transaction. An already-decided offer is 409 ' +
      '`ASSIGNMENT_NOT_AVAILABLE`; re-rejecting your own ' +
      'rejection is an idempotent success. Another rider’s ' +
      'assignment is 404. No body. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { params: assignmentIdParam },
    responses: {
      200: ok('Rejected; the order was re-dispatched.', RiderAssignmentSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such assignment for this rider.'),
      409: errorResponse('`ASSIGNMENT_NOT_AVAILABLE`: the offer was already decided.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'orders/{id}/assign'),
    operationId: 'adminAssignOrder',
    summary: 'Manually assign a ready order to a rider',
    description:
      'Admin only. The dispatch fallback: creates an ' +
      'already-accepted assignment through the same database ' +
      'guards a rider accept passes — the order becomes ' +
      '`rider_assigned`, the rider busy, open offers cancelled. ' +
      'There is no availability override: the rider must be ' +
      'KYC-approved (403 `KYC_REQUIRED`) and online (409 ' +
      '`RIDER_OFFLINE`, or `RIDER_BUSY` mid-delivery), so an ' +
      'offline rider must go online first. A rider who rejected ' +
      'or let lapse this order’s offer may still be assigned. ' +
      'An order not waiting for a rider is 409 ' +
      '`INVALID_ORDER_STATE`. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: AdminAssignOrderBodySchema } } },
    },
    responses: {
      201: ok('Assigned; the order is `rider_assigned`.', RiderAssignmentSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN` for other roles; `KYC_REQUIRED` when the rider is not KYC-approved.',
      ),
      404: errorResponse('`NOT_FOUND`: no such order, or no such rider.'),
      409: errorResponse(
        '`INVALID_ORDER_STATE` when the order is not waiting for a ' +
          'rider; `RIDER_OFFLINE` / `RIDER_BUSY` when the rider ' +
          'cannot take it.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
