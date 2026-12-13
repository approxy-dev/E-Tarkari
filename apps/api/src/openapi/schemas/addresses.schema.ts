import { NEPAL_BOUNDS, normalizeNepaliPhone } from '@etarkari/shared/constants';
import { registry, z } from '../registry.js';

/**
 * Address-book schemas (T2.15).
 *
 * These objects are both the runtime validation and the published document
 * (ADR 0005). The Nepal bounding box comes from `NEPAL_BOUNDS` in
 * `packages/shared` — the one file that owns those four numbers, shared with
 * the clients — rather than a second copy here that could drift from the
 * map the customer picked the pin on. Field lengths mirror the `addresses`
 * columns in migration `0001`, so a value the API accepts is a value the
 * database can store.
 */

const latitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLat)
  .max(NEPAL_BOUNDS.maxLat)
  .openapi({
    description: `Latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ${NEPAL_BOUNDS.maxLat}).`,
    example: 28.687,
  });

const longitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLng)
  .max(NEPAL_BOUNDS.maxLng)
  .openapi({
    description: `Longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
    example: 80.589,
  });

/** Optional free-text fields. `null` clears the stored value on PATCH. */
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

/**
 * A recipient phone, or `null` to clear it. Built on the same
 * `normalizeNepaliPhone` as `auth/phone.schema.ts` rather than wrapping
 * that schema in a union: a union failure collapses to `invalid_union`,
 * losing the `phone_invalid` rule the client renders, while this keeps the
 * one rule name for the one failure.
 */
const recipientPhoneSchema = z
  .string()
  .trim()
  .nullable()
  .superRefine((value, ctx) => {
    if (value !== null && normalizeNepaliPhone(value) === null) {
      ctx.addIssue({ code: 'custom', params: { rule: 'phone_invalid' } });
    }
  })
  .transform((value) => (value === null ? null : (normalizeNepaliPhone(value) ?? value)))
  .optional()
  .openapi({
    description:
      'Recipient’s Nepali mobile number, in any accepted spelling; stored ' +
      'normalized to E.164. `null` clears it.',
    example: '+9779812345678',
  });

const wardNoSchema = z
  .number()
  .int()
  .min(1)
  .max(35)
  .nullable()
  .optional()
  .openapi({ description: 'Ward number, 1–35. `null` clears it.' });

export const AddressResponseSchema = registry.register(
  'AddressResponse',
  z
    .object({
      id: z.string().uuid(),
      label: z.string().nullable().describe('Caller-chosen label, e.g. "Home".'),
      recipientName: z.string().nullable(),
      recipientPhone: z.string().nullable().describe('Normalized to E.164 when set.'),
      addressText: z.string(),
      landmark: z.string().nullable(),
      district: z.string().nullable(),
      municipality: z.string().nullable(),
      wardNo: z.number().int().nullable(),
      tole: z.string().nullable(),
      latitude: z.number(),
      longitude: z.number(),
      isDefault: z.boolean().describe('Exactly one saved address is the default, when any exist.'),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({ description: 'One saved delivery address.', additionalProperties: false }),
);
export type AddressResponse = z.infer<typeof AddressResponseSchema>;

export const AddressListResponseSchema = registry.register(
  'AddressListResponse',
  z
    .array(AddressResponseSchema)
    .openapi({ description: 'Saved addresses, default first, then most recently created.' }),
);
export type AddressListResponse = z.infer<typeof AddressListResponseSchema>;

export const CreateAddressBodySchema = registry.register(
  'CreateAddressBody',
  z
    .object({
      label: optionalText(50),
      recipientName: optionalText(255),
      recipientPhone: recipientPhoneSchema,
      addressText: z.string().trim().min(1).max(500),
      landmark: optionalText(255),
      district: optionalText(100),
      municipality: optionalText(150),
      wardNo: wardNoSchema,
      tole: optionalText(150),
      latitude: latitudeSchema,
      longitude: longitudeSchema,
      isDefault: z
        .boolean()
        .optional()
        .openapi({
          description:
            'Make this the default address. The first saved address becomes ' +
            'the default automatically, even when this is `false`.',
        }),
    })
    .strict()
    .openapi({
      description: 'Save a delivery address. At most 10 active addresses per customer.',
      additionalProperties: false,
    }),
);
export type CreateAddressBody = z.infer<typeof CreateAddressBodySchema>;

export const UpdateAddressBodySchema = registry.register(
  'UpdateAddressBody',
  z
    .object({
      label: optionalText(50),
      recipientName: optionalText(255),
      recipientPhone: recipientPhoneSchema,
      addressText: z.string().trim().min(1).max(500).optional(),
      landmark: optionalText(255),
      district: optionalText(100),
      municipality: optionalText(150),
      wardNo: wardNoSchema,
      tole: optionalText(150),
      latitude: latitudeSchema.optional(),
      longitude: longitudeSchema.optional(),
      isDefault: z
        .boolean()
        .optional()
        .openapi({
          description:
            '`true` makes this the default. `false` on the current default ' +
            'promotes the most recently created other address; the only saved ' +
            'address cannot stop being the default (422).',
        }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
      // A pin is a pair. Accepting one coordinate would silently move the
      // address along one axis to a place the customer never picked.
      if ((body.latitude === undefined) !== (body.longitude === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [body.latitude === undefined ? 'latitude' : 'longitude'],
          params: { rule: 'coordinates_pair' },
        });
      }
    })
    .openapi({
      description:
        'Partial address update. At least one field is required; ' +
        '`latitude` and `longitude` must be sent together. Optional text ' +
        'fields accept `null` to clear them.',
      additionalProperties: false,
    }),
);
export type UpdateAddressBody = z.infer<typeof UpdateAddressBodySchema>;
