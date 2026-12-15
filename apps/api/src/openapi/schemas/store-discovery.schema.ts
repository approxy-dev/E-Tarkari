import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import { registry, z } from '../registry.js';

/**
 * Public store discovery schemas (T4.01): the shopfront list and the
 * slug profile.
 *
 * Two deliberate absences, because this shape is anonymous:
 * `commissionRate` (platform/store commercial terms) and `ownerId`
 * (an account identifier shoppers have no use for) never appear here,
 * however convenient reusing `StoreResponse` would be. The list item
 * is a card, not the profile: no descriptions, contact or pin — the
 * slug detail carries those.
 *
 * Quote fields (`distanceM`, `serviceable`, `reason`, `fee`,
 * `feeSource`) are null when the caller sent no point: not evaluated
 * is not the same answer as evaluated-and-refused, so `serviceable`
 * is `boolean | null` rather than a false that would read as "this
 * store cannot deliver to you" before the shopper shared a location.
 * `minOrderAmount` is the exception: priced, it is the quote's
 * minimum for the point (a covering zone may raise it); unpriced or
 * point-less, it is the store's base minimum, which is true either
 * way and is what a card shows.
 */

export const StoreDiscoveryQuerySchema = registry.register(
  'StoreDiscoveryQuery',
  z
    .object({
      latitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLat)
        .max(NEPAL_BOUNDS.maxLat)
        .optional()
        .openapi({
          description:
            `Delivery point latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ` +
            `${NEPAL_BOUNDS.maxLat}). Send with \`longitude\` or not at all.`,
          example: 28.687,
        }),
      longitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLng)
        .max(NEPAL_BOUNDS.maxLng)
        .optional()
        .openapi({
          description:
            `Delivery point longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ` +
            `${NEPAL_BOUNDS.maxLng}). Send with \`latitude\` or not at all.`,
          example: 80.589,
        }),
      query: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'Case-insensitive substring match over the English name, Nepali ' +
            'name and slug. `%` and `_` are literal characters, not wildcards.',
          example: 'tarkari',
        }),
      categoryId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'Only stores with at least one active product in this category ' +
            'or any of its active subcategories. An unknown or inactive ' +
            'category simply matches no stores.',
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
            'position in one ordering: restart the walk when the point or ' +
            'filters change.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Page size, default 20, clamped to 1–100.',
        example: 20,
      }),
    })
    .strict()
    .superRefine((query, ctx) => {
      // A point is a pair, as on store pins and addresses: one
      // coordinate would silently quote against a wrong location.
      if ((query.latitude === undefined) !== (query.longitude === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [query.latitude === undefined ? 'latitude' : 'longitude'],
          params: { rule: 'coordinates_pair' },
        });
      }
    })
    .openapi({
      description:
        'Store discovery query. With a point, approved stores inside the ' +
        'discovery window (the greater of the store’s delivery radius and ' +
        '10 km) are quoted and ordered serviceable-and-open first, then ' +
        'serviceable-but-closed, then unserviceable, each by distance. ' +
        'Without a point, every approved store is listed by rating.',
      additionalProperties: false,
    }),
);
export type StoreDiscoveryQuery = z.infer<typeof StoreDiscoveryQuerySchema>;

/** Why a store cannot deliver to the point right now; mirrors the quote. */
export const StoreDiscoveryReasonSchema = registry.register(
  'StoreDiscoveryReason',
  z.enum(['out_of_range', 'no_fee_tier', 'store_closed']).openapi({
    description:
      'Why `serviceable` is false: beyond the delivery radius, no fee ' +
      'tier (and no covering zone) prices the distance, or the store is ' +
      'closed. Geography/config reasons win over `store_closed`; ' +
      '`openNow` always says which.',
  }),
);
export type StoreDiscoveryReason = z.infer<typeof StoreDiscoveryReasonSchema>;

const ratingFields = {
  ratingAvg: z.string().describe('Decimal string, 0–5.'),
  ratingCount: z.number().int(),
};

const addressSummaryFields = {
  addressText: z.string(),
  district: z.string().nullable(),
  municipality: z.string().nullable(),
  wardNo: z.number().int().nullable(),
};

