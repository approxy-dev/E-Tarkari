import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CancelOrderRequestSchema,
  OrderDetailSchema,
  OrdersQuerySchema,
  OrdersResponseSchema,
  PlaceOrderRequestSchema,
  PlaceOrderResponseSchema,
} from '../schemas/orders.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the customer order operations (T4.07 placement,
 * T4.08 reads + cancel). The `x-roles` values duplicate the
 * controller's `@Roles('customer')`; `compareRoutes` checks the
 * two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerOrdersPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', ''),
    operationId: 'placeOrder',
    summary: 'Place an order (idempotent)',
    description:
      'Places one order at one store from the caller’s active cart ' +
      'or direct `items`, delivered to a saved address, in one ' +
      'transaction: stock is reserved, a coupon usage consumed, ' +
      'the cart converted, a wallet payment debited. The ' +
      '`Idempotency-Key` header is required and scoped to the ' +
      'customer: the first placement answers 201 with the 4-digit ' +
      'delivery code (returned once; only its HMAC is stored), a ' +
      'replay with the same key and the same order answers 200 ' +
      'with the original order and `deliveryCode: null`, and the ' +
      'same key with a different order is 409 ' +
      '`IDEMPOTENCY_CONFLICT`. Placement re-validates everything ' +
      'the quote judged and refuses with the quote’s verdict codes ' +
      '(`STORE_CLOSED`, `OUT_OF_RANGE`, `MIN_ORDER_NOT_MET`, ' +
      '`OUT_OF_STOCK`, the coupon codes, …). `cod` honours the ' +
      '`cod_enabled` platform setting; `wallet` debits the wallet ' +
      'ledger; `esewa`/`khalti` answer 501 `NOT_IMPLEMENTED` until ' +
      'Phase 5. `scheduledFor` (30 minutes to 7 days ahead) judges ' +
      'store-open at that time. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['checkout'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      headers: z.object({
        'Idempotency-Key': z
          .string()
          .regex(/^[A-Za-z0-9._~-]{8,100}$/)
          .openapi({
            description:
              'Client-minted key for this placement attempt, 8–100 ' +
              'characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse ' +
              'it only to retry the same order; mint a fresh key ' +
              'for a new order.',
          }),
      }),
      body: { content: { 'application/json': { schema: PlaceOrderRequestSchema } } },
    },
    responses: {
      201: {
        description: 'The placed order, with the delivery code returned once.',
        content: { 'application/json': { schema: PlaceOrderResponseSchema } },
      },
      200: {
        description:
          'Idempotent replay: the order this key already placed, ' + 'with `deliveryCode: null`.',
        content: { 'application/json': { schema: PlaceOrderResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no approved store with that id, no such cart ' +
          'or address of the caller’s (another customer’s is the ' +
          'same), a non-active cart, or a missing variant.',
      ),
      409: errorResponse(
        '`IDEMPOTENCY_CONFLICT` (the key already placed a different ' +
          'order), `STORE_CLOSED`, `ITEM_UNAVAILABLE`, `OUT_OF_STOCK` ' +
          'or `COUPON_LIMIT_REACHED`. Nothing was placed.',
      ),
      422: errorResponse(
        '`VALIDATION_ERROR` (malformed shape, missing/malformed ' +
          '`Idempotency-Key`, both/neither of `cartId`/`items`, ' +
          'duplicate variants, a variant or cart of another store, ' +
          'an empty cart, `scheduledFor` inside 30 minutes or beyond ' +
          '7 days), `OUT_OF_RANGE`, `DELIVERY_UNAVAILABLE`, ' +
          '`MIN_ORDER_NOT_MET`, a `QTY_*` line rule, a coupon ' +
          'rejection (`COUPON_INVALID` and kin), or ' +
          '`PAYMENT_METHOD_UNAVAILABLE` (COD switched off).',
      ),
      402: errorResponse(
        '`INSUFFICIENT_WALLET_BALANCE`: a wallet order beyond the ' +
          'balance. Nothing was placed or debited.',
      ),
      501: errorResponse(
        '`NOT_IMPLEMENTED`: `esewa`/`khalti` payments do not exist ' +
          'until Phase 5; use `cod` or `wallet`.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/orders', ''),
    operationId: 'listOrders',
    summary: 'List my orders, newest first',
    description:
      'The caller’s orders as summary cards, newest placed first, ' +
      'keyset-paginated, optionally filtered to one `status`. Only ' +
      'the caller’s own orders ever appear. The delivery code is ' +
      'not on the card — it was returned once by placement and ' +
      'only its HMAC is stored, so no read can redisplay it.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: OrdersQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of the caller’s orders.',
        content: { 'application/json': { schema: OrdersResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/orders', '{id}'),
    operationId: 'getOrder',
    summary: 'Read one of my orders in full',
    description:
      'The caller’s order with its snapshot lines (including ' +
      'fulfilled quantities once packed), money breakdown, store ' +
      'summary, delivery snapshot, status history, payment ' +
      'method/status, schedule and any refunds. Another ' +
      'customer’s order, a missing id and a malformed id are the ' +
      'same 404. The delivery code is never returned: only its ' +
      'HMAC is stored, so the code from the placement 201 is the ' +
      'only copy and the client stores it.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The order in full.',
        content: { 'application/json': { schema: OrderDetailSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', '{id}/cancel'),
    operationId: 'cancelOrder',
    summary: 'Cancel one of my orders',
    description:
      'Cancels the caller’s order from `pending`, `accepted` or ' +
      '`preparing` — once packed (`ready_for_pickup` and beyond) ' +
      'the customer can no longer cancel. The `reason` is ' +
      'required and stored on the order. The database releases ' +
      'the stock reservation and any coupon usage and queues a ' +
      'pending refund for prepaid money (wallet orders included); ' +
      'the answer is the order detail as cancelled, refund row ' +
      'included. Cancelling an order in any other state — a ' +
      'repeat cancel included — is 409 `INVALID_ORDER_STATE` ' +
      'naming the current status; it is not idempotent. Another ' +
      'customer’s order is the same 404 as a missing one. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      body: { content: { 'application/json': { schema: CancelOrderRequestSchema } } },
    },
    responses: {
      200: {
        description: 'The order as cancelled, with any queued refund.',
        content: { 'application/json': { schema: OrderDetailSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      409: errorResponse(
        '`INVALID_ORDER_STATE`: the order is not `pending`, ' +
          '`accepted` or `preparing` (already cancelled included). ' +
          'Nothing changed.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
