import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  InitiatePaymentRequestSchema,
  OrderPaymentSchema,
  OrderPaymentsResponseSchema,
} from '../schemas/payments.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the customer payment operations (T5.02). The
 * `x-roles` values duplicate the controller's `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerPaymentsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', '{id}/payments'),
    operationId: 'initiateOrderPayment',
    summary: 'Initiate a payment for one of my orders',
    description:
      'Starts paying the caller’s order by `method`. The amount is ' +
      'never the client’s: it is the order’s current total, read ' +
      'under the order lock inside the initiating transaction, so ' +
      'a weighed total is charged as weighed. `wallet` debits the ' +
      'wallet ledger and pays immediately (a COD order switches ' +
      'to wallet); `esewa`/`khalti` create a `pending` payment ' +
      'and switch the order’s method — an unpaid online order ' +
      'cannot be accepted by the store — with `redirect: null` ' +
      'until the provider adapters exist. `cod` needs no ' +
      'initiation (cash is recorded at delivery) and is refused ' +
      '409 `ORDER_NOT_PAYABLE` with `reason: ' +
      'cod_needs_no_initiation`; there is no switch back to COD ' +
      'here. The `Idempotency-Key` header is required and scoped ' +
      'to the payer: first initiation answers 201, a replay with ' +
      'the same key/order/method answers 200 with the same ' +
      'payment, the same key for a different order or method is ' +
      '409 `IDEMPOTENCY_CONFLICT`. A live `pending` attempt for ' +
      'the same method at the current total is reused (200); any ' +
      'other pending attempt is superseded to `failed`. Payable ' +
      'means a non-terminal order (`pending`…`picked_up`) whose ' +
      '`payment_status` is `pending`/`failed` with nothing ' +
      'captured yet — a paid, cancelled, rejected or delivered ' +
      'order is 409 `ORDER_NOT_PAYABLE` naming the reason. ' +
      'Another customer’s order is the same 404 as a missing ' +
      'one. Cookie-authenticated callers must send the CSRF header.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      headers: z.object({
        'Idempotency-Key': z
          .string()
          .regex(/^[A-Za-z0-9._~-]{8,100}$/)
          .openapi({
            description:
              'Client-minted key for this payment attempt, 8–100 ' +
              'characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse ' +
              'it only to retry the same order and method; mint a ' +
              'fresh key for a new attempt.',
          }),
      }),
      body: { content: { 'application/json': { schema: InitiatePaymentRequestSchema } } },
    },
    responses: {
      201: {
        description:
          'The created payment: `pending` for `esewa`/`khalti` ' +
          '(with `redirect: null` until the provider adapters ' +
          'exist), `paid` for `wallet`.',
        content: { 'application/json': { schema: OrderPaymentSchema } },
      },
      200: {
        description:
          'Idempotent replay of the payment this key created, or ' +
          'the live pending attempt for this method and total, reused.',
        content: { 'application/json': { schema: OrderPaymentSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      409: errorResponse(
        '`ORDER_NOT_PAYABLE` (the `reason` param says why: ' +
          '`cod_needs_no_initiation`, `order_terminal`, ' +
          '`already_paid`, `already_refunded`, `nothing_to_pay` ' +
          'or `partially_paid`) or `IDEMPOTENCY_CONFLICT` (the ' +
          'key already initiated a different order or method). ' +
          'Nothing was charged.',
      ),
      422: errorResponse(
        '`VALIDATION_ERROR`: malformed shape, or a ' +
          'missing/malformed `Idempotency-Key` header.',
      ),
      402: errorResponse(
        '`INSUFFICIENT_WALLET_BALANCE`: a wallet payment beyond ' +
          'the balance. Nothing was debited and no pending ' +
          'attempt was superseded.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/orders', '{id}/payments'),
    operationId: 'listOrderPayments',
    summary: 'List the payment attempts for one of my orders',
    description:
      'Every payment attempt against the caller’s order, oldest ' +
      'first — pending, paid, failed and superseded alike. ' +
      '`redirect` is always null here (it is an initiation-time ' +
      'handoff, never stored) and no provider payload is exposed. ' +
      'Another customer’s order, a missing id and a malformed id ' +
      'are the same 404.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The order’s payment attempts, oldest first.',
        content: { 'application/json': { schema: OrderPaymentsResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
