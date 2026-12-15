import { DISCOUNT_TYPES, OFFER_SCOPES, OFFER_TARGETS, PRODUCT_UNITS } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';
import { FlashDealSummarySchema } from './common.schema.js';
import { VariantResponseSchema } from './variants.schema.js';

/**
 * Catalog discovery schemas (T4.02): the shopper-facing read of one
 * store's catalog and the public product detail.
 *
 * This is deliberately not the T3.06 shelf (`GET
 * /stores/:id/products`) under another name. The shelf is the
 * management-shaped list — every product field, `includeInactive`
 * widening for store access, exact-category filter, substring `q`,
 * shelf order only, no variants embedded. The catalog is the
 * discovery read: approved stores only with no widening for anyone,
 * active products with their active variants and live
 * `availableUnits` embedded, category-subtree filtering, ranked
 * trigram `query` search across the three scripts shoppers type
 * (English, Devanagari, romanized keywords), and the active offers
 * that apply to each product summarized beside it. Fields a shopper
 * has no use for (`searchKeywords`, image storage keys, timestamps)
 * are absent; the product detail adds the freshness/return policy
 * and a store summary so a product page needs one call.
 *
 * `availableUnits` breaks the shelf's "`inStock` is a flag, never a
 * quantity" rule (phase3-notes §6.2) on purpose: it is the roadmap's
 * T4.02 contract (`v_variant_stock.available_units`, sold units
 * rounded down to `qtyStep`), and a shopper choosing between a 500 g
 * pack and per-kg needs to know the pack is gone, not just that
 * "something" is in stock. It is a decimal string like every
 * quantity, trailing zeros trimmed (`"98.5"`, `"0"`), and an
 * out-of-stock variant is shown with `"0"`, never hidden — the
 * product stays discoverable and the client renders the state.
 * `inStock` here therefore means "some active variant can still be
 * ordered" (`availableUnits > 0`), which can differ from the
 * shelf's inventory flag when stock remains but no active variant
 * can be filled from it.
 *
 * Offers are a summary, not a price: no discount is computed here
 * (that is T4.06's shared service, used by quote and placement).
 * `code: null` is an auto-applied sale; a code offer must be
 * presented at checkout. Applicability is store/product/time/
 * total-usage only — `minOrderAmount`, `firstOrderOnly` and any
 * per-user limit are evaluated at quote time, so an offer listed
 * here is not a promise it will apply to a given cart.
 */

export const CatalogQuerySchema = registry.register(
  'CatalogQuery',
  z
    .object({
      categoryId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'Only products in this category or any of its active ' +
            'subcategories (products are filed in leaf categories, so a ' +
            'parent rolls up). An unknown or inactive category simply ' +
            'matches no products.',
        }),
      query: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'Ranked search over the English name, Nepali name and search ' +
            'keywords: substring matches plus trigram similarity, so ' +
            '`golbheda`, `गोलभेडा` and `tomato` all find the tomato and a ' +
            'typo like `tomto` still ranks it first. `%` and `_` are ' +
            'literal characters. With a query, results order by relevance; ' +
            'without one, by shelf order.',
          example: 'golbheda',
        }),
      cursor: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .openapi({
          description:
            'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
            'Omit for the first page; never construct one. A cursor is a ' +
            'position in one ordering (relevance with a query, shelf order ' +
            'without): restart the walk when the query or filters change.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Page size, default 20, clamped to 1–100.',
        example: 20,
      }),
    })
    .strict()
    .openapi({
      description:
        'Catalog query for one approved store. Active products only, ' +
        'variants and applicable offers embedded.',
      additionalProperties: false,
    }),
);
export type CatalogQuery = z.infer<typeof CatalogQuerySchema>;

/**
 * One active offer that applies to a product, summarized for display.
 * No computed discount: `discountValue` is the offer's own number
 * (percent for `percentage`, NPR for `fixed_amount`, `"0.00"` for
 * `free_delivery`), and what it is worth on a cart is the quote's
 * answer (T4.05/T4.06).
 */
export const OfferSummarySchema = registry.register(
  'OfferSummary',
  z
    .object({
      id: z.string().uuid(),
      scope: z
        .enum(OFFER_SCOPES)
        .describe('`platform` offers run everywhere; `store` offers belong to this store.'),
      code: z
        .string()
        .nullable()
        .describe('Coupon code to present at checkout, or null for an auto-applied sale.'),
      titleEn: z.string(),
      titleNe: z.string(),
      discountType: z.enum(DISCOUNT_TYPES),
      discountValue: z
        .string()
        .describe(
          'Decimal string: percent for `percentage`, NPR for ' +
            '`fixed_amount`, `"0.00"` for `free_delivery`.',
        ),
      maxDiscountAmount: z
        .string()
        .nullable()
        .describe('Cap on the computed discount, NPR decimal string, when set.'),
      minOrderAmount: z
        .string()
        .describe('Cart minimum for the offer to apply, NPR decimal string; `"0.00"` is none.'),
      appliesTo: z
        .enum(OFFER_TARGETS)
        .describe(
          'Whether the offer covers every product, targeted categories ' +
            '(subtree included) or targeted products. This product is ' +
            'covered either way — that is why the offer is listed.',
        ),
      firstOrderOnly: z
        .boolean()
        .describe('Only a customer’s first order qualifies; evaluated at quote time.'),
      endsAt: z.string().describe('ISO 8601 timestamp the offer stops applying.'),
    })
    .openapi({
      description:
        'An approved, active, in-window offer applicable to this ' +
        'product. Summary only — no discount is computed here.',
      additionalProperties: false,
    }),
);
export type OfferSummary = z.infer<typeof OfferSummarySchema>;

