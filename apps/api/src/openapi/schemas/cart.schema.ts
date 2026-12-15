import { CART_STATUSES, PRODUCT_UNITS, STORE_STATUSES } from '@etarkari/shared/enums';
import { QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { FlashDealSummarySchema } from './common.schema.js';

/**
 * Cart schemas (T4.04): one active cart per customer per store.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §4:
 *
 *   - **No row until the first add.** `GET /me/cart?storeId` for a
 *     store the customer has no active cart at answers
 *     `{ cart: null, storeId, items: [], subtotal: "0.00",
 *     itemCount: 0 }` — a read never writes. Every mutation answers
 *     the same envelope with the cart as it now stands, so a client
 *     syncs from any response without a follow-up read.
 *   - **Totals are current-price, recomputed per read.** The tables
 *     carry no totals columns; `lineTotal`/`subtotal` derive from
 *     each variant's current price (rounded half-up per line, the
 *     `order_items.line_total` arithmetic), while
 *     `unitPriceAtAdd` keeps the first-add snapshot and
 *     `priceChanged` flags a line whose current price moved — a
 *     flag, never an error.
 *   - Money is a 2dp decimal string, quantities 3dp
 *     (`NUMERIC(10,3)` canonical), `availableUnits` trimmed like
 *     the catalog's. JSON numbers are refused for quantities.
 */

const quantitySchema = (description: string, example: string) =>
  z.string().regex(QUANTITY_STRING).openapi({ description, example });

export const CartQuerySchema = registry.register(
  'CartQuery',
  z
    .object({
      storeId: z
        .string()
        .uuid()
        .openapi({
          description:
            'The store whose cart to read. Carts are per store: a customer ' +
            'may hold one active cart at each store they shop from.',
        }),
    })
    .strict()
    .openapi({
      description: 'Cart read/clear query: which store’s cart.',
      additionalProperties: false,
    }),
);
export type CartQuery = z.infer<typeof CartQuerySchema>;

export const AddCartItemSchema = registry.register(
  'AddCartItem',
  z
    .object({
      storeId: z.string().uuid().openapi({
        description: 'The store the cart belongs to; the variant must be sold by this store.',
      }),
      variantId: z.string().uuid().openapi({ description: 'The variant to add.' }),
      quantity: quantitySchema(
        'How much to add, in sold units, as a decimal string (never a JSON ' +
          'number). Adding a variant already in the cart **increments** its ' +
          'line; the merged quantity is validated against the variant’s ' +
          'min/max/step rules and current stock. Above zero.',
        '0.500',
      ),
    })
    .strict()
    .openapi({
      description: 'Add (or increment) one cart line, creating the active cart if needed.',
      additionalProperties: false,
    }),
);
export type AddCartItem = z.infer<typeof AddCartItemSchema>;

export const PatchCartItemSchema = registry.register(
  'PatchCartItem',
  z
    .object({
      quantity: quantitySchema(
        'The line’s new quantity in sold units, decimal string. `"0"` ' +
          'removes the line (a stepper decrementing to zero). Any other ' +
          'value is validated against min/max/step and current stock.',
        '1.500',
      ),
    })
    .strict()
    .openapi({ description: 'Set one cart line’s quantity.', additionalProperties: false }),
);
export type PatchCartItem = z.infer<typeof PatchCartItemSchema>;

/** The active cart's identity; `null` in the envelope means no cart exists yet. */
export const CartSummarySchema = registry.register(
  'CartSummary',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      status: z
        .enum(CART_STATUSES)
        .describe('Always `active` here; converted/abandoned carts are not returned.'),
      createdAt: z.string().datetime(),
      updatedAt: z
        .string()
        .datetime()
        .describe(
          'Last cart activity (any line change bumps it). An active cart ' +
            'untouched for 7 days is abandoned by the cleanup job.',
        ),
    })
    .openapi({
      description: 'The active cart row, without its lines.',
      additionalProperties: false,
    }),
);
export type CartSummary = z.infer<typeof CartSummarySchema>;

