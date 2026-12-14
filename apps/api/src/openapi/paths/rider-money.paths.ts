import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminRiderPayoutDetailSchema,
  AdminRiderPayoutListQuerySchema,
  AdminRiderPayoutListResponseSchema,
  AdminRiderPayoutSchema,
  CodRemittanceBodySchema,
  CreateRiderPayoutBodySchema,
  ProcessRiderPayoutBodySchema,
  RejectRiderPayoutBodySchema,
  RiderBalanceSchema,
  RiderEarningsListQuerySchema,
  RiderEarningsListResponseSchema,
  RiderPayoutDetailSchema,
  RiderPayoutListQuerySchema,
  RiderPayoutListResponseSchema,
  RiderPayoutSchema,
} from '../schemas/rider.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the rider-money operations (T6.08): the rider's
 * balance/earnings/payouts under `/me/rider`, and the admin
 * payout queue, process/reject decisions and COD remittance.
 * The `x-roles` values duplicate the controllers' `@Roles`;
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

const payoutIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The payout id.' }),
});

const riderIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The rider profile id.' }),
});

const NOT_ONBOARDED_RESPONSE = errorResponse(
  '`NOT_FOUND`: this rider account has not onboarded yet.',
);
const PAYOUT_NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such payout for this caller.');
const PAYOUT_CONFLICT_RESPONSE = errorResponse(
  '`PAYOUT_STATUS_CONFLICT`: the payout is already decided ' +
    '(params carry `fromStatus`); double-process is refused, ' +
    'never re-stamped.',
);

