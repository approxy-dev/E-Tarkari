import { PRODUCT_UNITS } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';
import { VariantResponseSchema } from './variants.schema.js';
import { defaultImageField } from './default-images.schema.js';

/**
 * Product schemas (T3.06): store catalog CRUD under
 * `/stores/:id/products`, public list/detail.
 *
 * Decisions where the roadmap was silent (phase3-notes §6):
 *
 *   - **No initial variant on create.** Variants are their own
 *     resource (T3.07); a product without variants is a catalog entry
 *     that cannot be ordered yet. Since T3.07 every product response
 *     carries `minVariantPrice` (cheapest active variant, null when
 *     none) for shelf display, and the detail response embeds the
 *     variants themselves.
 *   - **`inStock` is a flag, never a quantity.** Available quantity is
 *     the store's own business (T3.08 inventory is its surface);
 *     publishing exact stock would hand competitors a scrapeable
 *     inventory and imply a precision weighed goods do not have.
 *   - **`baseUnit` is immutable.** Stock, variants and order items all
 *     count in it; changing it under existing quantities would
 *     silently rescale them. PATCH does not accept it — a wrong unit
 *     is delete-and-recreate (soft-delete frees the name).
 *   - **Attributes are a flat scalar map** (brand, grade, …): at most
 *     32 keys, string/number/boolean/null values. The column is
 *     free-form JSONB; the API shape is the contract clients render.
 *   - **Images**: one main image plus at most eight extras, each the
 *     caller's own confirmed `product_image` upload (T3.02). Extras
 *     replace wholesale on PATCH (`[]` clears); the main image clears
 *     with `null`. Duplicates, and an extra repeating the main image,
 *     are 422.
 */

export const MAX_EXTRA_PRODUCT_IMAGES = 8;
export const MAX_PRODUCT_ATTRIBUTES = 32;

const nameEnSchema = z.string().trim().min(1).max(255);
const nameNeSchema = z.string().trim().min(1).max(255);

const categoryIdSchema = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .openapi({
    description:
      'Category the product belongs to, or `null`/omitted for uncategorized. ' +
      'The category must exist and be active — including every ancestor — ' +
      'or the write is 422 (`category_not_found` / `category_inactive`). ' +
      'On PATCH, omitting the field leaves the category unchanged (even if ' +
      'it has since been deactivated); `null` uncategorizes.',
  });

const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

const imageFileKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .nullable()
  .optional()
  .openapi({
    description:
      "fileKey of the caller's own confirmed `product_image` upload (the main " +
      "image). Another user's, an unconfirmed or a wrong-purpose key is 422. " +
      '`null` clears the image on PATCH.',
  });

const extraImageFileKeysSchema = z
  .array(z.string().trim().min(1).max(255))
  .max(MAX_EXTRA_PRODUCT_IMAGES)
  .optional()
  .openapi({
    description:
      `fileKeys of the caller's own confirmed \`product_image\` uploads, at ` +
      `most ${MAX_EXTRA_PRODUCT_IMAGES}, in display order. On PATCH the array ` +
      'replaces the extras wholesale (`[]` clears them). Duplicates, or an ' +
      'extra repeating the main image, are 422 (`duplicate_image`).',
  });

const attributesSchema = z
  .record(
    z.string().trim().min(1).max(64),
    z.union([z.string().max(255), z.number().finite(), z.boolean(), z.null()]),
  )
  .superRefine((attributes, ctx) => {
    if (Object.keys(attributes).length > MAX_PRODUCT_ATTRIBUTES) {
      ctx.addIssue({ code: 'custom', params: { rule: 'too_many_attributes' } });
    }
  })
  .optional()
  .openapi({
    description:
      `Flat display attributes (brand, grade, …): at most ` +
      `${MAX_PRODUCT_ATTRIBUTES} keys, scalar values only. On PATCH the ` +
      'object replaces the attributes wholesale.',
    example: { brand: 'Local', grade: 'A' },
  });

const sortOrderSchema = z
  .number()
  .int()
  .min(0)
  .max(100_000)
  .optional()
  .openapi({
    description:
      'Shelf order within the store (then `nameEn`, then `id`). Omit on ' +
      'create to append after the store’s current products.',
    example: 1,
  });

