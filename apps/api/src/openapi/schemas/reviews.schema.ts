import { registry, z } from '../registry.js';

/**
 * Review schemas (T5.08): the customer's one review of a delivered
 * order, their own list, and the public store list.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §8:
 *
 *   - **Individual ratings are JSON integers 1–5** (the schema's
 *     SMALLINT bounds); **aggregates are decimal strings**
 *     (`ratingAvg: "4.50"`), exactly as discovery/catalog already
 *     render `stores.rating_avg` — one wire format per fact.
 *   - **`storeRating` is required, `riderRating` optional.** The
 *     columns are both nullable, but a review that rates neither
 *     is not a review, and the store list is the surface being
 *     built; a rider-only review stays a database possibility the
 *     API does not offer. Delivered orders always carry a rider
 *     (`chk_rider_present`), so `riderRating` is judged only by
 *     its bounds here — the DB guard remains the backstop.
 *   - **The public item masks the customer** to first name + last
 *     initial (`customerDisplayName`); no id, phone or email ever
 *     crosses. The rider rating is not on the public item either:
 *     it is not the store's to display.
 *   - **No edit, no delete, no moderation**: the roadmap lists
 *     none, the table has no status/updated_at to carry them, and
 *     a second review is a 409, not an update.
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

const ratingField = (description: string) =>
  z.number().int().min(1).max(5).openapi({ description, example: 5 });

export const CreateReviewBodySchema = registry.register(
  'CreateReviewBody',
  z
    .object({
      storeRating: ratingField('Stars for the store, an integer 1–5.'),
      riderRating: ratingField(
        'Stars for the rider who delivered, an integer 1–5. Omit (or null) to rate only the store.',
      )
        .nullable()
        .optional(),
      comment: z
        .string()
        .trim()
        .max(1000)
        .nullable()
        .optional()
        .openapi({
          description:
            'Free-text review, at most 1000 characters, shown publicly ' +
            'on the store’s review list. Blank is stored as no comment.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Review a delivered order. One review per order; a second is ' +
        '409 `REVIEW_ALREADY_EXISTS`, never an edit.',
      additionalProperties: false,
    }),
);
export type CreateReviewBody = z.infer<typeof CreateReviewBodySchema>;

export const ReviewListQuerySchema = registry.register(
  'ReviewListQuery',
  z.object({ cursor: cursorField, limit: limitField }).strict().openapi({
    description: 'Review list query: newest first.',
    additionalProperties: false,
  }),
);
export type ReviewListQuery = z.infer<typeof ReviewListQuerySchema>;

/**
 * The review as its author reads it — the create answer and the
 * `/me/reviews` item. The aggregates are the store's/rider's
 * maintained values after this review landed (the 0011 trigger),
 * so a client can update its rating displays without a re-read.
 */
export const ReviewSchema = registry.register(
  'Review',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z
        .string()
        .describe('The order’s human number, as a string (BIGINT on the wire).'),
      storeId: z.string().uuid(),
      storeNameEn: z.string(),
      storeNameNe: z.string(),
      storeRating: z.number().int().min(1).max(5).nullable(),
      riderRating: z.number().int().min(1).max(5).nullable(),
      comment: z.string().nullable(),
      storeRatingAvg: z.string().describe('Decimal string, 0–5, two places.'),
      storeRatingCount: z.number().int(),
      riderRatingAvg: z
        .string()
        .nullable()
        .describe('Decimal string, 0–5, two places; null when the order had no rider.'),
      riderRatingCount: z.number().int().nullable(),
      createdAt: z.string().datetime(),
    })
    .openapi({
      description:
        'One review of a delivered order, with the maintained store ' +
        'and rider rating aggregates as they stand after it.',
      additionalProperties: false,
    }),
);
export type Review = z.infer<typeof ReviewSchema>;

export const MyReviewsResponseSchema = registry.register(
  'MyReviewsResponse',
  z
    .object({
      items: z.array(ReviewSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of the caller’s reviews, newest first.',
      additionalProperties: false,
    }),
);
export type MyReviewsResponse = z.infer<typeof MyReviewsResponseSchema>;

/**
 * The public store-review item. Deliberately the smallest shape
 * that renders a review card: stars, words, a masked name, a date.
 * No customer id, no order id/number, no rider rating.
 */
export const PublicReviewSchema = registry.register(
  'PublicReview',
  z
    .object({
      id: z.string().uuid(),
      storeRating: z.number().int().min(1).max(5),
      comment: z.string().nullable(),
      customerDisplayName: z
        .string()
        .describe(
          'Masked reviewer name: first name plus last initial ' +
            '(“Asha S.”), or “Customer” when no name may be shown.',
        ),
      createdAt: z.string().datetime(),
    })
    .openapi({
      description: 'One public review of a store, reviewer masked.',
      additionalProperties: false,
    }),
);
export type PublicReview = z.infer<typeof PublicReviewSchema>;

export const StoreReviewsResponseSchema = registry.register(
  'StoreReviewsResponse',
  z
    .object({
      items: z.array(PublicReviewSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of a store’s public reviews, newest first.',
      additionalProperties: false,
    }),
);
export type StoreReviewsResponse = z.infer<typeof StoreReviewsResponseSchema>;
