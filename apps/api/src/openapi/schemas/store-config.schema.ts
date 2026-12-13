import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import { registry, z } from '../registry.js';
import { moneySchema } from './stores.schema.js';

/**
 * Store operations config schemas (T3.04): weekly hours, delivery fee
 * tiers, delivery zones and the public delivery quote.
 *
 * Shape lives here; meaning lives in `store-config.rules.ts` (week
 * completeness, interval overlap, polygon closure/winding/Nepal
 * bounds) and in PostGIS (polygon validity, area). Money crosses as
 * decimal strings, coordinates as GeoJSON `[longitude, latitude]`
 * positions for zones and `{latitude, longitude}` query fields for
 * the quote — the two spellings each format owns.
 *
 * Lists use the keyset convention from `common/pagination`: `cursor`
 * + `limit` query, `{ items, nextCursor }` response.
 */

// ---- shared list query -------------------------------------------------------

export const CursorListQuerySchema = registry.register(
  'CursorListQuery',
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
    .openapi({ description: 'Keyset pagination query.', additionalProperties: false }),
);
export type CursorListQuery = z.infer<typeof CursorListQuerySchema>;

const nextCursorSchema = z
  .string()
  .nullable()
  .describe('Cursor for the next page, or null when the walk is finished.');

// ---- hours -------------------------------------------------------------------

const timeSchema = z.string().openapi({
  description: 'Store-local time, `HH:MM` (24-hour). Hours do not cross midnight.',
  example: '07:00',
});

const hoursIntervalSchema = z
  .object({ openTime: timeSchema, closeTime: timeSchema })
  .strict()
  .openapi({ additionalProperties: false });

const hoursDaySchema = z
  .object({
    dayOfWeek: z
      .number()
      .int()
      .min(0)
      .max(6)
      .openapi({ description: '0 = Sunday … 6 = Saturday.', example: 1 }),
    intervals: z
      .array(hoursIntervalSchema)
      .max(8)
      .openapi({
        description:
          'Opening intervals that day, any order (stored sorted). Empty means ' +
          'closed that day. Intervals must not overlap; adjacent is fine.',
      }),
  })
  .strict()
  .openapi({ additionalProperties: false });

export const ReplaceStoreHoursBodySchema = registry.register(
  'ReplaceStoreHoursBody',
  z
    .object({ days: z.array(hoursDaySchema) })
    .strict()
    .openapi({
      description:
        'Replace the whole week. Exactly seven day entries, each `dayOfWeek` ' +
        'once; a day with no intervals is closed that day. At least one ' +
        'interval in the week is required — an empty grid would mean "no ' +
        'hours configured", which the store reads as open around the clock; ' +
        'to close entirely, close the store instead.',
      additionalProperties: false,
    }),
);
export type ReplaceStoreHoursBody = z.infer<typeof ReplaceStoreHoursBodySchema>;

export const StoreHoursResponseSchema = registry.register(
  'StoreHoursResponse',
  z
    .object({
      storeId: z.string().uuid(),
      timezone: z.string().describe('The timezone the times are local to.'),
      configured: z
        .boolean()
        .describe(
          'False when no hours are stored: the store then counts as open ' +
            'whenever it is switched on. `days` is still the full week grid.',
        ),
      openNow: z
        .boolean()
        .describe('`store_is_open_now()`: approved, switched on, and inside today’s hours.'),
      days: z.array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6),
          intervals: z.array(z.object({ openTime: z.string(), closeTime: z.string() })),
        }),
      ),
    })
    .openapi({ description: 'A store’s weekly hours grid.', additionalProperties: false }),
);
export type StoreHoursResponse = z.infer<typeof StoreHoursResponseSchema>;

// ---- delivery tiers ------------------------------------------------------------

