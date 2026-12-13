import { PRODUCT_UNITS } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Favorites schemas (T4.03): the customer's saved list across stores.
 *
 * One item shape serves the list and the `PUT` answer, and it is the
 * catalog item (T4.02) reduced to what a favorites card renders —
 * product and store names, image, current `minVariantPrice` and
 * `inStock` — plus `favoritedAt` and `bestVariant`. The full variant
 * list and offers summary stay on the catalog/product reads: a
 * favorites page spans stores, and embedding every variant of every
 * saved product would make it the heaviest read in the shop for data
 * the card does not show.
 *
 * `bestVariant` is the cheapest active variant (the one
 * `minVariantPrice` comes from; ties break by creation order, the
 * catalog's variant order), carrying its own live `availableUnits`.
 * A product-level `availableUnits` was rejected: variants sell in
 * different units (per-kg beside 500 g packs), so a summed quantity
 * would be a number in no unit at all. `inStock` remains the
 * catalog's product-wide verdict — some active variant can still be
 * ordered — so `inStock: true` beside a best variant at `"0"` means
 * the cheapest pack is gone but another variant is orderable, and
 * the card renders from `inStock`, not from the best variant alone.
 * `bestVariant: null` and `minVariantPrice: null` mean the product
 * has no active variant yet; `inStock` is then false.
 *
 * Price and stock are read live on every list — nothing is
 * snapshotted at favorite time — and a product that stops being
 * live (inactive, deleted, or its store no longer approved) drops
 * out of the list entirely. The saved row itself is kept (see the
 * service), so the item returns if the product is restored.
 */

export const FavoritesQuerySchema = registry.register(
  'FavoritesQuery',
  z
    .object({
      cursor: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .openapi({
          description:
            'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
            'Omit for the first page; never construct one.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Page size, default 20, clamped to 1–100.',
        example: 20,
      }),
    })
    .strict()
    .openapi({
      description: 'Favorites list query: newest saved first.',
      additionalProperties: false,
    }),
);
export type FavoritesQuery = z.infer<typeof FavoritesQuerySchema>;

/** The cheapest active variant, with its live orderable quantity. */
export const FavoriteVariantSchema = registry.register(
  'FavoriteVariant',
  z
    .object({
      id: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      price: z.string().describe('Current price per sold unit, NPR decimal string (2dp).'),
      mrp: z
        .string()
        .nullable()
        .describe('Maximum retail price when set, NPR decimal string, for strikethrough display.'),
      availableUnits: z
        .string()
        .describe(
          'Sold units of this variant that can still be ordered right now ' +
            '(`v_variant_stock.available_units`), decimal string with ' +
            'trailing zeros trimmed. `"0"` is this variant out of stock; ' +
            'the product-level `inStock` is the card’s verdict.',
        ),
    })
    .openapi({
      description:
        'The cheapest active variant of a favorited product — the one ' +
        '`minVariantPrice` comes from — with live availability.',
      additionalProperties: false,
    }),
);
export type FavoriteVariant = z.infer<typeof FavoriteVariantSchema>;

/** One saved product as the favorites card renders it, price/stock current. */
export const FavoriteItemSchema = registry.register(
  'FavoriteItem',
  z
    .object({
      productId: z.string().uuid(),
      storeId: z.string().uuid(),
      storeSlug: z.string().describe('The selling store’s public slug, for linking to it.'),
      storeNameEn: z.string(),
      storeNameNe: z.string(),
      nameEn: z.string(),
      nameNe: z.string(),
      imageUrl: z.string().nullable().describe('Public URL of the main image, when one is set.'),
      minVariantPrice: z
        .string()
        .nullable()
        .describe(
          'Cheapest active variant’s current price, NPR decimal string ' +
            '(2dp), for “from Rs …” display. Null when no active variant ' +
            'exists. Before any offer.',
        ),
      inStock: z
        .boolean()
        .describe(
          'Whether some active variant can still be ordered right now ' +
            '(the catalog’s verdict). False means everything is out of ' +
            'stock, or nothing is sellable yet.',
        ),
      bestVariant: FavoriteVariantSchema.nullable().describe(
        'The cheapest active variant with its live availability, or null ' +
          'when the product has no active variant.',
      ),
      favoritedAt: z
        .string()
        .datetime()
        .describe(
          'When the customer saved this product, ISO 8601. A repeat save ' +
            'keeps the original time — the list order does not move.',
        ),
    })
    .openapi({
      description:
        'One favorited product with current price and stock. Products ' +
        'that are no longer live (inactive, deleted, store not approved) ' +
        'never appear.',
      additionalProperties: false,
    }),
);
export type FavoriteItem = z.infer<typeof FavoriteItemSchema>;

export const FavoritesResponseSchema = registry.register(
  'FavoritesResponse',
  z
    .object({
      items: z.array(FavoriteItemSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of the caller’s favorites, newest saved first.',
      additionalProperties: false,
    }),
);
export type FavoritesResponse = z.infer<typeof FavoritesResponseSchema>;
