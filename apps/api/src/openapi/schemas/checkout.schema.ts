import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import { DISCOUNT_TYPES, OFFER_SCOPES, PRODUCT_UNITS } from '@etarkari/shared/enums';
import { QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { FlashDealSummarySchema } from './common.schema.js';

/**
 * Checkout quote schemas (T4.05): an advisory, itemised estimate
 * that writes nothing, shaped so placement (T4.07) accepts the
 * same selection — `storeId`, exactly one of `cartId` / `items`,
 * exactly one of `addressId` / `latitude`+`longitude`, optional
 * `offerCode` and `scheduledFor`.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §5:
 *
 *   - **Verdicts, not errors, for state.** A closed store, an
 *     out-of-range point, a subtotal under the minimum, a short or
 *     unavailable line and a rejected coupon are a 200 body with
 *     `verdicts` naming every reason placement would refuse, so
 *     the checkout screen renders totals and guidance from one
 *     answer. Hard errors are only what cannot be priced
 *     coherently: malformed shape (422), a missing/unapproved
 *     store, another customer's cart/address, a missing variant
 *     (404), a live variant of another store (422).
 *   - **Money is the placement arithmetic.** Line totals round
 *     half-up per line, the subtotal sums rounded lines, the
 *     discount is the shared offer computation, the fee is
 *     `delivery_quote`'s, tax and packaging are `"0.00"` (G12) —
 *     so a quote with no verdicts totals exactly what placement
 *     derives at the same prices.
 *   - An unpriced point (out of range / no fee tier) answers
 *     `deliveryFee: null`, `minOrderAmount: null` and
 *     `total: null` rather than inventing a fee.
 */

/** Every code a quote verdict (or a line's `issues`) can carry. */
export const CHECKOUT_VERDICT_CODES = [
  'STORE_CLOSED',
  'OUT_OF_RANGE',
  'DELIVERY_UNAVAILABLE',
  'MIN_ORDER_NOT_MET',
  'ITEM_UNAVAILABLE',
  'OUT_OF_STOCK',
  'QTY_MIN_INVALID',
  'QTY_MAX_INVALID',
  'QTY_STEP_INVALID',
  'COUPON_INVALID',
  'COUPON_EXPIRED',
  'COUPON_LIMIT_REACHED',
  'COUPON_NOT_APPLICABLE',
  'COUPON_FIRST_ORDER_ONLY',
  'COUPON_MIN_ORDER_NOT_MET',
] as const;
export type CheckoutVerdictCode = (typeof CHECKOUT_VERDICT_CODES)[number];

const latitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLat)
  .max(NEPAL_BOUNDS.maxLat)
  .openapi({
    description: `Latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ${NEPAL_BOUNDS.maxLat}).`,
    example: 28.687,
  });

const longitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLng)
  .max(NEPAL_BOUNDS.maxLng)
  .openapi({
    description: `Longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
    example: 80.589,
  });

export const CheckoutQuoteItemSchema = registry.register(
  'CheckoutQuoteItem',
  z
    .object({
      variantId: z.string().uuid().openapi({ description: 'The variant being bought.' }),
      quantity: z
        .string()
        .regex(QUANTITY_STRING)
        .openapi({
          description:
            'Quantity in sold units, decimal string (never a JSON number). ' +
            'Judged against the variant’s min/max/step rules as a line ' +
            'issue, not an error, so every problem line is named at once.',
          example: '1.500',
        }),
    })
    .strict()
    .openapi({ description: 'One quoted line, selected directly instead of via a cart.' }),
);
export type CheckoutQuoteItem = z.infer<typeof CheckoutQuoteItemSchema>;

export const CheckoutQuoteRequestSchema = registry.register(
  'CheckoutQuoteRequest',
  z
    .object({
      storeId: z.string().uuid().openapi({ description: 'The store being ordered from.' }),
      cartId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'The caller’s active cart at this store. Exactly one of ' +
            '`cartId` and `items` — the same choice placement accepts.',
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
        .optional()
        .openapi({
          description:
            'A saved address of the caller’s to deliver to. Exactly one ' +
            'of `addressId` and `latitude`+`longitude`. Another ' +
            'customer’s address is the same 404 as a missing one.',
        }),
      latitude: latitudeSchema.optional(),
      longitude: longitudeSchema.optional(),
      offerCode: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .optional()
        .openapi({
          description:
            'A coupon code to apply (case-insensitive). With a code, ' +
            'that offer applies or is rejected with its verdict — no ' +
            'silent fallback. Without one, the best eligible ' +
            'auto-applied offer (a sale with no code) applies.',
          example: 'FEST50',
        }),
      scheduledFor: z
        .string()
        .datetime({ offset: true })
        .optional()
        .openapi({
          description:
            'When delivery is wanted, ISO 8601 with offset, in the ' +
            'future. Store-open is then judged at that time (the ' +
            'store’s hours in its timezone); prices, stock and offers ' +
            'are still judged now, as placement will judge them.',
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
      const hasPoint = body.latitude !== undefined || body.longitude !== undefined;
      if ((body.addressId === undefined) === !hasPoint) {
        ctx.addIssue({
          code: 'custom',
          path: [],
          params: {
            rule:
              body.addressId === undefined
                ? 'address_or_coordinates_required'
                : 'address_and_coordinates_conflict',
          },
        });
      }
      if ((body.latitude === undefined) !== (body.longitude === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'coordinates_pair' } });
      }
    })
    .openapi({
      description:
        'A checkout quote request: one store, one selection (cart or ' +
        'items), one delivery point (saved address or coordinates).',
      additionalProperties: false,
    }),
);
export type CheckoutQuoteRequest = z.infer<typeof CheckoutQuoteRequestSchema>;

/** One quoted line, priced live, with its own issues named. */
export const CheckoutQuoteLineSchema = registry.register(
  'CheckoutQuoteLine',
  z
    .object({
      variantId: z.string().uuid(),
      productId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      quantity: z.string().describe('Line quantity in sold units, decimal string (3dp).'),
      unitPrice: z
        .string()
        .describe(
          'Effective unit price charged (flash-deal price while a deal is live), NPR decimal string.',
        ),
      regularUnitPrice: z.string().describe('Regular unit price, NPR decimal string.'),
      flashDeal: FlashDealSummarySchema.nullable().describe(
        'The live flash deal pricing this line, or null. Quantity beyond its remaining cap prices at the regular price, so `lineTotal` can blend both.',
      ),
      lineTotal: z
        .string()
        .describe(
          'Unit price × quantity, rounded half-up to the paisa (the ' +
            '`order_items.line_total` arithmetic), NPR decimal string.',
        ),
      availableUnits: z
        .string()
        .describe(
          'Sold units orderable right now, decimal string trimmed. ' +
            '`"0"` when out of stock or the line is no longer available. ' +
            'A quote does not reserve stock.',
        ),
      available: z
        .boolean()
        .describe(
          'Whether the variant/product is still live and orderable. ' +
            'False carries `ITEM_UNAVAILABLE` in `issues`.',
        ),
      stockSufficient: z
        .boolean()
        .describe('Whether current stock covers this line’s full quantity.'),
      issues: z
        .array(z.enum(CHECKOUT_VERDICT_CODES))
        .describe(
          'Why placement would refuse this line: `ITEM_UNAVAILABLE`, ' +
            '`OUT_OF_STOCK`, or a `QTY_*` rule. Empty when the line is clean.',
        ),
    })
    .openapi({
      description: 'One quoted line at current price and stock.',
      additionalProperties: false,
    }),
);
export type CheckoutQuoteLine = z.infer<typeof CheckoutQuoteLineSchema>;

/** The offer half of a quote: applied, or rejected with its code. */
export const CheckoutQuoteOfferSchema = registry.register(
  'CheckoutQuoteOffer',
  z
    .object({
      applied: z.boolean().describe('Whether this offer discounts the quote.'),
      offerId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The offer’s id, or null when the rejection is generic ' +
            '(`COUPON_INVALID` reveals nothing about the code).',
        ),
      code: z
        .string()
        .nullable()
        .describe(
          'The applied/rejected offer’s code; null for an applied ' +
            'auto-applied sale. An unknown code echoes what was typed.',
        ),
      titleEn: z.string().nullable(),
      titleNe: z.string().nullable(),
      scope: z.enum(OFFER_SCOPES).nullable(),
      discountType: z.enum(DISCOUNT_TYPES).nullable(),
      discount: z
        .string()
        .describe(
          'Goods discount from this offer, NPR decimal string — the ' +
            'quote’s `discount`. `"0.00"` when rejected or free delivery.',
        ),
      deliveryDiscount: z
        .string()
        .describe(
          'Delivery discount from this offer (the whole fee for an ' +
            'applied free-delivery offer), NPR decimal string. The ' +
            'quote’s `deliveryDiscount` may instead come from the ' +
            'store’s free-delivery threshold.',
        ),
      eligibleSubtotal: z
        .string()
        .nullable()
        .describe(
          'The part of the subtotal this offer targets, NPR decimal ' +
            'string — the whole subtotal unless the offer is targeted. ' +
            'Null on a generic rejection.',
        ),
      minOrderAmount: z
        .string()
        .nullable()
        .describe('The offer’s own minimum subtotal, NPR decimal string.'),
      rejectionCode: z
        .enum(CHECKOUT_VERDICT_CODES)
        .nullable()
        .describe('Why the code did not apply; null when applied.'),
    })
    .openapi({
      description:
        'The offer judged for this quote. Null in the response when ' +
        'no code was supplied and no auto-applied offer applies.',
      additionalProperties: false,
    }),
);
export type CheckoutQuoteOffer = z.infer<typeof CheckoutQuoteOfferSchema>;

export const CheckoutQuoteResponseSchema = registry.register(
  'CheckoutQuoteResponse',
  z
    .object({
      storeId: z.string().uuid(),
      cartId: z
        .string()
        .uuid()
        .nullable()
        .describe('The quoted cart, or null when `items` were quoted.'),
      addressId: z
        .string()
        .uuid()
        .nullable()
        .describe('The quoted saved address, or null for raw coordinates.'),
      lines: z.array(CheckoutQuoteLineSchema).describe('Lines in cart/input order.'),
      subtotal: z.string().describe('Sum of the rounded line totals, NPR decimal string.'),
      discount: z.string().describe('Goods discount from the applied offer, NPR decimal string.'),
      deliveryFee: z
        .string()
        .nullable()
        .describe(
          'Delivery fee for the point, NPR decimal string; null when ' +
            'the point is unpriced (out of range / no fee tier). Present ' +
            'when priced even if the store is closed.',
        ),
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
        .nullable()
        .describe(
          '`subtotal - discount + deliveryFee - deliveryDiscount`, NPR ' +
            'decimal string — what placement derives at the same ' +
            'prices. Null when the point is unpriced.',
        ),
      minOrderAmount: z
        .string()
        .nullable()
        .describe(
          'Minimum subtotal for this point (a zone may raise the ' +
            'store’s), NPR decimal string; null when unpriced.',
        ),
      minOrderMet: z
        .boolean()
        .describe('Whether the subtotal reaches `minOrderAmount` (pre-discount).'),
      serviceable: z
        .boolean()
        .describe(
          'True when the point is priced and the store is open (at `scheduledFor` when given).',
        ),
      reason: z
        .enum(['out_of_range', 'no_fee_tier', 'store_closed'])
        .nullable()
        .describe(
          'Why not serviceable; geography/config reasons win over ' +
            '`store_closed`, and `storeOpen` always says which.',
        ),
      storeOpen: z
        .boolean()
        .describe('Whether the store is open now, or at `scheduledFor` when given.'),
      distanceM: z
        .number()
        .int()
        .nullable()
        .describe('Straight-line distance from the store pin, metres.'),
      feeSource: z
        .enum(['zone', 'tier'])
        .nullable()
        .describe('Which config priced the point: a covering zone wins over tiers.'),
      freeDeliveryAbove: z
        .string()
        .nullable()
        .describe('Store free-delivery threshold, NPR decimal string, when set.'),
      offer: CheckoutQuoteOfferSchema.nullable(),
      verdicts: z
        .array(z.enum(CHECKOUT_VERDICT_CODES))
        .describe(
          'Every reason placement would refuse this quote right now, ' +
            'in a fixed order. Empty means placeable as quoted.',
        ),
      placeable: z
        .boolean()
        .describe('Whether `verdicts` is empty. Advisory: placement re-validates.'),
    })
    .openapi({
      description:
        'The itemised checkout estimate. Advisory only — placement ' +
        're-validates everything against the database.',
      additionalProperties: false,
    }),
);
export type CheckoutQuoteResponse = z.infer<typeof CheckoutQuoteResponseSchema>;