const upToDistanceSchema = z
  .number()
  .int()
  .min(100)
  .max(100_000)
  .openapi({
    description:
      'This tier’s fee applies up to this distance from the store, in metres. ' +
      'The smallest tier covering the distance wins; two tiers may not share ' +
      'a threshold (422 `tier_overlap`).',
    example: 3000,
  });

export const CreateDeliveryTierBodySchema = registry.register(
  'CreateDeliveryTierBody',
  z
    .object({ upToDistanceM: upToDistanceSchema, fee: moneySchema })
    .strict()
    .openapi({
      description:
        'One distance tier. A distance beyond every tier (but within the ' +
        'store’s delivery radius) quotes `no_fee_tier`, so gaps are allowed ' +
        'but visible in the quote.',
      additionalProperties: false,
    }),
);
export type CreateDeliveryTierBody = z.infer<typeof CreateDeliveryTierBodySchema>;

export const UpdateDeliveryTierBodySchema = registry.register(
  'UpdateDeliveryTierBody',
  z
    .object({
      upToDistanceM: upToDistanceSchema.optional(),
      fee: moneySchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (body.upToDistanceM === undefined && body.fee === undefined) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description: 'Partial tier update; at least one field.',
      additionalProperties: false,
    }),
);
export type UpdateDeliveryTierBody = z.infer<typeof UpdateDeliveryTierBodySchema>;

export const DeliveryTierResponseSchema = registry.register(
  'DeliveryTierResponse',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      upToDistanceM: z.number().int(),
      fee: z.string().describe('Decimal string, NPR.'),
    })
    .openapi({ description: 'One delivery fee tier.', additionalProperties: false }),
);
export type DeliveryTierResponse = z.infer<typeof DeliveryTierResponseSchema>;

export const DeliveryTierListResponseSchema = registry.register(
  'DeliveryTierListResponse',
  z.object({ items: z.array(DeliveryTierResponseSchema), nextCursor: nextCursorSchema }).openapi({
    description: 'Tiers ordered by `upToDistanceM`, then id (keyset).',
    additionalProperties: false,
  }),
);
export type DeliveryTierListResponse = z.infer<typeof DeliveryTierListResponseSchema>;

// ---- delivery zones --------------------------------------------------------------

export const GeoJsonPolygonSchema = registry.register(
  'GeoJsonPolygon',
  z
    .object({
      type: z.literal('Polygon'),
      coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))).openapi({
        description:
          'Linear rings of `[longitude, latitude]` positions. The first ring ' +
          'is the exterior, the rest are holes. Rings must be closed ' +
          '(first = last position), inside Nepal, and form a valid polygon ' +
          '(no self-intersection). Winding is normalized to RFC 7946.',
      }),
    })
    .strict()
    .openapi({ description: 'A GeoJSON Polygon.', additionalProperties: false }),
);
export type GeoJsonPolygonBody = z.infer<typeof GeoJsonPolygonSchema>;

const zoneFields = {
  name: z.string().trim().min(1).max(100),
  area: GeoJsonPolygonSchema,
  fee: moneySchema,
  minOrderAmount: moneySchema.optional().openapi({
    description:
      'Zone minimum order, decimal string NPR (default "0.00"). The quote ' +
      'applies the greater of this and the store minimum.',
  }),
  isActive: z
    .boolean()
    .optional()
    .openapi({ description: 'Inactive zones are ignored by the quote (default true).' }),
};

export const CreateDeliveryZoneBodySchema = registry.register(
  'CreateDeliveryZoneBody',
  z
    .object(zoneFields)
    .strict()
    .openapi({
      description:
        'A polygon zone whose fee/minimum override the distance tiers for ' +
        'points inside it (the cheapest covering active zone wins). A zone ' +
        'does not extend the store’s delivery radius.',
      additionalProperties: false,
    }),
);
export type CreateDeliveryZoneBody = z.infer<typeof CreateDeliveryZoneBodySchema>;

