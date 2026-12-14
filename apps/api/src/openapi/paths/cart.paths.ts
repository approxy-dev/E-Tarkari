import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  AddCartItemSchema,
  CartListResponseSchema,
  CartQuerySchema,
  CartResponseSchema,
  PatchCartItemSchema,
} from '../schemas/cart.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the cart operations (T4.04). The `x-roles` values
 * duplicate the controller's class-level `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const itemIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The cart-item id from a cart response.' }),
});

const CART_RESPONSE = {
  description: 'The whole cart envelope as it now stands.',
  content: { 'application/json': { schema: CartResponseSchema } },
};

const QTY_ERRORS = {
  409: errorResponse(
    '`OUT_OF_STOCK`: the resulting quantity exceeds current stock ' +
      '(`params.availableUnits` is what can still be ordered; the cart ' +
      'does not reserve). On add, `CART_LIMIT_REACHED` is also a 409: ' +
      '100 distinct lines already.',
  ),
  422: errorResponse(
    '`QTY_MIN_INVALID` / `QTY_MAX_INVALID` / `QTY_STEP_INVALID`: the ' +
      'resulting quantity breaks the variant’s min/max/step rules (the ' +
      'bound is in `params`). Also `VALIDATION_ERROR` for a malformed ' +
      'body, and on add a live variant of another store ' +
      '(`variant_store_mismatch`).',
  ),
};

export function registerCartPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me/cart', ''),
    operationId: 'getCart',
    summary: 'Read the active cart at a store',
    description:
      'One active cart per customer per store. With no active cart at ' +
      'an approved store the answer is the empty envelope ' +
      '(`cart: null`, no items, `"0.00"` subtotal) and nothing is ' +
      'written — the cart row is created by the first add. Lines are ' +
      'priced and stocked live: totals use current prices, ' +
      '`unitPriceAtAdd` keeps the first-add snapshot and ' +
      '`priceChanged` flags a moved price per line. A cart at a ' +
      'store since suspended stays readable; a missing or unapproved ' +
      'store with no cart is 404.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: CartQuerySchema },
    responses: {
      200: CART_RESPONSE,
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no live store with that id and no cart there.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/cart', 'items'),
    operationId: 'addCartItem',
    summary: 'Add or increment a cart line',
    description:
      'Creates the active cart for the store if needed and adds the ' +
      'variant, **incrementing** its line when already present; the ' +
      'merged quantity is validated against min/max/step and current ' +
      'stock (validated, not reserved). The first add snapshots ' +
      '`unitPriceAtAdd`; increments keep it. At most 100 distinct ' +
      'lines. Answers 200 with the whole cart whether the cart, the ' +
      'line, or neither was created. A live variant of another store ' +
      'is 422; an inactive variant/product or unapproved store is ' +
      '404. Cookie-authenticated callers must send the CSRF header.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: AddCartItemSchema } } },
    },
    responses: {
      200: CART_RESPONSE,
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no live store, or no live variant (inactive, ' +
          'deleted-product and unapproved-store variants included).',
      ),
      ...QTY_ERRORS,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('me/cart', 'items/{id}'),
    operationId: 'patchCartItem',
    summary: 'Set a cart line’s quantity',
    description:
      'Sets the line to the given quantity, validated against ' +
      'min/max/step and current stock; `"0"` removes the line. The ' +
      '`unitPriceAtAdd` snapshot is unchanged. A line whose ' +
      'variant/product/store stopped being live can still be ' +
      'resized or removed (stock check skipped; checkout refuses ' +
      'it). Another customer’s line is the same 404 as a missing ' +
      'one. Cookie-authenticated callers must send the CSRF header.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: itemIdParam,
      body: { content: { 'application/json': { schema: PatchCartItemSchema } } },
    },
    responses: {
      200: CART_RESPONSE,
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such line in the caller’s active cart.'),
      ...QTY_ERRORS,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me/cart', 'items/{id}'),
    operationId: 'removeCartItem',
    summary: 'Remove a cart line',
    description:
      'Removes the line and answers the resulting cart (which stays ' +
      'active even when now empty). Another customer’s line is the ' +
      'same 404 as a missing one. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: itemIdParam },
    responses: {
      200: CART_RESPONSE,
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such line in the caller’s active cart.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me/cart', ''),
    operationId: 'clearCart',
    summary: 'Clear (abandon) the cart at a store',
    description:
      'Abandons the active cart at the store and answers the empty ' +
      'envelope; the next add mints a fresh cart. Idempotent: no ' +
      'cart is the same answer, and the store need not still be ' +
      'approved — a customer can always clear their own cart. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: CartQuerySchema },
    responses: {
      200: CART_RESPONSE,
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/carts', ''),
    operationId: 'listCarts',
    summary: 'List every active cart',
    description:
      'All of the caller’s active carts — one per store — most ' +
      'recently active first, each in the per-store envelope shape ' +
      'plus a store summary (slug, bilingual name, logo, status, ' +
      'open-now). This is the discovery read the per-store cart ' +
      'cannot provide: `GET /me/cart` needs a `storeId`, so carts ' +
      'built on another surface or in an earlier session were ' +
      'unfindable. Empty active carts are included; converted and ' +
      'abandoned carts are not. Never writes.',
    tags: ['cart'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'Every active cart the caller holds.',
        content: { 'application/json': { schema: CartListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
