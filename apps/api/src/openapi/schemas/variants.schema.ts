import { PRODUCT_UNITS } from '@etarkari/shared/enums';
import { MONEY_STRING, QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';

/**
 * Product variant schemas (T3.07): sellable options under
 * `/stores/:id/products/:productId/variants`.
 *
 * Decisions where the roadmap was silent (phase3-notes §7):
 *
 *   - **Money and quantities are decimal strings, never JSON
 *     numbers** (roadmap §3 rule 10). `price`/`mrp` are NPR
 *     `NUMERIC(12,2)` (`"55.10"`), quantities `NUMERIC(10,3)`
 *     (`"0.250"`); the regexes cap integer digits at the column
 *     widths so an overflowing value is a 422 here, not a database
 *     `22003`. Responses carry the database's canonical strings
 *     (always 2 / 3 decimals). Semantic rules (price > 0, mrp ≥
 *     price, whole-only, step coherence, unit compatibility) are
 *     checked in the service on the merged state, so PATCH gets the
 *     same field errors as create — see `variant-rules.ts`.
 *   - **No `sortOrder`, no default flag**: the table has neither
 *     column. Variants list in creation order (`createdAt`, then
 *     `id`); the first active variant in that order is the de facto
 *     default a client pre-selects. Adding columns is a migration
 *     decision for whoever needs merchandising order.
 *   - **DELETE deactivates** (`is_active = false`, returning the
 *     row): the table has no `deleted_at`, and order/cart history
 *     references variants. Reactivation is PATCH `isActive: true`.
 *   - **`sku` is unique per product** (the DB unique); the same SKU
 *     on another product is fine. **`barcode` is not unique**
 *     anywhere — no DB constraint, and a manufacturer barcode can
 *     legitimately repeat across stores; inventing API-only
 *     uniqueness would be race-prone. Both are trimmed, space-free
 *     codes.
 */

const nameEnSchema = z.string().trim().min(1).max(100);
const nameNeSchema = z.string().trim().min(1).max(100);

const moneySchema = (description: string, example: string) =>
  z.string().regex(MONEY_STRING).openapi({ description, example });

const quantitySchema = (description: string, example: string) =>
  z.string().regex(QUANTITY_STRING).openapi({ description, example });

const codeSchema = (description: string, example: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
    .nullable()
    .optional()
    .openapi({ description, example });

/** Fields create and PATCH share; PATCH makes every one optional. */
const variantFields = {
  nameEn: nameEnSchema,
  nameNe: nameNeSchema,
  unit: z.enum(PRODUCT_UNITS).openapi({
    description:
      'What the customer buys (kg, pack, dozen…). Must be compatible with ' +
      'the product’s `baseUnit`: mass {kg, g} (plus bunch/pack), count ' +
      '{piece, dozen}, litre, bunch; `pack` draws on any stock, and ' +
      'pack-stocked products sell only as packs. Incompatible is 422 ' +
      '(`unit_incompatible_with_base_unit`).',
    example: 'pack',
  }),
  baseQty: quantitySchema(
    'Stock consumed per one sold unit, in the product’s `baseUnit` ' +
      '(a 500 g pack of a kg-stocked product is `"0.500"`). Decimal string, ' +
      'above zero. When `unit` differs from `baseUnit` inside one family ' +
      '(g of kg stock, dozen of piece stock) this must be the exact ' +
      'conversion or the write is 422.',
    '0.500',
  ),
  price: moneySchema(
    'Price per one sold unit, NPR as a decimal string. Above zero; a JSON ' +
      'number is refused (floats never carry money).',
    '55.00',
  ),
  mrp: moneySchema(
    'Maximum retail price per sold unit, NPR decimal string, or `null`. ' +
      'Must be at least `price` (422 `mrp_below_price`).',
    '60.00',
  )
    .nullable()
    .optional(),
  allowFractional: z
    .boolean()
    .optional()
    .openapi({
      description:
        'May be ordered in fractions of the sold unit (0.5 kg). Default ' +
        'false: whole units only, so `minOrderQty`, `qtyStep` and ' +
        '`maxOrderQty` must then be whole numbers (422 `whole_only`). ' +
        '`baseQty` may still be fractional (a 500 g pack).',
    }),
  minOrderQty: quantitySchema(
    'Smallest orderable quantity, in sold units. Decimal string above ' +
      'zero; must be a multiple of `qtyStep`. Default `"1.000"`.',
    '1.000',
  ).optional(),
  qtyStep: quantitySchema(
    'Order quantities are multiples of this, in sold units. Decimal ' +
      'string above zero. Default `"1.000"`.',
    '1.000',
  ).optional(),
  maxOrderQty: quantitySchema(
    'Largest orderable quantity, in sold units, or `null` for no cap. ' +
      'Must be at least `minOrderQty` (422 `max_below_min`).',
    '10.000',
  )
    .nullable()
    .optional(),
  sku: codeSchema(
    'Store SKU code, unique within this product (409 `VARIANT_SKU_TAKEN`); ' +
      'the same SKU on another product is fine. `null` clears it.',
    'TOM-500G',
  ),
  barcode: codeSchema(
    'Barcode (EAN/UPC/internal code). Not unique — the same barcode may ' +
      'appear on other variants and in other stores. `null` clears it.',
    '8901234567890',
  ),
  weightGrams: z.number().int().min(1).max(1_000_000).nullable().optional().openapi({
    description: 'Shipping/packing weight of one sold unit in grams, when known.',
    example: 500,
  }),
  isActive: z
    .boolean()
    .optional()
    .openapi({
      description:
        'Default true. An inactive variant is hidden from the public list ' +
        'and detail; the owner, staff and admins still see it. DELETE ' +
        'deactivates; PATCH `isActive: true` reactivates.',
    }),
};

export const CreateVariantBodySchema = registry.register(
  'CreateVariantBody',
  z
    .object({ ...variantFields })
    .strict()
    .openapi({
      description:
        'Create a sellable variant of the product. Both names are required; ' +
        'the English name and the SKU must each be unique within the ' +
        'product (409 `VARIANT_NAME_TAKEN` / `VARIANT_SKU_TAKEN`). Money ' +
        'and quantities are decimal strings. Defaults: `allowFractional` ' +
        'false, `minOrderQty`/`qtyStep` `"1.000"`, no `maxOrderQty` cap, ' +
        '`isActive` true.',
      additionalProperties: false,
    }),
);
export type CreateVariantBody = z.infer<typeof CreateVariantBodySchema>;

export const UpdateVariantBodySchema = registry.register(
  'UpdateVariantBody',
  z
    .object({
      nameEn: nameEnSchema.optional(),
      nameNe: nameNeSchema.optional(),
      unit: variantFields.unit.optional(),
      baseQty: variantFields.baseQty.optional(),
      price: variantFields.price.optional(),
      mrp: variantFields.mrp,
      allowFractional: variantFields.allowFractional,
      minOrderQty: variantFields.minOrderQty,
      qtyStep: variantFields.qtyStep,
      maxOrderQty: variantFields.maxOrderQty,
      sku: variantFields.sku,
      barcode: variantFields.barcode,
      weightGrams: variantFields.weightGrams,
      isActive: variantFields.isActive,
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial variant update; at least one field is required. Rules are ' +
        'checked on the merged state, so raising `price` above the stored ' +
        '`mrp` (or flipping `allowFractional` off over fractional ' +
        'quantities) is 422 even though the body alone looks fine. ' +
        'Renaming/re-SKU-ing onto a sibling variant is 409. Price, mrp and ' +
        '`isActive` changes are audited by the database trigger.',
      additionalProperties: false,
    }),
);
export type UpdateVariantBody = z.infer<typeof UpdateVariantBodySchema>;

/**
 * Variant list query: only the management widening. Variants of one
 * product are a handful, so the list is unpaginated (creation order).
 */
export const VariantListQuerySchema = registry.register(
  'VariantListQuery',
  z
    .object({
      includeInactive: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .openapi({
          description:
            'Management view: also list inactive variants. Requires a ' +
            'signed-in caller with access to the store (owner, staff or ' +
            'admin); anonymous is 401, anyone else 404.',
        }),
    })
    .strict()
    .openapi({ description: 'Variant list query.', additionalProperties: false }),
);
export type VariantListQuery = z.infer<typeof VariantListQuerySchema>;

/** One variant, as shoppers and the store both see it (inactive included only for the store). */
export const VariantResponseSchema = registry.register(
  'VariantResponse',
  z
    .object({
      id: z.string().uuid(),
      productId: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS),
      baseQty: z
        .string()
        .describe('Stock per sold unit in the product’s baseUnit, decimal string (3dp).'),
      price: z.string().describe('NPR price per sold unit, decimal string (2dp).'),
      mrp: z.string().nullable().describe('NPR maximum retail price, decimal string (2dp).'),
      allowFractional: z.boolean(),
      minOrderQty: z.string().describe('Decimal string (3dp), in sold units.'),
      qtyStep: z.string().describe('Decimal string (3dp), in sold units.'),
      maxOrderQty: z.string().nullable().describe('Decimal string (3dp), in sold units.'),
      sku: z.string().nullable(),
      barcode: z.string().nullable(),
      weightGrams: z.number().int().nullable(),
      isActive: z.boolean(),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description:
        'One sellable variant. Money and quantities are decimal strings, ' + 'never JSON numbers.',
      additionalProperties: false,
    }),
);
export type VariantResponse = z.infer<typeof VariantResponseSchema>;

export const VariantListResponseSchema = registry.register(
  'VariantListResponse',
  z
    .object({
      items: z.array(VariantResponseSchema),
    })
    .openapi({
      description:
        'All variants of the product in creation order. Publicly: active ' +
        'variants of an active product of an approved store only.',
      additionalProperties: false,
    }),
);
export type VariantListResponse = z.infer<typeof VariantListResponseSchema>;