export const UpdateDeliveryZoneBodySchema = registry.register(
  'UpdateDeliveryZoneBody',
  z
    .object({
      name: zoneFields.name.optional(),
      area: GeoJsonPolygonSchema.optional(),
      fee: moneySchema.optional(),
      minOrderAmount: moneySchema.optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description: 'Partial zone update; at least one field. `area` replaces the polygon.',
      additionalProperties: false,
    }),
);
export type UpdateDeliveryZoneBody = z.infer<typeof UpdateDeliveryZoneBodySchema>;

export const DeliveryZoneResponseSchema = registry.register(
  'DeliveryZoneResponse',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      name: z.string(),
      area: GeoJsonPolygonSchema,
      fee: z.string().describe('Decimal string, NPR.'),
      minOrderAmount: z.string().describe('Decimal string, NPR.'),
      isActive: z.boolean(),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({ description: 'One delivery zone.', additionalProperties: false }),
);
export type DeliveryZoneResponse = z.infer<typeof DeliveryZoneResponseSchema>;

export const DeliveryZoneListResponseSchema = registry.register(
  'DeliveryZoneListResponse',
  z.object({ items: z.array(DeliveryZoneResponseSchema), nextCursor: nextCursorSchema }).openapi({
    description: 'Zones ordered by creation time, then id (keyset).',
    additionalProperties: false,
  }),
);
export type DeliveryZoneListResponse = z.infer<typeof DeliveryZoneListResponseSchema>;

// ---- delivery quote --------------------------------------------------------------

export const DeliveryQuoteQuerySchema = registry.register(
  'DeliveryQuoteQuery',
  z
    .object({
      latitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLat)
        .max(NEPAL_BOUNDS.maxLat)
        .openapi({
          description: `Latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ${NEPAL_BOUNDS.maxLat}).`,
          example: 28.687,
        }),
      longitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLng)
        .max(NEPAL_BOUNDS.maxLng)
        .openapi({
          description: `Longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
          example: 80.589,
        }),
    })
    .strict()
    .openapi({
      description: 'The delivery point, within Nepal.',
      additionalProperties: false,
    }),
);
export type DeliveryQuoteQuery = z.infer<typeof DeliveryQuoteQuerySchema>;

export const DeliveryQuoteResponseSchema = registry.register(
  'DeliveryQuoteResponse',
  z
    .object({
      storeId: z.string().uuid(),
      serviceable: z.boolean().describe('True when the store can deliver to the point right now.'),
      reason: z
        .enum(['out_of_range', 'no_fee_tier', 'store_closed'])
        .nullable()
        .describe(
          'Why not, when `serviceable` is false: beyond the delivery radius, ' +
            'no tier covers the distance, or the store is closed (switched ' +
            'off or outside its hours). Geography/config reasons win over ' +
            '`store_closed`; `openNow` always says which.',
        ),
      openNow: z.boolean().describe('Whether the store is open at this moment.'),
      distanceM: z
        .number()
        .int()
        .nullable()
        .describe('Straight-line distance from the store pin, metres.'),
      fee: z
        .string()
        .nullable()
        .describe(
          'Delivery fee, decimal string NPR, before any free-delivery ' +
            'threshold. Present when a zone/tier priced the point, even if ' +
            'the store is currently closed; null when unpriced.',
        ),
      feeSource: z
        .enum(['zone', 'tier'])
        .nullable()
        .describe('Which config priced the point: a covering zone wins over tiers.'),
      minOrderAmount: z
        .string()
        .nullable()
        .describe('Minimum order for this point, decimal string NPR.'),
      freeDeliveryAbove: z
        .string()
        .nullable()
        .describe('Store free-delivery threshold, decimal string NPR, when set.'),
    })
    .openapi({
      description:
        'The `delivery_quote()` verdict for one point, plus open state. ' +
        'Public for approved stores; any other store answers 404.',
      additionalProperties: false,
    }),
);
export type DeliveryQuoteResponse = z.infer<typeof DeliveryQuoteResponseSchema>;