export function registerRiderMoneyPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/balance'),
    operationId: 'getMyRiderBalance',
    summary: 'Read my rider balance',
    description:
      'Rider role only; 404 before onboarding. Unpaid earnings, ' +
      'open payouts, COD cash collected/remitted/still held, net ' +
      'payable (earnings minus cash held — negative while the ' +
      'rider holds more cash than earnings), the available ' +
      'balance a payout request is judged against, paid-out ' +
      'total, and COD collection today plus the last seven ' +
      'Asia/Kathmandu days. All money is a decimal string. No ' +
      'KYC gate: a rider whose KYC lapsed still reaches their money.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: ok('The money position.', RiderBalanceSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_ONBOARDED_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/earnings'),
    operationId: 'listMyRiderEarnings',
    summary: 'List my earnings',
    description:
      'Rider role only; 404 before onboarding. One row per ' +
      'delivered order with its breakdown (base fee share, ' +
      'distance bonus, tip, adjustment, total), status and the ' +
      'payout it is bundled into. Keyset pages newest first, ' +
      'filterable by status.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { query: RiderEarningsListQuerySchema },
    responses: {
      200: ok('One page of earnings.', RiderEarningsListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_ONBOARDED_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/payouts'),
    operationId: 'requestMyRiderPayout',
    summary: 'Request a payout of my unpaid earnings',
    description:
      'Rider role only; 404 before onboarding. Bundles every ' +
      'unpaid earning into one payout request — the amount is ' +
      'never the client’s. `accountRef` is required for ' +
      'bank/esewa/khalti, refused for cash, stored encrypted and ' +
      'answered masked last-4 only. Refused 422 ' +
      '`PAYOUT_EXCEEDS_BALANCE` when nothing is unpaid or COD ' +
      'cash held / an open payout leaves the bundle above the ' +
      'available balance (params name the reason and amounts) — ' +
      'remit the cash first. The body `idempotencyKey` is scoped ' +
      'to the rider: first request 201, a replay with the same ' +
      'method/account 200 with the original payout, the same key ' +
      'with a different payload 409 `IDEMPOTENCY_CONFLICT`. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: CreateRiderPayoutBodySchema } } },
    },
    responses: {
      201: ok('The payout request, earnings bundled.', RiderPayoutSchema),
      200: ok('Idempotent replay: the payout the key created.', RiderPayoutSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_ONBOARDED_RESPONSE,
      409: errorResponse(
        '`IDEMPOTENCY_CONFLICT`: the key already requested a ' +
          'different method/account. Nothing was bundled.',
      ),
      422: errorResponse(
        '`PAYOUT_EXCEEDS_BALANCE` (nothing unpaid, or COD cash ' +
          'held / an open payout blocks the bundle) or ' +
          '`VALIDATION_ERROR` for the body shape.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/payouts'),
    operationId: 'listMyRiderPayouts',
    summary: 'List my payouts and COD remittances',
    description:
      'Rider role only; 404 before onboarding. Keyset pages ' +
      'newest first, filterable by status. COD remittances are ' +
      'included as negative `cod_remittance` rows; a rejection ' +
      'reason rides in `note`. Account references are masked.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { query: RiderPayoutListQuerySchema },
    responses: {
      200: ok('One page of payouts.', RiderPayoutListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_ONBOARDED_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider/payouts/{id}'),
    operationId: 'getMyRiderPayout',
    summary: 'Read one of my payouts with its earnings',
    description:
      'Rider role only. The payout plus the earnings it bundles. ' +
      'Another rider’s payout is the same 404 as a missing one.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: { params: payoutIdParam },
    responses: {
      200: ok('The payout with bundled earnings.', RiderPayoutDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: PAYOUT_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin', 'rider-payouts'),
    operationId: 'listAdminRiderPayouts',
    summary: 'List rider payouts (admin queue)',
    description:
      'Admin only. Keyset pages oldest first; ' +
      '`status=requested` is the process queue, filterable by ' +
      'rider. Account references are masked last-4 for admins ' +
      'too; COD remittances appear as negative rows.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminRiderPayoutListQuerySchema },
    responses: {
      200: ok('One page of payouts.', AdminRiderPayoutListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin', 'rider-payouts/{id}'),
    operationId: 'getAdminRiderPayout',
    summary: 'Read one rider payout (admin)',
    description:
      'Admin only. The payout, its rider, and the earnings it ' +
      'bundles (their sum is what processing pays). Account ' +
      'reference masked.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: payoutIdParam },
    responses: {
      200: ok('The payout with rider and earnings.', AdminRiderPayoutDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: PAYOUT_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'rider-payouts/{id}/process'),
    operationId: 'adminProcessRiderPayout',
    summary: 'Process a rider payout (mark paid)',
    description:
      'Admin only. `requested`/`processing` → `paid`, recording ' +
      'the optional transaction `reference`; the DB guard ' +
      'refuses unless the amount equals the linked earnings, ' +
      'which flip to `paid` with it. An already-decided payout ' +
      'is 409 `PAYOUT_STATUS_CONFLICT` — double-process never ' +
      're-stamps. The body may be empty. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: payoutIdParam,
      body: { content: { 'application/json': { schema: ProcessRiderPayoutBodySchema } } },
    },
    responses: {
      200: ok('The paid payout.', AdminRiderPayoutSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: PAYOUT_NOT_FOUND_RESPONSE,
      409: PAYOUT_CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'rider-payouts/{id}/reject'),
    operationId: 'adminRejectRiderPayout',
    summary: 'Reject a rider payout',
    description:
      'Admin only. `requested`/`processing` → `rejected`; the ' +
      'required `reason` is stored on the payout and shown to ' +
      'the rider, and the bundled earnings are released back to ' +
      'unpaid so they can be requested again. An already-decided ' +
      'payout is 409 `PAYOUT_STATUS_CONFLICT`. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: payoutIdParam,
      body: { content: { 'application/json': { schema: RejectRiderPayoutBodySchema } } },
    },
    responses: {
      200: ok('The rejected payout; earnings released.', AdminRiderPayoutSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: PAYOUT_NOT_FOUND_RESPONSE,
      409: PAYOUT_CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'riders/{id}/cod-remittance'),
    operationId: 'adminRecordCodRemittance',
    summary: 'Record COD cash handed back by a rider',
    description:
      'Admin only. Records a negative, already-`paid` payout ' +
      'row (method `cash`) for COD cash the rider handed in; ' +
      '`reference` is required and shown to the rider. Partial ' +
      'remittances are allowed; more than the COD outstanding ' +
      'is 422 `COD_REMITTANCE_EXCEEDS_OUTSTANDING`. Answers the ' +
      'remittance row. Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: riderIdParam,
      body: { content: { 'application/json': { schema: CodRemittanceBodySchema } } },
    },
    responses: {
      201: ok('The recorded remittance.', AdminRiderPayoutSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such rider profile.'),
      422: errorResponse(
        '`COD_REMITTANCE_EXCEEDS_OUTSTANDING` (params carry the ' +
          'outstanding amount) or `VALIDATION_ERROR` for the body.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
