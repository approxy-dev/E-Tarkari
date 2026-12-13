import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import { PlaceOrderRequestSchema, PlaceOrderResponseSchema } from '../schemas/orders.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
} from './health.paths.js';

/**
 * Registers the order-placement operation (T4.07). The `x-roles`
 * value duplicates the controller's `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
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
}