/** Fields create and PATCH share; PATCH makes every one optional and drops `baseUnit`. */
const productFields = {
  categoryId: categoryIdSchema,
  nameEn: nameEnSchema,
  nameNe: nameNeSchema,
  descriptionEn: optionalText(5000),
  descriptionNe: optionalText(5000),
  searchKeywords: optionalText(500).openapi({
    description:
      'Romanized names and aliases shoppers search by (e.g. "golbheda ' +
      'tamatar tomato"). Matched by the list `q` filter.',
  }),
  imageFileKey: imageFileKeySchema,
  defaultImage: defaultImageField('products'),
  extraImageFileKeys: extraImageFileKeysSchema,
  isOrganic: z.boolean().optional(),
  origin: optionalText(100).openapi({
    description: 'Where the product comes from, e.g. a district or farm name.',
  }),
  isPerishable: z.boolean().optional(),
  shelfLifeDays: z
    .number()
    .int()
    .min(0)
    .max(3650)
    .nullable()
    .optional()
    .openapi({ description: 'Typical shelf life in days, when known.' }),
  storageNoteEn: optionalText(2000),
  storageNoteNe: optionalText(2000),
  isReturnable: z.boolean().optional().openapi({
    description: 'The goods are physically picked up again on a return. Default false.',
  }),
  isRefundable: z.boolean().optional().openapi({
    description: 'Money back for quality complaints. Default true.',
  }),
  returnWindowHours: z
    .number()
    .int()
    .min(0)
    .max(8760)
    .optional()
    .openapi({
      description:
        'Hours after delivery during which a return/refund claim is accepted. ' +
        'Default 24. Must be above zero while the product is returnable or ' +
        'refundable (the schema’s `chk_claim_window`).',
    }),
  returnPolicyNoteEn: optionalText(2000),
  returnPolicyNoteNe: optionalText(2000),
  isActive: z
    .boolean()
    .optional()
    .openapi({
      description:
        'Default true. An inactive product is hidden from the public list ' +
        'and detail; the owner, staff and admins still see it.',
    }),
  sortOrder: sortOrderSchema,
  attributes: attributesSchema,
};

/** Duplicate-image check shared by create and PATCH (main vs extras, extras among themselves). */
function refineImages(
  body: { imageFileKey?: string | null; extraImageFileKeys?: string[] },
  ctx: z.RefinementCtx,
): void {
  const extras = body.extraImageFileKeys ?? [];
  const seen = new Set<string>();
  for (const key of extras) {
    if (seen.has(key) || key === body.imageFileKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['extraImageFileKeys'],
        params: { rule: 'duplicate_image' },
      });
      return;
    }
    seen.add(key);
  }
}

export const CreateProductBodySchema = registry.register(
  'CreateProductBody',
  z
    .object({
      ...productFields,
      baseUnit: z.enum(PRODUCT_UNITS).openapi({
        description:
          'Unit stock is counted in. Immutable after creation: inventory, ' +
          'variants and order items all count in it.',
        example: 'kg',
      }),
    })
    .strict()
    .superRefine(refineImages)
    .openapi({
      description:
        'Create a product in the store. Both names are required; the English ' +
        'name must be unique within the store (case-insensitive, live ' +
        'products only) or the create is 409 `PRODUCT_NAME_TAKEN`. No ' +
        'variant is created with the product — variants are their own ' +
        'resource. An inventory row at zero is created by the database.',
      additionalProperties: false,
    }),
);
export type CreateProductBody = z.infer<typeof CreateProductBodySchema>;

export const UpdateProductBodySchema = registry.register(
  'UpdateProductBody',
  z
    .object({
      categoryId: productFields.categoryId,
      nameEn: nameEnSchema.optional(),
      nameNe: nameNeSchema.optional(),
      descriptionEn: productFields.descriptionEn,
      descriptionNe: productFields.descriptionNe,
      searchKeywords: productFields.searchKeywords,
      imageFileKey: imageFileKeySchema,
      defaultImage: defaultImageField('products'),
      extraImageFileKeys: extraImageFileKeysSchema,
      isOrganic: productFields.isOrganic,
      origin: productFields.origin,
      isPerishable: productFields.isPerishable,
      shelfLifeDays: productFields.shelfLifeDays,
      storageNoteEn: productFields.storageNoteEn,
      storageNoteNe: productFields.storageNoteNe,
      isReturnable: productFields.isReturnable,
      isRefundable: productFields.isRefundable,
      returnWindowHours: productFields.returnWindowHours,
      returnPolicyNoteEn: productFields.returnPolicyNoteEn,
      returnPolicyNoteNe: productFields.returnPolicyNoteNe,
      isActive: productFields.isActive,
      sortOrder: sortOrderSchema,
      attributes: attributesSchema,
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
      refineImages(body, ctx);
    })
    .openapi({
      description:
        'Partial product update; at least one field is required. `baseUnit` ' +
        'is immutable and is not accepted. `isActive` toggles public ' +
        'visibility. Renaming onto another live product’s English name in ' +
        'the same store is 409 `PRODUCT_NAME_TAKEN`. `imageFileKey: null` ' +
        'clears the main image; `extraImageFileKeys: []` clears the extras.',
      additionalProperties: false,
    }),
);
export type UpdateProductBody = z.infer<typeof UpdateProductBodySchema>;

