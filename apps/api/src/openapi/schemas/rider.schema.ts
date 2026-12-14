import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import {
  KYC_STATUSES,
  RIDER_DOC_TYPES,
  RIDER_STATUSES,
  VEHICLE_TYPES,
} from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Rider onboarding schemas (T6.01), recorded in
 * `docs/phase6-notes.md` §1.
 *
 * Decisions where the roadmap was silent:
 *
 *   - **Coordinates are `latitude`/`longitude` JSON numbers**, the
 *     addresses/stores wire format (one format per fact), validated
 *     against `NEPAL_BOUNDS` and stored longitude-first. Money-like
 *     values (`riderCommissionRate`, `perDeliveryBonus`,
 *     `ratingAvg`) are decimal strings, as everywhere.
 *   - **Identity numbers cross once, inbound only.** The bodies
 *     accept `citizenshipNumber`/`licenseNumber` as typed (spaces
 *     and hyphens allowed; the service canonicalises before
 *     encrypting/hashing); every response carries only the masked
 *     last-4. There is no field anywhere that returns the number.
 *   - **`licenseExpiry` is a `YYYY-MM-DD` calendar date** (the
 *     column is `DATE`), required and judged future-dated by the
 *     service against the Kathmandu day.
 *   - **Documents attach by upload id**, the returns-photo pattern
 *     (T5.06): the wire never carries a private file key, and the
 *     profile answers document status plus the upload id (bytes
 *     download through `/me/uploads/:id/download`, owner/admin,
 *     audited). No public URL exists for a rider document.
 */

const latitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLat)
  .max(NEPAL_BOUNDS.maxLat)
  .openapi({
    description: `Home latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ${NEPAL_BOUNDS.maxLat}).`,
    example: 28.687,
  });

const longitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLng)
  .max(NEPAL_BOUNDS.maxLng)
  .openapi({
    description: `Home longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
    example: 80.589,
  });

const addressTextSchema = z.string().trim().min(1).max(500);

/**
 * An identity number as typed. Shape only — canonicalisation and
 * the 5–30 alphanumeric rule are the service's
 * (`normalizeIdentityNumber`), answered as a field error naming
 * the rule, never echoing the value.
 */
const identityNumberSchema = (label: string) =>
  z
    .string()
    .trim()
    .min(5)
    .max(40)
    .openapi({
      description:
        `${label} number as printed on the document. Spaces and hyphens are ` +
        'allowed and ignored. Stored encrypted; never returned — responses ' +
        'carry only the masked last four digits.',
    });

const licenseExpirySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a YYYY-MM-DD date')
  .openapi({
    description:
      'Driving license expiry date, `YYYY-MM-DD`. Must be in the future ' +
      '(Asia/Kathmandu) at onboarding and on every change.',
    example: '2028-01-15',
  });

const vehicleTypeSchema = z.enum(VEHICLE_TYPES).openapi({
  description: 'Vehicle the rider delivers with.',
  example: 'motorcycle',
});

const vehicleNumberSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .openapi({
    description:
      'Vehicle registration number as printed on the plate. Spaces and ' +
      'hyphens are allowed and ignored; the canonical compact form is ' +
      'stored and returned. Required for every vehicle type (the schema ' +
      'column is NOT NULL UNIQUE) — bicycle riders enter a frame or other ' +
      'identifying number.',
    example: 'SU1PA1111',
  });

export const RiderDocumentSchema = registry.register(
  'RiderDocument',
  z
    .object({
      docType: z.enum(RIDER_DOC_TYPES),
      status: z
        .enum(KYC_STATUSES)
        .describe('Per-document review status; `pending` until an admin reviews (T6.02).'),
      uploadId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The confirmed `rider_document` upload holding the bytes, ' +
            'downloadable by the owner or an admin through ' +
            '`/me/uploads/:id/download`. Null only if the upload row is ' +
            'gone. There is no public URL.',
        ),
      createdAt: z.string().describe('ISO 8601 timestamp of the current attachment.'),
    })
    .openapi({
      description: 'One attached KYC document. Private: no file key, no public URL.',
      additionalProperties: false,
    }),
);
export type RiderDocument = z.infer<typeof RiderDocumentSchema>;

export const RiderProfileSchema = registry.register(
  'RiderProfile',
  z
    .object({
      id: z.string().uuid().describe('The rider profile id (distinct from the user id).'),
      addressText: z.string(),
      latitude: z.number().describe('Home latitude.'),
      longitude: z.number().describe('Home longitude.'),
      citizenshipNumberMasked: z
        .string()
        .describe(
          'Citizenship number, masked to the last four: `****1234`. Never the full number.',
        ),
      licenseNumberMasked: z
        .string()
        .describe('License number, masked to the last four: `****1234`. Never the full number.'),
      licenseExpiry: z.string().describe('License expiry date, `YYYY-MM-DD`.'),
      vehicleType: z.enum(VEHICLE_TYPES),
      vehicleNumber: z.string().describe('Canonical compact vehicle number.'),
      kycStatus: z
        .enum(KYC_STATUSES)
        .describe('`pending` at onboarding; only `approved` riders may go online.'),
      kycRejectionReason: z
        .string()
        .nullable()
        .describe('Why KYC was rejected, when it was; cleared on resubmission.'),
      status: z.enum(RIDER_STATUSES).describe('Availability: `offline` until T6.03.'),
      riderCommissionRate: z
        .string()
        .describe(
          'Percentage of the delivery fee the rider keeps, decimal string. ' +
            'Seeded from `default_rider_commission_pct` at onboarding; ' +
            'admin-edited only (T6.02).',
        ),
      perDeliveryBonus: z.string().describe('Flat per-delivery bonus in NPR, decimal string.'),
      ratingAvg: z.string().describe('Maintained review average, decimal string.'),
      ratingCount: z.number().int(),
      totalDeliveries: z.number().int(),
      documents: z
        .array(RiderDocumentSchema)
        .describe('Attached KYC documents, at most one per docType.'),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description: 'The caller’s rider profile. Identity numbers are masked last-4 only.',
      additionalProperties: false,
    }),
);
export type RiderProfile = z.infer<typeof RiderProfileSchema>;

export const CreateRiderBodySchema = registry.register(
  'CreateRiderBody',
  z
    .object({
      addressText: addressTextSchema,
      latitude: latitudeSchema,
      longitude: longitudeSchema,
      citizenshipNumber: identityNumberSchema('Citizenship'),
      licenseNumber: identityNumberSchema('Driving license'),
      licenseExpiry: licenseExpirySchema,
      vehicleType: vehicleTypeSchema,
      vehicleNumber: vehicleNumberSchema,
    })
    .strict()
    .openapi({
      description:
        'Onboard as a rider. The account must already hold the rider role ' +
        '(chosen at OTP signup, T2.12); onboarding creates the KYC profile ' +
        'in `pending`. Documents attach afterwards, one per docType.',
      additionalProperties: false,
    }),
);
export type CreateRiderBody = z.infer<typeof CreateRiderBodySchema>;

export const UpdateRiderBodySchema = registry.register(
  'UpdateRiderBody',
  z
    .object({
      addressText: addressTextSchema.optional(),
      latitude: latitudeSchema.optional(),
      longitude: longitudeSchema.optional(),
      citizenshipNumber: identityNumberSchema('Citizenship').optional(),
      licenseNumber: identityNumberSchema('Driving license').optional(),
      licenseExpiry: licenseExpirySchema.optional(),
      vehicleType: vehicleTypeSchema.optional(),
      vehicleNumber: vehicleNumberSchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
      // A pin is a pair (the addresses rule): one coordinate alone
      // would move the home along one axis to a place never picked.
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
        'Partial rider-profile update. At least one field is required; ' +
        '`latitude` and `longitude` move together. Changing an identity ' +
        'number re-encrypts and re-hashes it (duplicates still 409). ' +
        'Changing identity/vehicle/license fields — or replacing a ' +
        'document — after KYC approval returns the profile to `pending` ' +
        'and forces the rider offline until re-approved; address/home ' +
        'changes do not. Commission and KYC status are not editable here.',
      additionalProperties: false,
    }),
);
export type UpdateRiderBody = z.infer<typeof UpdateRiderBodySchema>;

export const AttachRiderDocumentBodySchema = registry.register(
  'AttachRiderDocumentBody',
  z
    .object({
      uploadId: z
        .string()
        .uuid()
        .openapi({
          description:
            'A confirmed `rider_document` upload owned by the caller ' +
            '(upload and confirm through `/me/uploads` first). Another ' +
            'user’s upload, an unconfirmed one, or a different purpose ' +
            'is refused with the same 422.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Attach (or replace) the document of the docType in the path. ' +
        'Replace semantics: one document per docType, the new upload ' +
        'supersedes the old and its review status resets to `pending`.',
      additionalProperties: false,
    }),
);
export type AttachRiderDocumentBody = z.infer<typeof AttachRiderDocumentBodySchema>;
