import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
} from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';
import { CheckoutQuoteItemSchema } from './checkout.schema.js';

/**
 * Order-placement schemas (T4.07): `POST /me/orders`, the write the
 * checkout quote (T4.05) estimates.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §7:
 *
 *   - **The same selection the quote accepts, minus coordinates.**
 *     One store, exactly one of `cartId` / `items`, a saved
 *     `addressId` (placement snapshots it, so raw coordinates have
 *     no recipient to snapshot), optional `offerCode` and
 *     `scheduledFor`. A verdict-free quote at the same prices
 *     totals exactly what placement derives.
 *   - **`Idempotency-Key` is a required header**, not a body field:
 *     8–100 characters of `[A-Za-z0-9._~-]`, scoped to the
 *     customer. The first placement answers 201; a replay with the
 *     same key and the same order answers 200 with the original
 *     order; the same key with a different order is 409
 *     `IDEMPOTENCY_CONFLICT`.
 *   - **The delivery code is returned once.** Only its HMAC is
 *     stored, so a replay answers `deliveryCode: null` — the code
 *     cannot be re-derived from the hash.
 *   - **`cod` and `wallet` place; `esewa` / `khalti` are 501**
 *     `NOT_IMPLEMENTED` until Phase 5's adapters exist — never a
 *     fake success. COD additionally honours the `cod_enabled`
 *     platform setting (422 `PAYMENT_METHOD_UNAVAILABLE`).
 */

export const PlaceOrderRequestSchema = registry.register(
  'PlaceOrderRequest',
  z
    .object({
      storeId: z.string().uuid().openapi({ description: 'The store being ordered from.' }),
      cartId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'The caller’s active cart at this store; it becomes ' +
            '`converted` when the order places. Exactly one of ' +
            '`cartId` and `items`.',
        }),
      items: z
        .array(CheckoutQuoteItemSchema)
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'Lines selected directly, 1–100 (the cart line cap), each ' +
            'variant once. Exactly one of `cartId` and `items`.',
        }),
      addressId: z
        .string()
        .uuid()
        .openapi({
          description:
            'A saved address of the caller’s to deliver to. The order ' +
            'snapshots recipient, text and pin, so later address edits ' +
            'do not move a placed order. Another customer’s address is ' +
            'the same 404 as a missing one.',
        }),
      offerCode: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .optional()
        .openapi({
          description:
            'A coupon code to apply (case-insensitive). With a code, ' +
            'that offer applies or placement refuses with its code — ' +
            'no silent fallback. Without one, the best eligible ' +
            'auto-applied offer (a sale with no code) applies.',
          example: 'FEST50',
        }),
      paymentMethod: z.enum(PAYMENT_METHODS).openapi({
        description:
          '`cod` (cash at the door, subject to the `cod_enabled` ' +
          'platform setting) and `wallet` (debited from the wallet ' +
          'ledger in the placement transaction) place now; `esewa` ' +
          'and `khalti` answer 501 `NOT_IMPLEMENTED` until their ' +
          'Phase 5 adapters exist.',
        example: 'cod',
      }),
      scheduledFor: z
        .string()
        .datetime({ offset: true })
        .optional()
        .openapi({
          description:
            'When delivery is wanted, ISO 8601 with offset: at least ' +
            '30 minutes ahead and at most 7 days out. Store-open is ' +
            'judged at that time (the store’s hours in its timezone); ' +
            'prices, stock and offers are judged at placement.',
        }),
      deliveryInstructions: z.string().trim().max(500).optional().openapi({
        description: 'Free-text instructions for the rider, at most 500 characters.',
        example: 'Ring the bell twice; gate code is with the guard.',
      }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if ((body.cartId === undefined) === (body.items === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [],
          params: {
            rule: body.cartId === undefined ? 'cart_or_items_required' : 'cart_and_items_conflict',
          },
        });
      }
      if (body.items !== undefined) {
        const seen = new Set<string>();
        for (const item of body.items) {
          if (seen.has(item.variantId)) {
            ctx.addIssue({
              code: 'custom',
              path: ['items'],
              params: { rule: 'duplicate_variant' },
            });
            break;
          }
          seen.add(item.variantId);
        }
      }
    })
    .openapi({
      description:
        'An order-placement request: one store, one selection (cart ' +
        'or items), one saved address, one payment method. Send with ' +
        'a required `Idempotency-Key` header.',
      additionalProperties: false,
    }),
);
export type PlaceOrderRequest = z.infer<typeof PlaceOrderRequestSchema>;

/** One placed line, from the `order_items` snapshot the DB filled. */
export const PlacedOrderItemSchema = registry.register(
  'PlacedOrderItem',
  z
    .object({
      variantId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      quantity: z.string().describe('Ordered quantity in sold units, decimal string (3dp).'),
      unitPrice: z.string().describe('Price at placement, NPR decimal string.'),
      lineTotal: z.string().describe('Unit price × quantity, rounded half-up, NPR decimal string.'),
    })
    .openapi({
      description: 'One placed order line at its placement snapshot.',
      additionalProperties: false,
    }),
);
export type PlacedOrderItem = z.infer<typeof PlacedOrderItemSchema>;

export const PlaceOrderResponseSchema = registry.register(
  'PlaceOrderResponse',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z
        .string()
        .describe('The human order number (`order_number_seq`), as a decimal string.'),
      storeId: z.string().uuid(),
      status: z.enum(ORDER_STATUSES).describe('`pending` at placement.'),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z
        .enum(PAYMENT_STATUSES)
        .describe('`pending` for COD (cash at the door); `paid` for a wallet order.'),
      subtotal: z.string().describe('Sum of the rounded line totals, NPR decimal string.'),
      discount: z.string().describe('Goods discount from the applied offer, NPR decimal string.'),
      deliveryFee: z.string().describe('Delivery fee the DB derived, NPR decimal string.'),
      deliveryDiscount: z
        .string()
        .describe(
          'Delivery fee waived — by an applied free-delivery offer or ' +
            'the store’s free-delivery threshold — NPR decimal string.',
        ),
      taxTotal: z.string().describe('Always `"0.00"` in the pilot (no tax config source).'),
      packagingFee: z
        .string()
        .describe('Always `"0.00"` in the pilot (no packaging config source).'),
      total: z
        .string()
        .describe(
          '`subtotal - discount + deliveryFee - deliveryDiscount`, NPR ' +
            'decimal string — the DB-derived total, equal to a ' +
            'verdict-free quote at the same prices.',
        ),
      offerId: z
        .string()
        .uuid()
        .nullable()
        .describe('The applied offer (coupon or auto-applied sale), or null.'),
      deliveryCode: z
        .string()
        .nullable()
        .describe(
          'The 4-digit handover code, returned once on the 201. Only ' +
            'its HMAC is stored, so an idempotent replay answers null.',
        ),
      items: z.array(PlacedOrderItemSchema).describe('Lines in cart/input order.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z
        .string()
        .nullable()
        .describe('The scheduled delivery time, ISO 8601 UTC, or null for as-soon-as-possible.'),
    })
    .openapi({
      description:
        'The placed order summary. 201 on first placement; 200 with ' +
        'the same body (but `deliveryCode: null`) on an idempotent replay.',
      additionalProperties: false,
    }),
);
export type PlaceOrderResponse = z.infer<typeof PlaceOrderResponseSchema>;