/**
 * Product list query: the keyset convention plus the category filter,
 * a basic text search, and the management widening. Phase 4 discovery
 * ranks and searches across stores; this is one store's shelf.
 */
export const ProductListQuerySchema = registry.register(
  'ProductListQuery',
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
      categoryId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'Only products in this category. An unknown category simply has ' +
            'no products; subcategories are not rolled up.',
        }),
      q: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'Case-insensitive substring match over the English name, Nepali ' +
            'name and search keywords.',
          example: 'golbheda',
        }),
      includeInactive: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .openapi({
          description:
            'Management view: also list inactive products (and list an ' +
            'unapproved store at all). Requires a signed-in caller with ' +
            'access to the store (owner, staff or admin); anonymous is 401, ' +
            'anyone else 404.',
        }),
    })
    .strict()
    .openapi({ description: 'Product list query.', additionalProperties: false }),
);
export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;

const productImageSchema = z
  .object({
    fileKey: z
      .string()
      .nullable()
      .describe('Storage key of the attached upload, when one is attached.'),
    url: z.string().describe('Public URL of the image.'),
  })
  .openapi({ description: 'One product image.', additionalProperties: false });

/** One product, as shoppers and the store both see it (inactive included only for the store). */
export const ProductResponseSchema = registry.register(
  'ProductResponse',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      categoryId: z.string().uuid().nullable(),
      nameEn: z.string(),
      nameNe: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionNe: z.string().nullable(),
      searchKeywords: z.string().nullable(),
      imageFileKey: z
        .string()
        .nullable()
        .describe('Storage key of the attached main image upload, when one is attached.'),
      imageUrl: z.string().nullable().describe('Public URL of the main image, when one is set.'),
      defaultImage: z
        .string()
        .nullable()
        .describe('System default-image slug when the main image is a system default, else null.'),
      extraImages: z.array(productImageSchema),
      baseUnit: z.enum(PRODUCT_UNITS),
      isOrganic: z.boolean(),
      origin: z.string().nullable(),
      isPerishable: z.boolean(),
      shelfLifeDays: z.number().int().nullable(),
      storageNoteEn: z.string().nullable(),
      storageNoteNe: z.string().nullable(),
      isReturnable: z.boolean(),
      isRefundable: z.boolean(),
      returnWindowHours: z.number().int(),
      returnPolicyNoteEn: z.string().nullable(),
      returnPolicyNoteNe: z.string().nullable(),
      isActive: z.boolean(),
      sortOrder: z.number().int(),
      attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      inStock: z
        .boolean()
        .describe(
          'Whether any stock is available (on hand minus reserved, in ' +
            '`baseUnit`). A flag, never a quantity.',
        ),
      minVariantPrice: z
        .string()
        .nullable()
        .describe(
          'Cheapest active variant’s price, NPR decimal string (2dp), for ' +
            '“from Rs …” shelf display. Null when the product has no active ' +
            'variant. The variants themselves are their own resource; the ' +
            'product detail embeds them.',
        ),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description: 'One product, with its cheapest active variant price for the shelf.',
      additionalProperties: false,
    }),
);
export type ProductResponse = z.infer<typeof ProductResponseSchema>;

/**
 * Product detail (T3.07): the product plus its variants in creation
 * order — active only for the public, inactive included for a caller
 * with store access (the same widening as the detail itself), so a
 * shopper page needs one call and the console sees what it manages.
 * The list stays variant-free apart from `minVariantPrice`.
 */
export const ProductDetailResponseSchema = registry.register(
  'ProductDetailResponse',
  ProductResponseSchema.extend({
    variants: z.array(VariantResponseSchema),
  }).openapi({
    description: 'One product with its variants embedded (creation order).',
    additionalProperties: false,
  }),
);
export type ProductDetailResponse = z.infer<typeof ProductDetailResponseSchema>;

export const ProductListResponseSchema = registry.register(
  'ProductListResponse',
  z
    .object({
      items: z.array(ProductResponseSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description:
        'One keyset page of products, ordered by `sortOrder`, then `nameEn`, ' +
        'then `id`. Publicly: active products of an approved store only.',
      additionalProperties: false,
    }),
);
export type ProductListResponse = z.infer<typeof ProductListResponseSchema>;
