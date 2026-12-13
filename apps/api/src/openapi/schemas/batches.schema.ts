import { BATCH_STATUSES, PRODUCT_UNITS } from '@etarkari/shared/enums';
import { DATE_STRING, isCalendarDate } from '../../modules/batches/batch-rules.js';
import { STOCK_QUANTITY_STRING } from '../../modules/inventory/inventory-rules.js';
import { MONEY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';

/**
 * Stock-batch schemas (T3.09): receiving/expiry visibility under
 * `/stores/:id/products/:productId/batches`, plus the store-level
 * near-expiry list. Nothing here is public — cost price and supplier
 * are the store's business, like exact stock (T3.08).
 *
 * Decisions where the roadmap was silent (phase3-notes §9):
 *
 *   - **No inventory coupling (G8).** A batch records what arrived
 *     and when it expires; it does not move `quantity_on_hand`, and
 *     sales do not decrement `remainingQty`. Restock/spoilage
 *     movements remain the stock ledger.
 *   - **Quantities are decimal strings** in the product's
 *     `baseUnit`, `NUMERIC(12,3)`; `costPrice` is an NPR money
 *     string per base unit, `NUMERIC(12,2)`, zero allowed (a free
 *     sample has a cost of record). JSON numbers are refused.
 *   - **`remainingQty` defaults to `quantity`** on create and may
 *     be set lower (recording a partly-used delivery); it is then
 *     corrected by PATCH as the batch is used or written down. It
 *     must stay within `0..quantity`, agree with the status
 *     (`available` ⇒ positive, `depleted` ⇒ zero), and an
 *     `available` batch may not be past expiry — record an
 *     already-expired delivery with `status: 'expired'`.
 *   - **Dates are calendar dates** (`YYYY-MM-DD`), real ones only;
 *     `expiryDate >= harvestDate` when both are present. Expiry is
 *     judged on the Kathmandu day: expiring today is still
 *     available, the daily job flips it tomorrow.
 *   - **`batchNumber`** is the supplier's lot code (the column's
 *     name), free text, deliberately not unique — suppliers reuse
 *     codes and the schema has no unique to mirror.
 *   - **DELETE discards** (`status: 'discarded'`, returning the
 *     row): the table has no `deleted_at` and order history
 *     references batches. Discarded is terminal and immutable.
 *   - The per-product list is expiry order (`expiryDate` ascending,
 *     undated last, then received order) under the T3.04 keyset
 *     convention — FEFO order, the order the console picks in. The
 *     near-expiry list is the same order across the store,
 *     `available` batches expiring within `days` (overdue included,
 *     they sort first).
 */

const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitSchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

const quantitySchema = (description: string, example: string) =>
  z.string().regex(STOCK_QUANTITY_STRING).openapi({ description, example });

const dateSchema = (description: string, example: string) =>
  z
    .string()
    .regex(DATE_STRING)
    .refine(isCalendarDate, 'must be a real calendar date')
    .openapi({ description, example });

const batchFields = {
  batchNumber: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .openapi({
      description:
        'The supplier’s lot/batch code, when the delivery carries one. ' +
        'Free text, not unique. `null` clears it.',
      example: 'KAL-2026-1214-A',
    }),
  quantity: quantitySchema(
    'How much arrived, in the product’s `baseUnit`, decimal string above ' +
      'zero (a JSON number is refused). Recording a batch does not change ' +
      'inventory — record a restock movement for the stock itself.',
    '25.500',
  ),
  remainingQty: quantitySchema(
    'How much of the batch is believed left, decimal string within ' +
      '`0..quantity`. Defaults to `quantity` on create. Sales do not ' +
      'decrement it (pilot, G8) — correct it by PATCH as the batch is ' +
      'used. `available` requires it positive, `depleted` requires zero.',
    '25.500',
  ).optional(),
  costPrice: z
    .string()
    .regex(MONEY_STRING)
    .nullable()
    .optional()
    .openapi({
      description:
        'Cost per one `baseUnit`, NPR decimal string, zero or more, or ' +
        '`null` when unknown. Never public.',
      example: '42.50',
    }),
  harvestDate: dateSchema(
    'Harvest (or packing) calendar date, `YYYY-MM-DD`, or `null`.',
    '2026-12-13',
  )
    .nullable()
    .optional(),
  expiryDate: dateSchema(
    'Expiry calendar date, `YYYY-MM-DD`, or `null` for no recorded ' +
      'expiry. Must not precede `harvestDate`. An `available` batch may ' +
      'not already be past expiry (Kathmandu day; expiring today is ' +
      'fine) — record an expired delivery with `status: "expired"`. ' +
      'The daily expiry job flips `available` batches past this date ' +
      'to `expired`.',
    '2026-12-20',
  )
    .nullable()
    .optional(),
  supplierName: z.string().trim().min(1).max(255).nullable().optional().openapi({
    description: 'Who supplied this batch, free text. `null` clears it.',
    example: 'Kalimati Wholesale',
  }),
};

export const CreateBatchBodySchema = registry.register(
  'CreateBatchBody',
  z
    .object({
      ...batchFields,
      status: z
        .enum(['available', 'expired'])
        .optional()
        .openapi({
          description:
            'Default `available`. `expired` records a delivery that ' +
            'arrived already past expiry (its `expiryDate` may then be ' +
            'in the past). `depleted`/`discarded` are reached by PATCH, ' +
            'not at creation.',
          example: 'available',
        }),
    })
    .strict()
    .openapi({
      description:
        'Record one received batch of the product. Visibility only: ' +
        'inventory balances do not change (record a restock movement ' +
        'for stock). `receivedAt` is stamped by the server.',
      additionalProperties: false,
    }),
);
export type CreateBatchBody = z.infer<typeof CreateBatchBodySchema>;

export const UpdateBatchBodySchema = registry.register(
  'UpdateBatchBody',
  z
    .object({
      batchNumber: batchFields.batchNumber,
      quantity: batchFields.quantity.optional(),
      remainingQty: batchFields.remainingQty,
      costPrice: batchFields.costPrice,
      harvestDate: batchFields.harvestDate,
      expiryDate: batchFields.expiryDate,
      supplierName: batchFields.supplierName,
      status: z
        .enum(BATCH_STATUSES)
        .optional()
        .openapi({
          description:
            'Lifecycle move: `available` → `depleted`/`expired`/' +
            '`discarded`; `depleted`/`expired` → `available` (a ' +
            'correction — the merged remainder/expiry must then be ' +
            'coherent) or `discarded`. `discarded` is terminal and the ' +
            'batch becomes immutable. Illegal moves are 422 ' +
            '(`illegal_status_transition`).',
          example: 'depleted',
        }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial batch update; at least one field is required. Rules ' +
        'are checked on the merged state, so lowering `quantity` below ' +
        'the stored `remainingQty`, or moving `expiryDate` before the ' +
        'stored `harvestDate`, is 422 even though the body alone looks ' +
        'fine. A no-op PATCH writes nothing and audits nothing.',
      additionalProperties: false,
    }),
);
export type UpdateBatchBody = z.infer<typeof UpdateBatchBodySchema>;

export const BatchListQuerySchema = registry.register(
  'BatchListQuery',
  z
    .object({
      cursor: cursorSchema,
      limit: limitSchema,
      status: z.enum(BATCH_STATUSES).optional().openapi({
        description: 'Only batches in this status. Omit for every status.',
        example: 'available',
      }),
    })
    .strict()
    .openapi({ description: 'Batch list query.', additionalProperties: false }),
);
export type BatchListQuery = z.infer<typeof BatchListQuerySchema>;

export const NearExpiryQuerySchema = registry.register(
  'NearExpiryQuery',
  z
    .object({
      cursor: cursorSchema,
      limit: limitSchema,
      days: z.coerce
        .number()
        .int()
        .min(0)
        .max(365)
        .optional()
        .openapi({
          description:
            'Horizon in calendar days from today (Asia/Kathmandu), ' +
            'default 7, at most 365. `available` batches expiring on or ' +
            'before today + `days` are listed — already-overdue batches ' +
            'included, first. `days=0` lists what expires today or ' +
            'earlier.',
          example: 7,
        }),
    })
    .strict()
    .openapi({ description: 'Near-expiry list query.', additionalProperties: false }),
);
export type NearExpiryQuery = z.infer<typeof NearExpiryQuerySchema>;

/** One batch, as the store console sees it. Never public. */
export const BatchResponseSchema = registry.register(
  'BatchResponse',
  z
    .object({
      id: z.string().uuid(),
      productId: z.string().uuid(),
      batchNumber: z.string().nullable().describe('Supplier lot code, when recorded.'),
      quantity: z.string().describe('Amount received, decimal string (3dp) in baseUnit.'),
      remainingQty: z
        .string()
        .describe('Believed remainder, decimal string (3dp). Not decremented by sales (G8).'),
      costPrice: z
        .string()
        .nullable()
        .describe('NPR cost per baseUnit, decimal string (2dp), when recorded.'),
      harvestDate: z.string().nullable().describe('Calendar date YYYY-MM-DD, when recorded.'),
      expiryDate: z.string().nullable().describe('Calendar date YYYY-MM-DD, when recorded.'),
      status: z.enum(BATCH_STATUSES),
      supplierName: z.string().nullable(),
      receivedAt: z.string().describe('ISO 8601 timestamp the batch was recorded.'),
    })
    .openapi({
      description:
        'One stock batch. Quantities and cost are decimal strings, ' +
        'never JSON numbers; dates are calendar dates.',
      additionalProperties: false,
    }),
);
export type BatchResponse = z.infer<typeof BatchResponseSchema>;

export const BatchListResponseSchema = registry.register(
  'BatchListResponse',
  z
    .object({
      items: z.array(BatchResponseSchema),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description:
        'One keyset page of a product’s batches in expiry order ' +
        '(soonest first, undated last, then received order).',
      additionalProperties: false,
    }),
);
export type BatchListResponse = z.infer<typeof BatchListResponseSchema>;

/** One near-expiry batch with its product named, for the console list. */
export const NearExpiryItemResponseSchema = registry.register(
  'NearExpiryItemResponse',
  BatchResponseSchema.extend({
    nameEn: z.string(),
    nameNe: z.string(),
    baseUnit: z.enum(PRODUCT_UNITS).describe('The unit the quantities count in.'),
  }).openapi({
    description:
      'One `available` batch near (or past) expiry, with its product’s ' +
      'names and base unit so the console list needs no second call.',
    additionalProperties: false,
  }),
);
export type NearExpiryItemResponse = z.infer<typeof NearExpiryItemResponseSchema>;

export const NearExpiryListResponseSchema = registry.register(
  'NearExpiryListResponse',
  z
    .object({
      items: z.array(NearExpiryItemResponseSchema),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description:
        'One keyset page of the store’s `available` batches expiring ' +
        'within the horizon, soonest expiry first (overdue first).',
      additionalProperties: false,
    }),
);
export type NearExpiryListResponse = z.infer<typeof NearExpiryListResponseSchema>;
