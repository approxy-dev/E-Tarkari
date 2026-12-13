import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  CheckoutQuoteRequestSchema,
  CheckoutQuoteResponseSchema,
} from '../schemas/checkout.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
} from './health.paths.js';

/**
 * Registers the checkout-quote operation (T4.05). The `x-roles`
 * value duplicates the controller's `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerCheckoutPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/checkout', 'quote'),
    operationId: 'quoteCheckout',
    summary: 'Quote a checkout (advisory, writes nothing)',
    description:
      'Itemised estimate for one store, one selection (`cartId` xor ' +
      '`items`) and one delivery point (`addressId` xor coordinates), ' +
      'shaped as placement (T4.07) will accept it. State placement ' +
      'would refuse — closed store, out-of-range or unpriced point, ' +
      'minimum not met, unavailable/short/mis-quantitied lines, a ' +
      'rejected coupon — is a 200 body whose `verdicts` name every ' +
      'reason; totals are still itemised, with `total: null` when ' +
      'the point is unpriced. A supplied `offerCode` applies or is ' +
      'rejected (no fallback); without one the best eligible ' +
      'auto-applied offer applies. `scheduledFor` judges store-open ' +
      'at that time. Nothing is written, reserved or consumed, and ' +
      'placement re-validates everything. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['checkout'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: CheckoutQuoteRequestSchema } } },
    },
    responses: {
      200: {
        description: 'The itemised quote with its verdicts (empty when placeable).',
        content: { 'application/json': { schema: CheckoutQuoteResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no approved store with that id, no such cart or ' +
          'address of the caller’s (another customer’s is the same), a ' +
          'non-active cart, or a missing variant.',
      ),
      422: errorResponse(
        '`VALIDATION_ERROR`: malformed shape, both/neither of ' +
          '`cartId`/`items` or `addressId`/coordinates, duplicate ' +
          'variants, a variant or cart of another store ' +
          '(`variant_store_mismatch` / `cart_store_mismatch`), an empty ' +
          'cart (`cart_empty`), or a past `scheduledFor`.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