/** An active variant with its live orderable quantity embedded. */
export const CatalogVariantSchema = registry.register(
  'CatalogVariant',
  VariantResponseSchema.extend({
    regularPrice: z
      .string()
      .describe(
        'Regular unit price, NPR decimal string. `price` is the effective price charged (the flash-deal price while a deal is live, else this).',
      ),
    flashDeal: FlashDealSummarySchema.nullable().describe(
      'The live flash deal on this variant, or null. When set, `price` is its deal price and `mrp` carries the regular price for strikethrough.',
    ),
    availableUnits: z
      .string()
      .describe(
        'Sold units that can still be ordered right now ' +
          '(`v_variant_stock.available_units`: available stock per ' +
          '`baseQty`, rounded down to `qtyStep`), decimal string with ' +
          'trailing zeros trimmed. `"0"` is out of stock — shown, not ' +
          'hidden. A snapshot, not a reservation: the cart does not hold ' +
          'stock.',
      ),
  }).openapi({
    description: 'One active variant with live availability.',
    additionalProperties: false,
  }),
);
export type CatalogVariant = z.infer<typeof CatalogVariantSchema>;

/** One active product as shoppers browse it, variants and offers embedded. */
export const CatalogProductSchema = registry.register(
  'CatalogProduct',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      categoryId: z.string().uuid().nullable(),
      nameEn: z.string(),
      nameNe: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionNe: z.string().nullable(),
      imageUrl: z.string().nullable().describe('Public URL of the main image, when one is set.'),
      extraImageUrls: z
        .array(z.string())
        .describe('Public URLs of the extra images, in display order.'),
      baseUnit: z.enum(PRODUCT_UNITS).describe('Unit stock is counted in.'),
      isOrganic: z.boolean(),
      origin: z.string().nullable(),
      inStock: z
        .boolean()
        .describe(
          'Whether some active variant can still be ordered ' +
            '(`availableUnits` above zero). False with variants present ' +
            'means everything is out of stock; false with no variants ' +
            'means nothing is sellable yet.',
        ),
      minVariantPrice: z
        .string()
        .nullable()
        .describe(
          'Cheapest active variant’s effective price (flash-deal price while a deal is live), NPR decimal string (2dp), ' +
            'for “from Rs …” display. Null when no active variant exists. ' +
            'Before any offer — offers are summarized, not applied.',
        ),
      variants: z
        .array(CatalogVariantSchema)
        .describe('Active variants in creation order, availability embedded.'),
      offers: z
        .array(OfferSummarySchema)
        .describe(
          'Approved, active, in-window offers applicable to this ' +
            'product (store, platform and targeted), soonest-ending first.',
        ),
    })
    .openapi({
      description: 'One active product of an approved store, for discovery.',
      additionalProperties: false,
    }),
);
export type CatalogProduct = z.infer<typeof CatalogProductSchema>;

export const CatalogResponseSchema = registry.register(
  'CatalogResponse',
  z
    .object({
      items: z.array(CatalogProductSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description:
        'One keyset page of a store’s catalog: relevance order with a ' +
        '`query`, shelf order (`sortOrder`, `nameEn`, `id`) without.',
      additionalProperties: false,
    }),
);
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;

/** The store a public product belongs to, summarized for the product page. */
export const CatalogStoreSummarySchema = registry.register(
  'CatalogStoreSummary',
  z
    .object({
      id: z.string().uuid(),
      slug: z.string(),
      nameEn: z.string(),
      nameNe: z.string(),
      logoUrl: z.string().nullable(),
      openNow: z.boolean().describe('Open at this moment: switched on and inside today’s hours.'),
      isOpen: z
        .boolean()
        .describe('The owner’s open switch, regardless of hours. `openNow` is the verdict.'),
      ratingAvg: z.string().describe('Decimal string, 0–5.'),
      ratingCount: z.number().int(),
      minOrderAmount: z.string().describe('Base minimum order, decimal string NPR.'),
      freeDeliveryAbove: z.string().nullable().describe('Decimal string, NPR.'),
    })
    .openapi({
      description: 'The approved store selling this product.',
      additionalProperties: false,
    }),
);
export type CatalogStoreSummary = z.infer<typeof CatalogStoreSummarySchema>;

/**
 * The public product page: the catalog item plus freshness/return
 * policy, attributes and the store summary. Inactive, deleted and
 * unapproved-store products answer the same 404 as missing — there
 * is no management widening here (the shelf detail is that view).
 */
export const PublicProductDetailSchema = registry.register(
  'PublicProductDetail',
  CatalogProductSchema.extend({
    isPerishable: z.boolean(),
    shelfLifeDays: z.number().int().nullable(),
    storageNoteEn: z.string().nullable(),
    storageNoteNe: z.string().nullable(),
    isReturnable: z.boolean(),
    isRefundable: z.boolean(),
    returnWindowHours: z.number().int(),
    returnPolicyNoteEn: z.string().nullable(),
    returnPolicyNoteNe: z.string().nullable(),
    attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
    store: CatalogStoreSummarySchema,
  }).openapi({
    description:
      'One active product of an approved store with variants, offers ' +
      'and store summary. Anything else is the same 404 as missing.',
    additionalProperties: false,
  }),
);
export type PublicProductDetail = z.infer<typeof PublicProductDetailSchema>;
