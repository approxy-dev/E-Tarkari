import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CancelOrderRequestSchema,
  OrderDetailSchema,
  OrdersQuerySchema,
  OrderTrackingSchema,
  OrdersResponseSchema,
  PlaceOrderRequestSchema,
  PlaceOrderResponseSchema,
  ReorderResponseSchema,
  RejectOrderRequestSchema,
  StoreOrderDetailSchema,
  StoreOrdersQuerySchema,
  StoreOrdersResponseSchema,
  WeighOrderItemRequestSchema,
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
      '`OUT_OF_STOCK`, the coupon codes, …). `maintenance_mode` ' +
      'refuses new placement with 503 `MAINTENANCE_MODE` (after the ' +
      'replay check, so retries still answer). `cod` honours the ' +
      '`cod_enabled` platform setting; `wallet` debits the wallet ' +
      'ledger; `esewa`/`khalti` answer 501 `NOT_IMPLEMENTED` until ' +
      'the provider adapters go live (T11.05). `scheduledFor` (30 minutes to 7 days ahead) judges ' +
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
          'yet (T11.05); use `cod` or `wallet`.',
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
      'method/status with the payment summary (captured, ' +
      'refunded, pending-refund, net, amount due and the split ' +
      'by method), schedule and any refunds with their ' +
      'destinations. Another ' +
      'customer’s order, a missing id and a malformed id are the ' +
      'same 404. The delivery code is never returned: only its ' +
      'HMAC is stored, so the code from the placement 201 is the ' +
      'only copy and the client stores it. This is the ' +
      'status-polling surface (ADR 0022): the response carries a ' +
      'weak `ETag` over the representation and ' +
      '`Cache-Control: private, no-cache`; a poll sending the tag ' +
      'back as `If-None-Match` answers 304 with no body while ' +
      'nothing changed, and the full detail the moment it has.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      headers: z.object({
        'If-None-Match': z
          .string()
          .optional()
          .openapi({
            description:
              'The `ETag` from the previous poll of this order. ' +
              'A match answers 304; ownership is judged first, ' +
              'so a tag never confirms another customer’s order.',
          }),
      }),
    },
    responses: {
      200: {
        description: 'The order in full.',
        headers: {
          ETag: {
            description:
              'Weak validator over the rendered detail; send it back as `If-None-Match`.',
            schema: { type: 'string' },
          },
          'Cache-Control': {
            description: '`private, no-cache` — store locally, revalidate every poll.',
            schema: { type: 'string' },
          },
        },
        content: { 'application/json': { schema: OrderDetailSchema } },
      },
      304: {
        description: 'Nothing changed since the `If-None-Match` tag; no body.',
        headers: {
          ETag: {
            description: 'The current weak validator (the one that matched).',
            schema: { type: 'string' },
          },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/orders', '{id}/tracking'),
    operationId: 'getOrderTracking',
    summary: 'Track one of my orders live',
    description:
      'The caller’s order as live tracking renders it: status, ' +
      'timeline stamps, store pin/name/phone, the delivery ' +
      'snapshot pin, an ETA range, and — only while the order ' +
      'is `rider_assigned` or `picked_up` — the rider card ' +
      '(first name, vehicle type, rating) with their current ' +
      'pin and its freshness (`locationUpdatedAt`, `stale` past ' +
      'three minutes). Before assignment and after delivery or ' +
      'cancellation `rider` is null: no rider location outside ' +
      'the active delivery, and the phone, full name and plate ' +
      'are never returned in any status. The ETA is a ' +
      'five-minute-bucketed range from remaining prep ' +
      '(`avgPrepMinutes`), straight-line distance and an ' +
      'assumed speed, or null when not estimable (terminal ' +
      'order, missing/stale rider pin, far-future schedule). ' +
      'Replacement and cancelled orders answer normally with ' +
      'their timeline. Another customer’s order, a missing id ' +
      'and a malformed id are the same 404. Polling per ADR ' +
      '0022: weak `ETag` over the representation (it moves ' +
      'with every rider ping), `Cache-Control: private, ' +
      'no-cache`, 304 on a matching `If-None-Match`; ownership ' +
      'is judged before the tag.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      headers: z.object({
        'If-None-Match': z
          .string()
          .optional()
          .openapi({
            description:
              'The `ETag` from the previous poll of this tracking ' +
              'read. A match answers 304; ownership is judged ' +
              'first, so a tag never confirms another customer’s ' +
              'order.',
          }),
      }),
    },
    responses: {
      200: {
        description: 'The order’s live tracking representation.',
        headers: {
          ETag: {
            description:
              'Weak validator over the rendered tracking body; send it back as `If-None-Match`.',
            schema: { type: 'string' },
          },
          'Cache-Control': {
            description: '`private, no-cache` — store locally, revalidate every poll.',
            schema: { type: 'string' },
          },
        },
        content: { 'application/json': { schema: OrderTrackingSchema } },
      },
      304: {
        description: 'Nothing changed since the `If-None-Match` tag; no body.',
        headers: {
          ETag: {
            description: 'The current weak validator (the one that matched).',
            schema: { type: 'string' },
          },
        },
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
  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', '{id}/reorder'),
    operationId: 'reorderOrder',
    summary: 'Reorder from a past order into a fresh cart',
    description:
      'Builds a fresh cart at the source order’s store from its ' +
      'snapshot lines at **current** prices, answering the cart ' +
      'envelope plus a skip report. An existing active cart at ' +
      'that store is abandoned and replaced (never merged, so ' +
      'quantities cannot silently double); when no line can be ' +
      'added nothing is written and the existing cart answers ' +
      'untouched with `addedItemCount: 0`. A line a plain cart ' +
      'add would refuse today — store no longer approved, ' +
      'variant/product inactive or deleted, out of stock, stock ' +
      'short of the ordered quantity, or a quantity the ' +
      'variant’s min/max/step rules no longer admit — is skipped ' +
      'and reported in `skippedItems` with its reason and ' +
      'available units; quantities are never clamped. Each ' +
      'added line’s `unitPriceAtAdd` is the source order’s ' +
      'snapshot unit price, so `priceChanged` flags a price ' +
      'that moved since that order while totals use current ' +
      'prices. Any source status reorders — cancelled, rejected ' +
      'and zero-total replacement orders included (a ' +
      'replacement’s lines become a normally-priced cart). ' +
      'Another customer’s order is the same 404 as a missing ' +
      'one. Cookie-authenticated callers must send the CSRF header.',
    tags: ['orders'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The source order id.' }),
      }),
    },
    responses: {
      200: {
        description:
          'The resulting cart with `addedItemCount`, `skippedItems` ' +
          'and `replacedExistingCart`.',
        content: { 'application/json': { schema: ReorderResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}

/**
 * Registers the store order operations (T4.09). The `x-roles`
 * values duplicate the controller's
 * `@Roles('admin', 'store_owner', 'store_staff')`; the
 * manager/staff split (plain staff operate, only
 * manager/owner/admin reject) and store ownership are the
 * service's. `compareRoutes` checks the two agree at boot.
 */
export function registerStoreOrderPaths(registry: OpenAPIRegistry): void {
  const roles = ['admin', 'store_owner', 'store_staff'];
  const storeParam = {
    id: z.string().uuid().openapi({ description: 'The store id.' }),
  };
  const orderParams = {
    ...storeParam,
    orderId: z.string().uuid().openapi({ description: 'The order id.' }),
  };
  const detailResponse = (description: string) => ({
    description,
    content: { 'application/json': { schema: StoreOrderDetailSchema } },
  });
  const notFound = errorResponse(
    '`NOT_FOUND`: no such store for this caller, or no such order ' +
      'at this store (another store’s order is the same).',
  );

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/orders'),
    operationId: 'listStoreOrders',
    summary: 'List the store order queue',
    description:
      'The store’s orders as triage cards, keyset-paginated: ' +
      '`pending` first, oldest placed first inside each band — ' +
      'pending orders await a decision, everything else is work ' +
      'in progress. Filter to one `status` for a plain ' +
      'oldest-first list. Admin, the owner, or any staff of the ' +
      'store; a cross-store probe is the same 404 as a missing ' +
      'store. Cards carry the recipient name, not the phone — ' +
      'contact details are on the detail.',
    tags: ['orders'],
    'x-roles': roles,
    security: [{ bearerAuth: [] }],
    request: { params: z.object(storeParam), query: StoreOrdersQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of the queue, pending-priority oldest first.',
        content: { 'application/json': { schema: StoreOrdersResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: notFound,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/orders/{orderId}'),
    operationId: 'getStoreOrder',
    summary: 'Read one store order in full',
    description:
      'The order with its snapshot lines (including weighed ' +
      'quantities), money breakdown, customer name and phone in ' +
      'full (the store may need to call about a substitution), ' +
      'delivery snapshot, status history with actors, payment ' +
      'method/status, schedule and any refunds. Another store’s ' +
      'order, a missing id and a malformed id are the same 404. ' +
      'The delivery code is never returned: only its HMAC is ' +
      'stored and the store has no use for the secret.',
    tags: ['orders'],
    'x-roles': roles,
    security: [{ bearerAuth: [] }],
    request: { params: z.object(orderParams) },
    responses: {
      200: detailResponse('The order in full.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: notFound,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  const transitions = [
    {
      action: 'accept',
      operationId: 'acceptStoreOrder',
      summary: 'Accept a pending order',
      description:
        'Accepts a `pending` order. Any staff of the store may ' +
        'accept — orders are operations, not configuration. An ' +
        'unpaid online order cannot be accepted: 409 ' +
        '`ORDER_NOT_PAYABLE` until its payment is confirmed ' +
        '(COD accepts unpaid; the cash comes at the door). ' +
        'Accepting from any other status, a repeat included, is ' +
        '409 `INVALID_ORDER_STATE`. Answers the order detail as ' +
        'accepted. Cookie-authenticated callers must send the ' +
        'CSRF header.',
      conflict:
        '`INVALID_ORDER_STATE` (the order is not `pending`) or ' +
        '`ORDER_NOT_PAYABLE` (online payment not confirmed). ' +
        'Nothing changed.',
    },
    {
      action: 'preparing',
      operationId: 'prepareStoreOrder',
      summary: 'Start preparing an accepted order',
      description:
        'Moves an `accepted` order to `preparing` — the packing ' +
        'bench starts, and lines may now be weighed. Any staff ' +
        'of the store. From any other status, a repeat included, ' +
        '409 `INVALID_ORDER_STATE`. Answers the order detail as ' +
        'preparing. Cookie-authenticated callers must send the ' +
        'CSRF header.',
      conflict: '`INVALID_ORDER_STATE`: the order is not `accepted`. Nothing changed.',
    },
    {
      action: 'ready',
      operationId: 'readyStoreOrder',
      summary: 'Mark a weighed order ready for pickup',
      description:
        'Moves a `preparing` order to `ready_for_pickup`. Every ' +
        'line must be weighed first: an unweighed line is 409 ' +
        '`ORDER_ITEMS_UNWEIGHED` naming how many remain. The ' +
        'database converts the stock reservation to a sale at ' +
        'the weighed quantities and queues a pending refund when ' +
        'a prepaid order packed under its paid total. Any staff ' +
        'of the store. From any other status, a repeat included, ' +
        '409 `INVALID_ORDER_STATE`. Answers the order detail as ' +
        'ready. Cookie-authenticated callers must send the CSRF ' +
        'header.',
      conflict:
        '`INVALID_ORDER_STATE` (the order is not `preparing`) or ' +
        '`ORDER_ITEMS_UNWEIGHED` (a line has no weighed quantity). ' +
        'Nothing changed.',
    },
  ] as const;

  for (const transition of transitions) {
    registry.registerPath({
      method: 'post',
      path: servedPath('stores', `{id}/orders/{orderId}/${transition.action}`),
      operationId: transition.operationId,
      summary: transition.summary,
      description: transition.description,
      tags: ['orders'],
      'x-roles': roles,
      security: [{ bearerAuth: [] }],
      request: { params: z.object(orderParams) },
      responses: {
        200: detailResponse('The order detail as decided.'),
        401: UNAUTHORIZED_RESPONSE,
        403: FORBIDDEN_RESPONSE,
        404: notFound,
        409: errorResponse(transition.conflict),
        ...COMMON_ERROR_RESPONSES,
      },
    });
  }

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/orders/{orderId}/reject'),
    operationId: 'rejectStoreOrder',
    summary: 'Reject a pending order',
    description:
      'Rejects a `pending` order with a required `reason`, ' +
      'stored on the order and shown to the customer. ' +
      '**Manager, owner or admin only** — plain staff operate ' +
      'the bench but do not refuse revenue (403). The database ' +
      'releases the stock reservation and any coupon usage and ' +
      'queues a pending refund for prepaid money. Rejecting ' +
      'from any other status, a repeat included, is 409 ' +
      '`INVALID_ORDER_STATE`; once accepted, the store cannot ' +
      'silently un-accept. Answers the order detail as ' +
      'rejected, refund row included. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['orders'],
    'x-roles': roles,
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object(orderParams),
      body: { content: { 'application/json': { schema: RejectOrderRequestSchema } } },
    },
    responses: {
      200: detailResponse('The order as rejected, with any queued refund.'),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN`: plain staff may not reject — a manager, the ' +
          'owner or an admin decides. Also the wrong-role answer.',
      ),
      404: notFound,
      409: errorResponse('`INVALID_ORDER_STATE`: the order is not `pending`. Nothing changed.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/orders/{orderId}/items/{itemId}'),
    operationId: 'weighStoreOrderItem',
    summary: 'Weigh one line of a preparing order',
    description:
      'Sets a line’s actually weighed/packed quantity, during ' +
      '`preparing` only (otherwise 409 `INVALID_ORDER_STATE`). ' +
      'Any staff of the store. Over the ordered quantity: COD ' +
      'allows the `weight_tolerance_pct` platform setting ' +
      '(seeded 5%) and the total follows the weighed quantity; ' +
      'prepaid allows no excess (`WEIGHT_TOLERANCE_EXCEEDED`) ' +
      'because the customer already paid for the ordered ' +
      'quantity. Under-weighing — `"0"` included — is always ' +
      'allowed and the total drops; a prepaid difference is ' +
      'queued as a refund at `ready`. Re-weighing to correct a ' +
      'line is allowed while preparing. Answers the order ' +
      'detail with the re-derived totals. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['orders'],
    'x-roles': roles,
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        ...orderParams,
        itemId: z.string().uuid().openapi({ description: 'The order line id.' }),
      }),
      body: { content: { 'application/json': { schema: WeighOrderItemRequestSchema } } },
    },
    responses: {
      200: detailResponse('The order detail with the line weighed and totals re-derived.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no such store for this caller, no such order ' +
          'at this store, or no such line on the order.',
      ),
      409: errorResponse('`INVALID_ORDER_STATE`: the order is not `preparing`. Nothing changed.'),
      422: errorResponse(
        '`VALIDATION_ERROR` (malformed quantity) or ' +
          '`WEIGHT_TOLERANCE_EXCEEDED` (packed quantity beyond the ' +
          'tolerance for this payment method). Nothing changed.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