/** One cart line, priced and stocked live. */
export const CartItemSchema = registry.register(
  'CartItem',
  z
    .object({
      id: z.string().uuid().describe('The cart-item id PATCH/DELETE address.'),
      variantId: z.string().uuid(),
      productId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      imageUrl: z.string().nullable().describe('Public URL of the product’s main image, when set.'),
      quantity: z.string().describe('Line quantity in sold units, decimal string (3dp).'),
      unitPriceAtAdd: z
        .string()
        .describe(
          'The variant price when the line was first added, NPR decimal ' +
            'string. Increments and quantity edits keep this snapshot; ' +
            'removing and re-adding takes a fresh one. A reorder line ' +
            '(T5.07) instead carries the source order’s snapshot unit ' +
            'price, so `priceChanged` means “moved since that order”.',
        ),
      currentUnitPrice: z
        .string()
        .describe('The variant’s price right now, NPR decimal string. Totals use this.'),
      regularUnitPrice: z
        .string()
        .describe(
          'Regular unit price right now, NPR decimal string. Equals `currentUnitPrice` unless a flash deal is live.',
        ),
      flashDeal: FlashDealSummarySchema.nullable().describe(
        'The live flash deal pricing this line, or null. Quantity beyond its remaining cap prices at the regular price, so `lineTotal` can blend both.',
      ),
      currentMrp: z
        .string()
        .nullable()
        .describe('Current maximum retail price when set, for strikethrough display.'),
      priceChanged: z
        .boolean()
        .describe(
          'Whether `currentUnitPrice` differs from `unitPriceAtAdd` ' +
            '(the `PRICE_CHANGED` flag, per line — never an error here; ' +
            'the customer reviews the cart at the new price).',
        ),
      lineTotal: z
        .string()
        .describe(
          'Current price × quantity, rounded half-up to the paisa ' +
            '(the `order_items.line_total` arithmetic), NPR decimal string.',
        ),
      availableUnits: z
        .string()
        .describe(
          'Sold units orderable right now (`v_variant_stock`), decimal ' +
            'string trimmed. The cart does not reserve stock, so this ' +
            'can fall below the line quantity after adding. `"0"` when ' +
            'out of stock or the variant/product/store is no longer live.',
        ),
      inStock: z
        .boolean()
        .describe('Whether any of this variant can still be ordered (`availableUnits > 0`, live).'),
      stockSufficient: z
        .boolean()
        .describe('Whether current stock covers this line’s full quantity.'),
      allowFractional: z
        .boolean()
        .describe('Whether fractional quantities of the unit are allowed.'),
      minOrderQty: z.string().describe('Smallest orderable quantity, decimal string (3dp).'),
      qtyStep: z.string().describe('Quantities are multiples of this, decimal string (3dp).'),
      maxOrderQty: z
        .string()
        .nullable()
        .describe('Largest orderable quantity, decimal string (3dp), or null for no cap.'),
      addedAt: z.string().describe('When the line was first added, ISO 8601.'),
    })
    .openapi({
      description:
        'One cart line with live price/stock. Lines whose product, ' +
        'variant or store stopped being live stay visible (so the ' +
        'customer can remove them) with `availableUnits: "0"`.',
      additionalProperties: false,
    }),
);
export type CartItem = z.infer<typeof CartItemSchema>;

export const CartResponseSchema = registry.register(
  'CartResponse',
  z
    .object({
      cart: CartSummarySchema.nullable().describe(
        'The active cart, or null when none exists yet (no row is ' +
          'created until the first add) or after clearing.',
      ),
      storeId: z.string().uuid().describe('The store this cart (or empty answer) belongs to.'),
      items: z.array(CartItemSchema).describe('Lines in the order they were first added.'),
      subtotal: z
        .string()
        .describe(
          'Sum of the rounded line totals at current prices, NPR ' +
            'decimal string. Before offers and delivery (quote, T4.05).',
        ),
      itemCount: z
        .number()
        .int()
        .describe(
          'Number of distinct lines. Quantities are not summed across ' +
            'lines — they sell in different units.',
        ),
    })
    .openapi({
      description:
        'The caller’s active cart at one store, or the empty shape ' +
        '(`cart: null`, no items, zero subtotal) when there is none.',
      additionalProperties: false,
    }),
);
export type CartResponse = z.infer<typeof CartResponseSchema>;

/**
 * The store a listed cart belongs to (T8.05). The per-store cart
 * envelope names only `storeId`; a customer holding carts at several
 * stores — built on web, mobile, or both — needs the name/slug to
 * tell them apart and `openNow`/`status` to know checkout will wait.
 * Summary only: fees and minimums are quote-time verdicts.
 */
export const CartStoreSummarySchema = registry.register(
  'CartStoreSummary',
  z
    .object({
      id: z.string().uuid(),
      slug: z
        .string()
        .describe('Canonical storefront slug; the store page may 404 when not approved.'),
      nameEn: z.string(),
      nameNe: z.string(),
      logoUrl: z.string().nullable().describe('Public URL of the logo, when one is set.'),
      status: z
        .enum(STORE_STATUSES)
        .describe(
          'The store’s approval status. A cart at a since-suspended store ' +
            'stays listed and clearable; checkout refuses it.',
        ),
      openNow: z
        .boolean()
        .describe('Open at this moment: approved, switched on and inside today’s hours.'),
    })
    .openapi({
      description: 'The store summary beside a listed cart.',
      additionalProperties: false,
    }),
);
export type CartStoreSummary = z.infer<typeof CartStoreSummarySchema>;

/** One active cart with its store summary — the list item shape (T8.05). */
export const CartListItemSchema = registry.register(
  'CartListItem',
  CartResponseSchema.extend({
    cart: CartSummarySchema.describe('The active cart; listed carts always exist.'),
    store: CartStoreSummarySchema,
  }).openapi({
    description:
      'One of the caller’s active carts (possibly empty — deleting the ' +
      'last line keeps the cart) with the store it belongs to.',
    additionalProperties: false,
  }),
);
export type CartListItem = z.infer<typeof CartListItemSchema>;

/**
 * Every active cart the caller holds, most recently active first
 * (T8.05). Without this read a client cannot discover carts it did
 * not create in this session: the per-store read needs a `storeId`
 * the customer may no longer remember.
 */
export const CartListResponseSchema = registry.register(
  'CartListResponse',
  z
    .object({
      carts: z
        .array(CartListItemSchema)
        .describe('Active carts, most recently active first. Empty when the caller holds none.'),
    })
    .openapi({
      description: 'All of the caller’s active carts, one per store.',
      additionalProperties: false,
    }),
);
export type CartListResponse = z.infer<typeof CartListResponseSchema>;
