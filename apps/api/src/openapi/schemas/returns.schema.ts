import {
  PRODUCT_UNITS,
  RESOLUTION_TYPES,
  RETURN_REASONS,
  RETURN_STATUSES,
} from '@etarkari/shared/enums';
import { QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';

/**
 * Return schemas (T5.06): the customer claim, the customer and
 * store lists, the detail both sides read, and the store/admin
 * decisions.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §6:
 *
 *   - **`amount` is the claimed share**, computed from the frozen
 *     order snapshot: each line's `lineTotal` (already net of its
 *     line discount) less its pro-rata share of the order coupon,
 *     times claimed/fulfilled quantity, floored to the paisa.
 *     Delivery fee/tax/packaging are not refunded. For a
 *     replacement claim it is the value being replaced; the
 *     settlement is goods, not money.
 *   - **Photos are upload ids**, never file keys: the customer
 *     uploads `return_photo` evidence through `/me/uploads`
 *     (private purpose), attaches the confirmed ids here, and
 *     downloads through `/me/uploads/:id/download` as owner (an
 *     admin may too, audited). No public URL exists for them.
 *   - **The walk is `requested → approved → (pickup_scheduled →
 *     received) → completed`, or `rejected`.** Pickup/receive are
 *     optional tracking steps; completion settles from any
 *     approved state and writes the `refunds` row (refund /
 *     store-credit — money moves when an admin processes it,
 *     T5.05) or the zero-total replacement order.
 */

const cursorField = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitField = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

const statusField = z
  .enum(RETURN_STATUSES)
  .optional()
  .openapi({ description: 'Only returns in this status. Omit for every return.' });

export const CreateReturnBodySchema = registry.register(
  'CreateReturnBody',
  z
    .object({
      items: z
        .array(
          z
            .object({
              orderItemId: z
                .string()
                .uuid()
                .openapi({ description: 'The delivered order line being claimed.' }),
              quantity: z
                .string()
                .regex(QUANTITY_STRING)
                .openapi({
                  description:
                    'How much of the line is claimed, in sold units, decimal ' +
                    'string (never a JSON number). Above zero, and cumulative ' +
                    'claims against a line never exceed the fulfilled quantity.',
                  example: '0.500',
                }),
            })
            .strict()
            .openapi({ additionalProperties: false }),
        )
        .min(1)
        .max(50)
        .openapi({ description: 'The claimed lines, one entry per order item.' }),
      reason: z.enum(RETURN_REASONS).openapi({ description: 'Why the claim is being made.' }),
      resolution: z.enum(RESOLUTION_TYPES).openapi({
        description:
          'What the customer wants: `refund` (back through the original ' +
          'payment — COD becomes wallet credit), `store_credit` (wallet ' +
          'credit), or `replacement` (a zero-total replacement order). ' +
          'Money resolutions need a refundable item; replacement needs a ' +
          'returnable one (the policy frozen at sale time).',
      }),
      description: z
        .string()
        .trim()
        .min(1)
        .max(1000)
        .optional()
        .openapi({ description: 'Free-text detail for the store reviewer.' }),
      photoUploadIds: z
        .array(z.string().uuid())
        .max(5)
        .default([])
        .openapi({
          description:
            'Confirmed `return_photo` upload ids owned by the caller ' +
            '(upload and confirm through `/me/uploads` first). Another ' +
            'user’s upload, an unconfirmed one, or a different purpose ' +
            'is refused. Photos are private: no public URL exists.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Claim a return against a delivered order, inside each item’s ' +
        'claim window (hours from delivery, frozen at sale time).',
      additionalProperties: false,
    }),
);
export type CreateReturnBody = z.infer<typeof CreateReturnBodySchema>;

export const ReturnListQuerySchema = registry.register(
  'ReturnListQuery',
  z
    .object({ status: statusField, cursor: cursorField, limit: limitField })
    .strict()
    .openapi({
      description:
        'Return list query. The customer list is newest first; the store ' +
        'queue is oldest first (`status=requested` is the review queue).',
      additionalProperties: false,
    }),
);
export type ReturnListQuery = z.infer<typeof ReturnListQuerySchema>;

/**
 * The global admin returns queue (T7.04): the store queue's
 * shape plus an optional store scope, so the `returns` count
 * in `GET /admin/queues` has an admin drill-down that does not
 * require knowing which store a claim belongs to first.
 * Decisions stay on the store routes (admin override there).
 */
export const AdminReturnListQuerySchema = registry.register(
  'AdminReturnListQuery',
  z
    .object({
      status: z
        .enum(RETURN_STATUSES)
        .optional()
        .openapi({
          description:
            'Only returns in this status. Omit for every return; ' +
            '`status=requested` is the review queue.',
        }),
      storeId: z.string().uuid().optional().openapi({ description: 'Only this store’s.' }),
      cursor: cursorField,
      limit: limitField,
    })
    .strict()
    .openapi({
      description:
        'Admin return list query. Pages are oldest first (`createdAt`, then ' +
        '`id`) — the queue is worked front to back, like the store queue.',
      additionalProperties: false,
    }),
);
export type AdminReturnListQuery = z.infer<typeof AdminReturnListQuerySchema>;

export const ApproveReturnBodySchema = registry.register(
  'ApproveReturnBody',
  z
    .object({
      note: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .openapi({
          description:
            'Optional note stored as the review note — the customer sees ' +
            'it on the return detail.',
        }),
    })
    .strict()
    .openapi({ description: 'Approve a requested return.', additionalProperties: false }),
);
export type ApproveReturnBody = z.infer<typeof ApproveReturnBodySchema>;

export const RejectReturnBodySchema = registry.register(
  'RejectReturnBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the claim is refused. Stored as the review note — the ' +
            'customer sees it — and in the audit log, so it must not ' +
            'contain secrets.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Reject a return. Terminal, and it frees the claimed quantities ' +
        'for a corrected claim inside the window.',
      additionalProperties: false,
    }),
);
export type RejectReturnBody = z.infer<typeof RejectReturnBodySchema>;

/** The customer a return belongs to, as both sides read it. */
export const ReturnCustomerSchema = registry.register(
  'ReturnCustomer',
  z
    .object({
      id: z.string().uuid(),
      fullName: z.string(),
      phone: z.string().describe('E.164. Shown so the store can reach the customer.'),
    })
    .openapi({ description: 'The return’s customer.', additionalProperties: false }),
);
export type ReturnCustomer = z.infer<typeof ReturnCustomerSchema>;

const summaryFields = {
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  orderNumber: z.string().describe('The human order number, as a decimal string.'),
  storeId: z.string().uuid(),
  customer: ReturnCustomerSchema,
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(RETURN_REASONS),
  description: z.string().nullable(),
  resolution: z.enum(RESOLUTION_TYPES),
  amount: z
    .string()
    .describe(
      'Claimed share of the order’s goods value, NPR decimal string: ' +
        'line totals less their pro-rata coupon share, times ' +
        'claimed/fulfilled quantity, floored to the paisa. The refund ' +
        'or store-credit amount on completion; the value replaced for ' +
        'a replacement claim.',
    ),
  refundId: z
    .string()
    .uuid()
    .nullable()
    .describe(
      'The refund row completion queued (refund/store-credit), or null ' +
        'before completion, for a replacement, or when the claimed ' +
        'amount is zero.',
    ),
  replacementOrderId: z
    .string()
    .uuid()
    .nullable()
    .describe('The zero-total replacement order completion created, or null.'),
  replacementOrderNumber: z
    .string()
    .nullable()
    .describe('The replacement order’s human number, or null.'),
  reviewedBy: z
    .string()
    .uuid()
    .nullable()
    .describe('Who approved or rejected the return, or null while requested.'),
  reviewedAt: z.string().nullable().describe('When it was reviewed, ISO 8601 UTC, or null.'),
  reviewNote: z.string().nullable().describe('The approval note or rejection reason, or null.'),
  createdAt: z.string().describe('When the claim was made, ISO 8601 UTC.'),
  updatedAt: z.string().describe('When the return last changed, ISO 8601 UTC.'),
};

/** One return as a list renders it (customer list and store queue share the shape). */
export const ReturnSummarySchema = registry.register(
  'ReturnSummary',
  z
    .object({
      ...summaryFields,
      itemCount: z.number().int().describe('Claimed lines.'),
      photoCount: z.number().int().describe('Attached evidence photos.'),
    })
    .openapi({ description: 'One return claim, summarised.', additionalProperties: false }),
);
export type ReturnSummary = z.infer<typeof ReturnSummarySchema>;

export const ReturnListResponseSchema = registry.register(
  'ReturnListResponse',
  z
    .object({
      items: z.array(ReturnSummarySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({ description: 'One keyset page of returns.', additionalProperties: false }),
);
export type ReturnListResponse = z.infer<typeof ReturnListResponseSchema>;

/** One claimed line, from the order snapshot. */
export const ReturnItemSchema = registry.register(
  'ReturnItem',
  z
    .object({
      orderItemId: z.string().uuid(),
      variantId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS),
      quantity: z.string().describe('Claimed quantity in sold units, decimal string (3dp).'),
      quantityFulfilled: z
        .string()
        .describe('Actually delivered quantity of the line, decimal string (3dp).'),
      unitPrice: z.string().describe('Snapshot unit price, NPR decimal string.'),
      lineTotal: z.string().describe('Snapshot line total, NPR decimal string.'),
      amount: z.string().describe('This line’s claimed share, NPR decimal string.'),
    })
    .openapi({ description: 'One claimed order line.', additionalProperties: false }),
);
export type ReturnItem = z.infer<typeof ReturnItemSchema>;

/** One evidence photo. The bytes download through `/me/uploads/:id/download` (owner/admin). */
export const ReturnPhotoSchema = registry.register(
  'ReturnPhoto',
  z
    .object({
      uploadId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The `return_photo` upload id, downloadable by its owner or an ' +
            'admin through `/me/uploads/:id/download`. Null only if the ' +
            'upload row is gone; the photo is private either way.',
        ),
    })
    .openapi({ description: 'One return evidence photo.', additionalProperties: false }),
);
export type ReturnPhoto = z.infer<typeof ReturnPhotoSchema>;

/** One return in full: the claim, its lines, its photos, its settlement. */
export const ReturnDetailSchema = registry.register(
  'ReturnDetail',
  z
    .object({
      ...summaryFields,
      items: z.array(ReturnItemSchema),
      photos: z.array(ReturnPhotoSchema),
    })
    .openapi({ description: 'One return claim in full.', additionalProperties: false }),
);
export type ReturnDetail = z.infer<typeof ReturnDetailSchema>;