export const PublicStoreListItemSchema = registry.register(
  'PublicStoreListItem',
  z
    .object({
      id: z.string().uuid(),
      slug: z.string(),
      nameEn: z.string(),
      nameNe: z.string(),
      logoUrl: z.string().nullable().describe('Public URL of the logo, when one is set.'),
      bannerUrl: z
        .string()
        .nullable()
        .describe('Public URL of the cover banner, when one is set. Never the logo.'),
      ...ratingFields,
      distanceM: z
        .number()
        .int()
        .nullable()
        .describe('Straight-line distance from the store pin, metres. Null without a point.'),
      serviceable: z
        .boolean()
        .nullable()
        .describe(
          'True when the store can deliver to the point right now (priced ' +
            'and open). Null when no point was sent: not evaluated.',
        ),
      reason: StoreDiscoveryReasonSchema.nullable().describe(
        'Why not, when `serviceable` is false; null when serviceable or unevaluated.',
      ),
      fee: z
        .string()
        .nullable()
        .describe(
          'Delivery fee for the point, decimal string NPR, before any ' +
            'free-delivery threshold. Present when a zone/tier priced the ' +
            'point, even if the store is closed; null when unpriced or ' +
            'no point was sent.',
        ),
      feeSource: z
        .enum(['zone', 'tier'])
        .nullable()
        .describe('Which config priced the point: a covering zone wins over tiers.'),
      minOrderAmount: z
        .string()
        .describe(
          'Minimum order, decimal string NPR: the quote’s minimum for the ' +
            'point when priced (a zone may raise it), otherwise the ' +
            'store’s base minimum.',
        ),
      freeDeliveryAbove: z
        .string()
        .nullable()
        .describe('Store free-delivery threshold, decimal string NPR, when set.'),
      openNow: z.boolean().describe('Open at this moment: switched on and inside today’s hours.'),
      isOpen: z
        .boolean()
        .describe('The owner’s open switch, regardless of hours. `openNow` is the verdict.'),
      ...addressSummaryFields,
    })
    .openapi({
      description: 'One approved store as a discovery card.',
      additionalProperties: false,
    }),
);
export type PublicStoreListItem = z.infer<typeof PublicStoreListItemSchema>;

export const PublicStoreListResponseSchema = registry.register(
  'PublicStoreListResponse',
  z
    .object({
      items: z.array(PublicStoreListItemSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of approved stores.',
      additionalProperties: false,
    }),
);
export type PublicStoreListResponse = z.infer<typeof PublicStoreListResponseSchema>;

const hoursDaySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6).describe('0 = Sunday … 6 = Saturday.'),
  intervals: z.array(z.object({ openTime: z.string(), closeTime: z.string() })),
});

export const PublicStoreDetailSchema = registry.register(
  'PublicStoreDetail',
  z
    .object({
      id: z.string().uuid(),
      slug: z.string(),
      nameEn: z.string(),
      nameNe: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionNe: z.string().nullable(),
      logoUrl: z.string().nullable(),
      bannerUrl: z.string().nullable(),
      phone: z.string().describe('Store contact phone, E.164.'),
      email: z.string().nullable(),
      addressText: z.string(),
      addressTextNe: z.string().nullable(),
      district: z.string().nullable(),
      municipality: z.string().nullable(),
      wardNo: z.number().int().nullable(),
      latitude: z.number(),
      longitude: z.number(),
      ...ratingFields,
      openNow: z.boolean(),
      isOpen: z.boolean(),
      timezone: z.string().describe('The timezone `hours` are local to.'),
      avgPrepMinutes: z.number().int(),
      minOrderAmount: z.string().describe('Base minimum order, decimal string NPR.'),
      freeDeliveryAbove: z.string().nullable().describe('Decimal string, NPR.'),
      maxDeliveryDistanceM: z
        .number()
        .int()
        .describe('Delivery radius in metres; beyond it the quote is `out_of_range`.'),
      hours: z
        .object({
          configured: z
            .boolean()
            .describe(
              'False when no hours are stored: the store then counts as ' +
                'open whenever it is switched on. `days` is still the ' +
                'full week grid (all empty).',
            ),
          days: z.array(hoursDaySchema).describe('Seven entries, Sunday first.'),
        })
        .openapi({ additionalProperties: false }),
      deliveryTiers: z
        .array(
          z.object({
            upToDistanceM: z.number().int(),
            fee: z.string().describe('Decimal string, NPR.'),
          }),
        )
        .describe(
          'Distance fee tiers, smallest threshold first. The smallest tier ' +
            'covering a distance prices it, unless a zone covers the point.',
        ),
      deliveryZones: z
        .array(
          z.object({
            id: z.string().uuid(),
            name: z.string(),
            fee: z.string().describe('Decimal string, NPR.'),
            minOrderAmount: z.string().describe('Decimal string, NPR.'),
          }),
        )
        .describe(
          'Active delivery zones by fee, cheapest first — summary only; ' +
            'the polygon is store config, and the quote is the verdict ' +
            'for a point. A zone never extends the delivery radius.',
        ),
    })
    .openapi({
      description:
        'One approved store as shoppers see it. Pending, suspended, ' +
        'closed, deleted and missing slugs answer the same 404.',
      additionalProperties: false,
    }),
);
export type PublicStoreDetail = z.infer<typeof PublicStoreDetailSchema>;
