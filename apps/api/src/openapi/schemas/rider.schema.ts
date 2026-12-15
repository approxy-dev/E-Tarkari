import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import {
  ASSIGNMENT_STATUSES,
  EARNING_STATUSES,
  KYC_STATUSES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PAYOUT_STATUSES,
  PRODUCT_UNITS,
  KYC_REJECTION_REASON_CODES,
  RIDER_DOC_TYPES,
  RIDER_PAYOUT_METHODS,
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
    example: 27.7154,
  });

const longitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLng)
  .max(NEPAL_BOUNDS.maxLng)
  .openapi({
    description: `Home longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
    example: 85.3123,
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
    example: 'BA1PA1111',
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
        .nullable()
        .describe(
          'Citizenship number, masked to the last four: `****1234`. Never the full number. Null when the stored ciphertext cannot be decrypted (legacy seed/lost key) — never a 500.',
        ),
      licenseNumberMasked: z
        .string()
        .nullable()
        .describe(
          'License number, masked to the last four: `****1234`. Never the full number. Null when undecryptable, as above.',
        ),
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

/**
 * Admin KYC review schemas (T6.02), recorded in
 * `docs/phase6-notes.md` §2.
 *
 * Decisions where the roadmap was silent:
 *
 *   - **Admins see masked identity numbers only**, exactly like
 *     the rider: `****1234`, never the full number. Reviewing a
 *     document image against the last four plus the name/photo is
 *     the check; a full-number field would be a standing leak in
 *     every console session, log and screenshot. The masked field
 *     is nullable here (unlike the rider's own profile): the
 *     seeded demo riders carry dummy ciphertext bytes, and an
 *     undecryptable row must answer `null`, not 500 the queue.
 *   - **Documents carry a signed URL only on the detail read**,
 *     minted per read, expiring within five minutes, `null` when
 *     the upload row is gone. List and mutation answers are the
 *     summary shape with no document URLs at all — a queue page
 *     must not become a bundle of capabilities.
 *   - **Commission/bonus are decimal strings** (roadmap §3 rule
 *     10): the rate is a NUMERIC(5,2) percentage 0–100, the bonus
 *     a NUMERIC(12,2) NPR amount with a sanity cap the service
 *     enforces.
 */

const adminReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .openapi({
    description:
      'Why the decision is being made. Recorded in the audit log (and, ' +
      'for a KYC rejection, shown to the rider), so it must not contain secrets.',
  });

export const AdminRiderListQuerySchema = registry.register(
  'AdminRiderListQuery',
  z
    .object({
      kycStatus: z
        .enum(KYC_STATUSES)
        .optional()
        .openapi({
          description:
            'Only riders in this KYC status. Omit for every rider; ' +
            '`kycStatus=pending` is the review queue.',
        }),
      status: z
        .enum(RIDER_STATUSES)
        .optional()
        .openapi({ description: 'Only riders in this availability status.' }),
      vehicleType: z
        .enum(VEHICLE_TYPES)
        .optional()
        .openapi({ description: 'Only riders registered with this vehicle type.' }),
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
      description:
        'Admin rider list query. Pages are oldest first (`createdAt`, then ' +
        '`id`) — a KYC queue is worked front to back.',
      additionalProperties: false,
    }),
);
export type AdminRiderListQuery = z.infer<typeof AdminRiderListQuerySchema>;

/** The rider's account as an admin reviewing KYC sees it. */
export const AdminRiderUserSchema = registry.register(
  'AdminRiderUser',
  z
    .object({
      id: z.string().uuid(),
      fullName: z.string(),
      phone: z.string().describe('E.164. Shown to admins so they can reach the rider.'),
      status: z.enum(['pending_verification', 'active', 'suspended', 'deleted']),
    })
    .openapi({ description: 'The rider account’s facts.', additionalProperties: false }),
);
export type AdminRiderUser = z.infer<typeof AdminRiderUserSchema>;

const maskedNullableSchema = (label: string) =>
  z
    .string()
    .nullable()
    .describe(
      `${label} number, masked to the last four: \`****1234\`. Never the ` +
        'full number, for admins either. Null only when the stored ' +
        'ciphertext cannot be decrypted (seeded demo rows).',
    );

export const AdminRiderSummarySchema = registry.register(
  'AdminRiderSummary',
  z
    .object({
      id: z.string().uuid().describe('The rider profile id (distinct from the user id).'),
      user: AdminRiderUserSchema,
      addressText: z.string(),
      latitude: z.number().describe('Home latitude.'),
      longitude: z.number().describe('Home longitude.'),
      citizenshipNumberMasked: maskedNullableSchema('Citizenship'),
      licenseNumberMasked: maskedNullableSchema('License'),
      licenseExpiry: z.string().describe('License expiry date, `YYYY-MM-DD`.'),
      vehicleType: z.enum(VEHICLE_TYPES),
      vehicleNumber: z.string().describe('Canonical compact vehicle number.'),
      kycStatus: z.enum(KYC_STATUSES),
      kycRejectionReason: z
        .string()
        .nullable()
        .describe('Why KYC was rejected, when it was; the rider sees this too.'),
      kycReviewedBy: z.string().uuid().nullable().describe('The deciding admin, when decided.'),
      kycReviewedAt: z.string().nullable().describe('ISO 8601 decision time, when decided.'),
      status: z.enum(RIDER_STATUSES).describe('Availability.'),
      riderCommissionRate: z
        .string()
        .describe('Percentage of the delivery fee the rider keeps, decimal string.'),
      perDeliveryBonus: z.string().describe('Flat per-delivery bonus in NPR, decimal string.'),
      ratingAvg: z.string().describe('Maintained review average, decimal string.'),
      ratingCount: z.number().int(),
      totalDeliveries: z.number().int(),
      documentCount: z.number().int().describe('Attached KYC documents, 0–5.'),
      missingRequiredDocuments: z
        .array(z.enum(RIDER_DOC_TYPES))
        .describe(
          'Required documents not yet attached (`nid_front` and `license` ' +
            'are required for approval). Empty does not guarantee approval: ' +
            'a rejected required document also blocks it.',
        ),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description:
        'One rider as an admin sees them, without document URLs. List ' +
        'items and every KYC/commission mutation answer this shape.',
      additionalProperties: false,
    }),
);
export type AdminRiderSummary = z.infer<typeof AdminRiderSummarySchema>;

export const AdminRiderDocumentSchema = registry.register(
  'AdminRiderDocument',
  z
    .object({
      docType: z.enum(RIDER_DOC_TYPES),
      status: z.enum(KYC_STATUSES).describe('Per-document review status.'),
      uploadId: z.string().uuid().nullable(),
      reviewedBy: z.string().uuid().nullable(),
      reviewedAt: z.string().nullable().describe('ISO 8601 timestamp, when reviewed.'),
      signedUrl: z
        .string()
        .nullable()
        .describe(
          'Short-lived signed download URL for the document bytes, minted ' +
            'for this read and expiring within five minutes. A bearer ' +
            'capability: never log, store or share it. Null when the ' +
            'upload row is gone. There is no public URL.',
        ),
      signedUrlExpiresAt: z
        .string()
        .nullable()
        .describe('ISO 8601 expiry of `signedUrl`, at most five minutes out.'),
      createdAt: z.string().describe('ISO 8601 timestamp of the current attachment.'),
    })
    .openapi({
      description: 'One KYC document with its signed, expiring download URL.',
      additionalProperties: false,
    }),
);
export type AdminRiderDocument = z.infer<typeof AdminRiderDocumentSchema>;

export const AdminRiderDetailSchema = registry.register(
  'AdminRiderDetail',
  AdminRiderSummarySchema.extend({
    documents: z
      .array(AdminRiderDocumentSchema)
      .describe('Attached documents, each with a fresh signed URL.'),
  }).openapi({
    description: 'The admin rider detail: the summary plus documents with signed URLs.',
    additionalProperties: false,
  }),
);
export type AdminRiderDetail = z.infer<typeof AdminRiderDetailSchema>;

export const AdminRiderListResponseSchema = registry.register(
  'AdminRiderListResponse',
  z
    .object({
      items: z.array(AdminRiderSummarySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of riders, oldest first.',
      additionalProperties: false,
    }),
);
export type AdminRiderListResponse = z.infer<typeof AdminRiderListResponseSchema>;

export const ApproveRiderKycBodySchema = registry.register(
  'ApproveRiderKycBody',
  z
    .object({ reason: adminReasonSchema.optional() })
    .strict()
    .openapi({
      description:
        'Approve KYC from `pending`, `rejected` or `expired`. Requires the ' +
        '`nid_front` and `license` documents attached and not rejected, ' +
        'and a license expiry still in the future; otherwise 422 ' +
        '`KYC_DOCUMENTS_INCOMPLETE` naming what is missing. Approving an ' +
        'already-approved rider is 409 `KYC_STATUS_CONFLICT`. Approval ' +
        'never puts the rider online. The body may be empty; `reason` is ' +
        'optional and recorded in the audit log when sent.',
      additionalProperties: false,
    }),
);
export type ApproveRiderKycBody = z.infer<typeof ApproveRiderKycBodySchema>;

export const RejectRiderKycBodySchema = registry.register(
  'RejectRiderKycBody',
  z
    .object({
      reason: adminReasonSchema,
      reasonCode: z.enum(KYC_REJECTION_REASON_CODES).optional(),
    })
    .strict()
    .openapi({
      description:
        'Reject KYC from `pending`, `approved` (revocation) or `expired`, ' +
        'forcing the rider `offline` in the same statement. Rejecting an ' +
        'already-rejected rider is 409 `KYC_STATUS_CONFLICT`. `reason` is ' +
        'required, stored on the profile and shown to the rider.',
      additionalProperties: false,
    }),
);
export type RejectRiderKycBody = z.infer<typeof RejectRiderKycBodySchema>;

export const ReviewRiderDocumentBodySchema = registry.register(
  'ReviewRiderDocumentBody',
  z
    .object({
      status: z.enum(['pending', 'approved', 'rejected']).openapi({
        description:
          'The document’s new review status. `expired` is not an admin ' +
          'decision (licence expiry is a job, T6.03). Setting the status ' +
          'it already has is 409 `KYC_STATUS_CONFLICT`.',
      }),
      reason: adminReasonSchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (body.status === 'rejected' && body.reason === undefined) {
        ctx.addIssue({ code: 'custom', path: ['reason'], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Review one attached document. `reason` is required when rejecting ' +
        'and recorded in the audit log. Moving a document out of ' +
        '`approved` on an approved profile returns the profile to ' +
        '`pending` and forces the rider offline; approving a document ' +
        'never auto-approves the profile.',
      additionalProperties: false,
    }),
);
export type ReviewRiderDocumentBody = z.infer<typeof ReviewRiderDocumentBodySchema>;

export const RiderDocumentReviewResponseSchema = registry.register(
  'RiderDocumentReviewResponse',
  z
    .object({
      docType: z.enum(RIDER_DOC_TYPES),
      status: z.enum(KYC_STATUSES),
      reviewedBy: z.string().uuid().nullable(),
      reviewedAt: z.string().nullable(),
      riderKycStatus: z
        .enum(KYC_STATUSES)
        .describe('The profile KYC status after the review (may have reset to `pending`).'),
      riderStatus: z.enum(RIDER_STATUSES).describe('The rider availability after the review.'),
    })
    .openapi({
      description: 'The reviewed document and the profile state it left behind.',
      additionalProperties: false,
    }),
);
export type RiderDocumentReviewResponse = z.infer<typeof RiderDocumentReviewResponseSchema>;

/** A NUMERIC(5,2) percentage as a string, 0–100 (the store commission shape). */
const riderCommissionRateSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(value) || Number(value) > 100) {
      ctx.addIssue({ code: 'custom', params: { rule: 'commission_range' } });
    }
  })
  .openapi({
    description:
      'Percentage of the net delivery fee the rider keeps, decimal ' +
      'string 0–100. Seeded from `default_rider_commission_pct` at ' +
      'onboarding; this edit is per-rider.',
    example: '80.00',
  });

/** A NUMERIC(12,2) bonus as a string, 0–10000 NPR (sanity cap, §2 notes). */
const perDeliveryBonusSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) {
      ctx.addIssue({ code: 'custom', params: { rule: 'money_format' } });
    } else if (Number(value) > 10000) {
      ctx.addIssue({ code: 'custom', params: { rule: 'bonus_range' } });
    }
  })
  .openapi({
    description: 'Flat per-delivery bonus in NPR, decimal string, 0–10000.',
    example: '5.00',
  });

export const UpdateRiderCommissionBodySchema = registry.register(
  'UpdateRiderCommissionBody',
  z
    .object({
      riderCommissionRate: riderCommissionRateSchema.optional(),
      perDeliveryBonus: perDeliveryBonusSchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (body.riderCommissionRate === undefined && body.perDeliveryBonus === undefined) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Edit a rider’s commission config; at least one field is required. ' +
        'Allowed in any KYC status, so terms can be agreed before ' +
        'approval. A changed value is audited by the DB trigger ' +
        '(`riders.update`); sending the current values is a no-op success.',
      additionalProperties: false,
    }),
);
export type UpdateRiderCommissionBody = z.infer<typeof UpdateRiderCommissionBodySchema>;

/**
 * Availability + location schemas (T6.03), recorded in
 * `docs/phase6-notes.md` §3.
 *
 * Coordinates keep the module's `latitude`/`longitude` wire names
 * (the addresses/stores/onboarding format — one format per fact),
 * Nepal-bounds validated and stored longitude-first. A rider's
 * own current pin is returned to the rider; it is never logged
 * (logger redaction) or audited.
 */

const currentLatitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLat)
  .max(NEPAL_BOUNDS.maxLat)
  .openapi({
    description: `Current latitude, within Nepal (${NEPAL_BOUNDS.minLat} to ${NEPAL_BOUNDS.maxLat}).`,
    example: 27.7154,
  });

const currentLongitudeSchema = z
  .number()
  .min(NEPAL_BOUNDS.minLng)
  .max(NEPAL_BOUNDS.maxLng)
  .openapi({
    description: `Current longitude, within Nepal (${NEPAL_BOUNDS.minLng} to ${NEPAL_BOUNDS.maxLng}).`,
    example: 85.3123,
  });

export const RiderOnlineBodySchema = registry.register(
  'RiderOnlineBody',
  z
    .object({
      latitude: currentLatitudeSchema.optional(),
      longitude: currentLongitudeSchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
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
        'Go online. The body may be empty when a location ping landed ' +
        'within the last 5 minutes; otherwise send the current ' +
        '`latitude`/`longitude` pair with the call (recorded like a ' +
        'location ping) or ping first. Without a fresh location the ' +
        'answer is 422 `LOCATION_REQUIRED`; without approved KYC it ' +
        'is 403 `KYC_REQUIRED`; mid-delivery (`busy`) it is 409 ' +
        '`RIDER_BUSY`. Already online is an idempotent success.',
      additionalProperties: false,
    }),
);
export type RiderOnlineBody = z.infer<typeof RiderOnlineBodySchema>;

export const RiderLocationBodySchema = registry.register(
  'RiderLocationBody',
  z
    .object({
      latitude: currentLatitudeSchema,
      longitude: currentLongitudeSchema,
    })
    .strict()
    .openapi({
      description:
        'One location ping. Updates the rider’s current location on ' +
        'every call and appends to the retained history at most ' +
        'once per 30 seconds (judged in the database). Requires ' +
        'approved KYC; allowed while `offline` (pre-online ' +
        'positioning), `online` and `busy`.',
      additionalProperties: false,
    }),
);
export type RiderLocationBody = z.infer<typeof RiderLocationBodySchema>;

export const RiderAvailabilitySchema = registry.register(
  'RiderAvailability',
  z
    .object({
      status: z.enum(RIDER_STATUSES).describe('Availability after the call.'),
      kycStatus: z.enum(KYC_STATUSES),
      latitude: z
        .number()
        .nullable()
        .describe('The rider’s current latitude, or null before the first ping.'),
      longitude: z.number().nullable().describe('The rider’s current longitude, or null.'),
      locationUpdatedAt: z
        .string()
        .nullable()
        .describe('ISO 8601 time of the last location ping, or null.'),
    })
    .openapi({
      description: 'The rider’s availability and current pin after an online/offline call.',
      additionalProperties: false,
    }),
);
export type RiderAvailability = z.infer<typeof RiderAvailabilitySchema>;

export const RiderLocationResponseSchema = registry.register(
  'RiderLocationResponse',
  z
    .object({
      status: z.enum(RIDER_STATUSES).describe('Availability (unchanged by a ping).'),
      latitude: z.number().describe('The recorded current latitude.'),
      longitude: z.number().describe('The recorded current longitude.'),
      locationUpdatedAt: z.string().describe('ISO 8601 time this ping was recorded.'),
      historyAppended: z
        .boolean()
        .describe(
          'Whether this ping also appended a retained-history row ' +
            '(at most one per 30 seconds); the current location ' +
            'updates either way.',
        ),
      nextHistoryAt: z
        .string()
        .describe(
          'ISO 8601 earliest time a ping will append history again. ' +
            'Pings before it still update the current location.',
        ),
    })
    .openapi({
      description: 'A recorded location ping and the history-throttle state.',
      additionalProperties: false,
    }),
);
export type RiderLocationResponse = z.infer<typeof RiderLocationResponseSchema>;

/**
 * Dispatch schemas (T6.04), recorded in `docs/phase6-notes.md` §4.
 *
 * Privacy is the shape: an open offer names the store (public —
 * discovery shows it), the pickup distance, the store-to-customer
 * delivery distance and the fee estimate, and nothing of the
 * customer — no name, phone, address text or drop pin before the
 * rider has accepted (T6.06 owns the post-accept details, phone
 * masked until pickup). Money is decimal strings, distances are
 * whole metres, timestamps ISO 8601.
 */

export const RiderAssignmentOfferSchema = registry.register(
  'RiderAssignmentOffer',
  z
    .object({
      id: z.string().uuid().describe('The assignment (offer) id to accept or reject.'),
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      status: z.enum(ASSIGNMENT_STATUSES).describe('Always `offered` in this list.'),
      offeredAt: z.string().describe('ISO 8601 time the offer was made.'),
      expiresAt: z
        .string()
        .describe('ISO 8601 time the offer lapses (30 seconds after it was made).'),
      store: z
        .object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          addressText: z.string().describe('The store address, for the pickup.'),
          latitude: z.number(),
          longitude: z.number(),
        })
        .openapi({ additionalProperties: false }),
      pickupDistanceM: z
        .number()
        .int()
        .describe('Metres from the rider’s current pin to the store, rounded.'),
      deliveryDistanceM: z
        .number()
        .int()
        .nullable()
        .describe(
          'Metres from the store to the customer (the order’s delivery ' +
            'snapshot), or null when it was not recorded. No customer ' +
            'address or pin is disclosed before acceptance.',
        ),
      riderFeeEstimate: z
        .string()
        .describe(
          'What the rider earns for this delivery, NPR decimal string: ' +
            'the gross delivery fee at the rider’s commission rate plus ' +
            'the per-delivery bonus — the same formula the DB snapshots ' +
            'as `rider_fee` at delivery.',
        ),
      orderTotal: z
        .string()
        .describe('The order total, NPR decimal string (the COD amount to collect).'),
      paymentMethod: z.enum(PAYMENT_METHODS),
      itemCount: z.number().int().describe('How many order lines to collect.'),
      readyAt: z.string().nullable().describe('ISO 8601 time the store marked the order ready.'),
    })
    .openapi({
      description:
        'One open dispatch offer. Carries no customer name, phone, ' +
        'address or drop location — those follow acceptance.',
      additionalProperties: false,
    }),
);
export type RiderAssignmentOffer = z.infer<typeof RiderAssignmentOfferSchema>;

export const RiderAssignmentOffersSchema = registry.register(
  'RiderAssignmentOffers',
  z
    .object({
      items: z
        .array(RiderAssignmentOfferSchema)
        .describe('Open, unexpired offers, soonest to expire first (at most 50).'),
    })
    .openapi({
      description: 'The rider’s open dispatch offers.',
      additionalProperties: false,
    }),
);
export type RiderAssignmentOffers = z.infer<typeof RiderAssignmentOffersSchema>;

export const RiderAssignmentSchema = registry.register(
  'RiderAssignment',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      riderId: z.string().uuid(),
      status: z.enum(ASSIGNMENT_STATUSES),
      offeredAt: z.string(),
      expiresAt: z.string(),
      respondedAt: z
        .string()
        .nullable()
        .describe('ISO 8601 time the offer was accepted or rejected, or null.'),
      orderStatus: z
        .enum(ORDER_STATUSES)
        .describe('The order’s status after the call (`rider_assigned` on accept).'),
    })
    .openapi({
      description:
        'One assignment after an accept, reject or admin manual assign. ' +
        'Pickup and drop details are the current-order read (T6.06).',
      additionalProperties: false,
    }),
);
export type RiderAssignment = z.infer<typeof RiderAssignmentSchema>;

export const AdminAssignOrderBodySchema = registry.register(
  'AdminAssignOrderBody',
  z
    .object({
      riderId: z
        .string()
        .uuid()
        .describe(
          'The rider to assign. Must be KYC-approved and online — the ' +
            'database guard admits no override, so an offline rider ' +
            'must go online first.',
        ),
    })
    .strict()
    .openapi({
      description: 'Admin manual dispatch fallback for a ready order.',
      additionalProperties: false,
    }),
);
export type AdminAssignOrderBody = z.infer<typeof AdminAssignOrderBodySchema>;

/**
 * Rider pull listing (T6.05), recorded in
 * `docs/phase6-notes.md` §5. The item mirrors the dispatch
 * offer's privacy shape (store, distances, fee estimate, total,
 * item count, ready age — never the customer) minus the offer
 * identity: there is no assignment until the rider claims.
 * `radiusM` bounds match the `dispatch_radius_m` setting bounds
 * (`DISPATCH_RADIUS_MIN_M`/`MAX_M` in dispatch.rules.ts); omitted,
 * the setting itself is the radius and the answer echoes the
 * effective value.
 */
export const AvailableOrdersQuerySchema = registry.register(
  'AvailableOrdersQuery',
  z
    .object({
      radiusM: z.coerce
        .number()
        .int()
        .min(100)
        .max(50_000)
        .optional()
        .openapi({
          description:
            'Pickup radius in metres from the rider’s current pin, ' +
            '100 to 50000. Omit for the platform dispatch radius.',
          example: 5000,
        }),
    })
    .strict()
    .openapi({ description: 'Available-orders query.', additionalProperties: false }),
);
export type AvailableOrdersQuery = z.infer<typeof AvailableOrdersQuerySchema>;

export const RiderAvailableOrderSchema = registry.register(
  'RiderAvailableOrder',
  z
    .object({
      orderId: z.string().uuid().describe('The ready order to claim.'),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      store: z
        .object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          addressText: z.string().describe('The store address, for the pickup.'),
          latitude: z.number(),
          longitude: z.number(),
        })
        .openapi({ additionalProperties: false }),
      pickupDistanceM: z
        .number()
        .int()
        .describe('Metres from the rider’s current pin to the store, rounded.'),
      deliveryDistanceM: z
        .number()
        .int()
        .nullable()
        .describe(
          'Metres from the store to the customer (the order’s delivery ' +
            'snapshot), or null when it was not recorded. No customer ' +
            'address or pin is disclosed before claiming.',
        ),
      riderFeeEstimate: z
        .string()
        .describe(
          'What the rider earns for this delivery, NPR decimal string: ' +
            'the gross delivery fee at the rider’s commission rate plus ' +
            'the per-delivery bonus — the same formula the DB snapshots ' +
            'as `rider_fee` at delivery.',
        ),
      orderTotal: z
        .string()
        .describe('The order total, NPR decimal string (the COD amount to collect).'),
      paymentMethod: z.enum(PAYMENT_METHODS),
      itemCount: z.number().int().describe('How many order lines to collect.'),
      readyAt: z.string().nullable().describe('ISO 8601 time the store marked the order ready.'),
      readyAgeSeconds: z
        .number()
        .int()
        .nullable()
        .describe('Seconds since the order became ready, judged by the server clock.'),
    })
    .openapi({
      description:
        'One ready, unassigned order near the rider. Carries no ' +
        'customer name, phone, address or drop location — those ' +
        'follow claiming.',
      additionalProperties: false,
    }),
);
export type RiderAvailableOrder = z.infer<typeof RiderAvailableOrderSchema>;

export const RiderAvailableOrdersSchema = registry.register(
  'RiderAvailableOrders',
  z
    .object({
      items: z
        .array(RiderAvailableOrderSchema)
        .describe('Ready, unassigned orders, nearest first (at most 50).'),
      radiusM: z.number().int().describe('The effective pickup radius judged, in metres.'),
    })
    .openapi({
      description: 'Orders the rider may claim right now.',
      additionalProperties: false,
    }),
);
export type RiderAvailableOrders = z.infer<typeof RiderAvailableOrdersSchema>;

/**
 * Delivery execution schemas (T6.06), recorded in
 * `docs/phase6-notes.md` §6.
 *
 * Privacy is the shape, again: the current order names the
 * customer by first name only, and `customerPhone` is masked
 * (`+977********678`, `customerPhoneMasked: true`) until the
 * rider has picked the order up — the full number is for the
 * doorstep call, not for browsing assigned work. The delivery
 * code is absent from every shape: only its HMAC is stored
 * (phase4-notes §7.2) and no read can return it. Money is
 * decimal strings; `codAmountToCollect` is the order total for
 * COD and `"0.00"` for prepaid, so the client never derives
 * what to collect from the payment method itself.
 */

const reasonSchema = (label: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(500)
    .openapi({ description: `${label}, 1–500 characters. Stored on the order/audit record.` });

export const VerifyDeliveryCodeBodySchema = registry.register(
  'VerifyDeliveryCodeBody',
  z
    .object({
      code: z
        .string()
        .regex(/^\d{4}$/)
        .openapi({
          description:
            'The 4-digit handover code the customer reads out at the door. ' +
            'Compared against the stored HMAC; never stored, returned or logged.',
          example: '1234',
        }),
    })
    .strict()
    .openapi({
      description:
        'Verify the delivery code. Only after pickup. A wrong code is 422 ' +
        '`DELIVERY_CODE_INVALID` and spends one of the order’s attempts; ' +
        'exhausting them locks verification (429 `DELIVERY_CODE_LOCKED`). ' +
        'Re-verifying an already-verified order is an idempotent success.',
      additionalProperties: false,
    }),
);
export type VerifyDeliveryCodeBody = z.infer<typeof VerifyDeliveryCodeBodySchema>;

export const DropOrderBodySchema = registry.register(
  'DropOrderBody',
  z
    .object({ reason: reasonSchema('Why the rider is dropping the order').optional() })
    .strict()
    .openapi({
      description:
        'Drop an assigned order before pickup; the body may be empty. The ' +
        'order returns to `ready_for_pickup` and is re-dispatched to other ' +
        'riders — the dropper is never re-offered it and cannot claim it ' +
        'from the pull listing. After pickup there is no drop: report a ' +
        'failed delivery instead.',
      additionalProperties: false,
    }),
);
export type DropOrderBody = z.infer<typeof DropOrderBodySchema>;

export const ReportDeliveryFailureBodySchema = registry.register(
  'ReportDeliveryFailureBody',
  z
    .object({ reason: reasonSchema('Why the delivery failed') })
    .strict()
    .openapi({
      description:
        'Report a failed delivery after pickup (customer unreachable, ' +
        'refused, wrong address…). The order stays `picked_up` with the ' +
        'report stamped until an admin or the store confirms, which ' +
        'cancels it. Reporting again updates the reason.',
      additionalProperties: false,
    }),
);
export type ReportDeliveryFailureBody = z.infer<typeof ReportDeliveryFailureBodySchema>;

export const ConfirmDeliveryFailureBodySchema = registry.register(
  'ConfirmDeliveryFailureBody',
  z
    .object({
      reason: reasonSchema('The cancellation reason shown to the customer').optional(),
    })
    .strict()
    .openapi({
      description:
        'Confirm a rider-reported failed delivery, cancelling the order. ' +
        'The body may be empty: the rider’s report reason becomes the ' +
        'cancellation reason unless one is sent here. Prepaid money is ' +
        'queued as a refund by the database; the rider is freed.',
      additionalProperties: false,
    }),
);
export type ConfirmDeliveryFailureBody = z.infer<typeof ConfirmDeliveryFailureBodySchema>;

export const RiderCurrentOrderSchema = registry.register(
  'RiderCurrentOrder',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      status: z
        .enum(['rider_assigned', 'picked_up'])
        .describe('The active delivery state; a delivered/dropped order leaves this read.'),
      store: z
        .object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          addressText: z.string().describe('The pickup address.'),
          latitude: z.number(),
          longitude: z.number(),
          phone: z.string().describe('The store phone, for pickup coordination.'),
        })
        .openapi({ additionalProperties: false }),
      dropOff: z
        .object({
          customerFirstName: z
            .string()
            .describe('The recipient’s first name only; the full name stays private.'),
          customerPhone: z
            .string()
            .describe(
              'Masked (`+977********678`) until pickup, the full number after — ' +
                'see `customerPhoneMasked`.',
            ),
          customerPhoneMasked: z
            .boolean()
            .describe('True while `customerPhone` is masked (before pickup).'),
          addressText: z.string(),
          latitude: z.number(),
          longitude: z.number(),
          instructions: z.string().nullable(),
          distanceM: z
            .number()
            .int()
            .nullable()
            .describe('Store-to-customer metres from the order snapshot, or null.'),
        })
        .openapi({ additionalProperties: false }),
      items: z.array(
        z
          .object({
            productNameEn: z.string(),
            productNameNe: z.string(),
            variantNameEn: z.string(),
            variantNameNe: z.string(),
            unit: z.enum(PRODUCT_UNITS),
            quantity: z.string().describe('Ordered quantity, decimal string.'),
            quantityFulfilled: z
              .string()
              .nullable()
              .describe('Weighed/packed quantity, decimal string, or null.'),
          })
          .openapi({ additionalProperties: false }),
      ),
      itemCount: z.number().int(),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      orderTotal: z.string().describe('The order total, NPR decimal string.'),
      codAmountToCollect: z
        .string()
        .describe(
          'Cash to collect at the door, NPR decimal string: the total for ' +
            'COD, `"0.00"` for prepaid.',
        ),
      riderFeeEstimate: z
        .string()
        .describe(
          'What the rider earns for this delivery, NPR decimal string — ' +
            'the same formula the DB snapshots as `rider_fee` at delivery.',
        ),
      readyAt: z.string().nullable(),
      pickedUpAt: z.string().nullable(),
      deliveryVerifiedAt: z
        .string()
        .nullable()
        .describe('When the handover code was verified, or null. Never the code itself.'),
      deliveryFailure: z
        .object({
          reportedAt: z.string(),
          reason: z.string(),
        })
        .nullable()
        .describe(
          'The rider’s pending failed-delivery report, awaiting admin/store ' + 'confirm, or null.',
        )
        .openapi({ additionalProperties: false }),
    })
    .openapi({
      description:
        'The rider’s active delivery: pickup store, drop-off, items, ' +
        'payment and COD amount. No delivery code, no full customer name, ' +
        'and the customer phone is masked until pickup.',
      additionalProperties: false,
    }),
);
export type RiderCurrentOrder = z.infer<typeof RiderCurrentOrderSchema>;

export const RiderDeliveryCompletionSchema = registry.register(
  'RiderDeliveryCompletion',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.enum(['delivered']),
      deliveredAt: z.string(),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      orderTotal: z.string(),
      codCollectedAmount: z
        .string()
        .describe(
          'COD cash recorded as collected by the rider, NPR decimal string; ' +
            '`"0.00"` for prepaid.',
        ),
      riderFee: z
        .string()
        .describe('The earning the database recorded for this delivery, NPR decimal string.'),
      riderStatus: z
        .enum(RIDER_STATUSES)
        .describe(
          'Availability after delivery: `online` again unless the rider was ' +
            'forced offline mid-delivery (KYC/licence), which delivery does not undo.',
        ),
    })
    .openapi({
      description:
        'A completed delivery. The database wrote the earning and, for ' +
        'COD, the paid payment collected by the rider; repeating the call ' +
        'answers the same completion.',
      additionalProperties: false,
    }),
);
export type RiderDeliveryCompletion = z.infer<typeof RiderDeliveryCompletionSchema>;

export const RiderOrderDropResultSchema = registry.register(
  'RiderOrderDropResult',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.enum(['ready_for_pickup']),
      riderStatus: z
        .enum(RIDER_STATUSES)
        .describe('Availability after the drop (`online` unless forced offline mid-delivery).'),
      reofferedCount: z
        .number()
        .int()
        .describe('How many other riders the re-dispatch offered the order to.'),
    })
    .openapi({
      description: 'A dropped order, back to waiting for a rider and re-dispatched.',
      additionalProperties: false,
    }),
);
export type RiderOrderDropResult = z.infer<typeof RiderOrderDropResultSchema>;

export const FailedDeliveryConfirmationSchema = registry.register(
  'FailedDeliveryConfirmation',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.enum(['cancelled']),
      cancellationReason: z.string(),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      orderTotal: z.string(),
      refundQueuedAmount: z
        .string()
        .nullable()
        .describe(
          'Prepaid money the database queued as a pending refund, NPR ' +
            'decimal string, or null when nothing was prepaid (COD).',
        ),
      riderStatus: z
        .enum(RIDER_STATUSES)
        .nullable()
        .describe('The rider’s availability after being freed, or null with no rider row.'),
    })
    .openapi({
      description:
        'A confirmed failed delivery: the order is cancelled, prepaid ' +
        'money queued for refund, and the rider freed. Repeating the ' +
        'confirm answers the same cancellation.',
      additionalProperties: false,
    }),
);
export type FailedDeliveryConfirmation = z.infer<typeof FailedDeliveryConfirmationSchema>;

/**
 * Rider money schemas (T6.08), recorded in
 * `docs/phase6-notes.md` §8.
 *
 * Decisions where the roadmap was silent:
 *
 *   - **All money is a decimal string** (roadmap §3 rule 10),
 *     signed where the fact is signed: `netPayable` /
 *     `availableBalance` go negative while the rider holds more
 *     COD cash than unpaid earnings, and a COD remittance row's
 *     `amount` is negative (the schema's own convention).
 *   - **`accountRef` crosses once, inbound only**, like the KYC
 *     numbers: required for `bank`/`esewa`/`khalti`, refused for
 *     `cash` (collected in person — there is no account), stored
 *     AES-256-GCM encrypted, and every answer carries only
 *     `accountRefMasked` (`****1234`, null for cash and for rows
 *     whose ciphertext cannot be decrypted). No role gets the
 *     full reference back.
 *   - **The idempotency key rides in the body**
 *     (`idempotencyKey`, the header shape: 8–100 of
 *     `[A-Za-z0-9._~-]`), scoped to the rider: a replay answers
 *     200 with the payout the key created, the same key with a
 *     different method/account is 409 `IDEMPOTENCY_CONFLICT`.
 *   - **A payout bundles every unpaid earning** — the amount is
 *     never the client's — and is refused 422
 *     `PAYOUT_EXCEEDS_BALANCE` while COD cash held (or an open
 *     payout) leaves the bundle above the available balance:
 *     remit first, then request. There is no minimum payout.
 */

const moneyStringSchema = (description: string) =>
  z.string().openapi({ description, example: '45.00' });

const cursorQuerySchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitQuerySchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

export const RiderCodDaySchema = registry.register(
  'RiderCodDay',
  z
    .object({
      date: z.string().describe('The Asia/Kathmandu calendar day, `YYYY-MM-DD`.'),
      orders: z.number().int().describe('COD orders collected that day.'),
      codCollected: moneyStringSchema('COD cash collected that day, decimal string NPR.'),
    })
    .openapi({
      description: 'One day of COD cash collected (`v_rider_cod_daily`).',
      additionalProperties: false,
    }),
);
export type RiderCodDay = z.infer<typeof RiderCodDaySchema>;

export const RiderBalanceSchema = registry.register(
  'RiderBalance',
  z
    .object({
      riderId: z.string().uuid().describe('The rider profile id.'),
      earningsUnpaid: moneyStringSchema(
        'Earnings not yet paid out (pending/approved), including any ' +
          'already bundled into an open payout. Decimal string NPR.',
      ),
      openPayoutAmount: moneyStringSchema(
        'Total of payout requests still open (`requested`/`processing`).',
      ),
      codCollected: moneyStringSchema('COD cash collected from customers, all time.'),
      codRemitted: moneyStringSchema('COD cash handed back to the platform, all time.'),
      codOutstanding: moneyStringSchema(
        'COD cash the rider still holds: collected minus remitted.',
      ),
      netPayable: moneyStringSchema(
        'Unpaid earnings minus COD cash held (`v_rider_balance`). ' +
          'Negative while the rider holds more cash than earnings.',
      ),
      availableBalance: moneyStringSchema(
        'What a new payout request may bundle against: net payable ' +
          'minus open payouts. A request bundles every unpaid ' +
          'earning, so it succeeds only when that bundle fits here.',
      ),
      paidOutTotal: moneyStringSchema('Payouts already paid to the rider, all time.'),
      codToday: RiderCodDaySchema.describe('Today’s COD collection (Asia/Kathmandu), zero-filled.'),
      codRecentDays: z
        .array(RiderCodDaySchema)
        .describe(
          'COD collection per day for the last seven Kathmandu days ' +
            'that have any, newest first.',
        ),
    })
    .openapi({
      description:
        'The rider’s money position: earnings, COD cash held, what ' +
        'is payable and what has been paid.',
      additionalProperties: false,
    }),
);
export type RiderBalance = z.infer<typeof RiderBalanceSchema>;

export const RiderEarningSchema = registry.register(
  'RiderEarning',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid().describe('The delivered order.'),
      orderNumber: z.string().describe('The order’s human number.'),
      baseFee: moneyStringSchema(
        'The delivery-fee share snapshotted at delivery ' +
          '(commission rate on the gross fee, plus the per-delivery bonus).',
      ),
      distanceBonus: moneyStringSchema('Distance bonus; 0.00 in the pilot.'),
      tipAmount: moneyStringSchema(
        'Customer tip; always 0.00 in the pilot (no tip source, gap G11).',
      ),
      adjustment: moneyStringSchema('Manual adjustment; may be negative (a deduction).'),
      totalAmount: moneyStringSchema('baseFee + distanceBonus + tipAmount + adjustment.'),
      status: z.enum(EARNING_STATUSES),
      payoutId: z
        .string()
        .uuid()
        .nullable()
        .describe('The payout this earning is bundled into, when it is.'),
      breakdown: z
        .object({
          deliveryFee: moneyStringSchema('Gross delivery fee snapshotted at delivery.'),
          commissionPct: z.string().describe('Commission % snapshotted at delivery.'),
          commissionAmount: moneyStringSchema('deliveryFee x commissionPct.'),
          bonusAmount: moneyStringSchema('Per-delivery bonus snapshotted at delivery.'),
          totalAmount: moneyStringSchema('commissionAmount + bonusAmount.'),
          ruleId: z.string().uuid().nullable(),
        })
        .nullable()
        .describe('Frozen commission breakdown (0028); null for pre-redesign earnings.'),
      deliveredAt: z.string().nullable().describe('ISO 8601 delivery time of the order.'),
      createdAt: z.string().describe('ISO 8601 timestamp the earning was written.'),
    })
    .openapi({
      description: 'One delivered order’s earning, with its breakdown.',
      additionalProperties: false,
    }),
);
export type RiderEarning = z.infer<typeof RiderEarningSchema>;

export const RiderEarningsListQuerySchema = registry.register(
  'RiderEarningsListQuery',
  z
    .object({
      status: z
        .enum(EARNING_STATUSES)
        .optional()
        .openapi({ description: 'Only earnings in this status.' }),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .openapi({
      description: 'Earnings list query. Pages are newest first (`createdAt`, then `id`).',
      additionalProperties: false,
    }),
);
export type RiderEarningsListQuery = z.infer<typeof RiderEarningsListQuerySchema>;

export const RiderEarningsListResponseSchema = registry.register(
  'RiderEarningsListResponse',
  z
    .object({
      items: z.array(RiderEarningSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of earnings, newest first.',
      additionalProperties: false,
    }),
);
export type RiderEarningsListResponse = z.infer<typeof RiderEarningsListResponseSchema>;

const payoutMethodSchema = z.enum(RIDER_PAYOUT_METHODS).openapi({
  description:
    'How the payout is paid. `bank`/`esewa`/`khalti` require ' +
    '`accountRef`; `cash` is collected in person and refuses one.',
  example: 'esewa',
});

const accountRefSchema = z
  .string()
  .trim()
  .min(6)
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 .\-/]*$/, 'account reference shape')
  .openapi({
    description:
      'The bank account / eSewa / Khalti identifier to pay, as typed. ' +
      'Stored encrypted and never returned — answers carry only the ' +
      'masked last four.',
  });

export const CreateRiderPayoutBodySchema = registry.register(
  'CreateRiderPayoutBody',
  z
    .object({
      method: payoutMethodSchema,
      accountRef: accountRefSchema.optional(),
      idempotencyKey: z
        .string()
        .regex(/^[A-Za-z0-9._~-]{8,100}$/, 'idempotency key shape')
        .openapi({
          description:
            'Client-minted key scoped to the rider (a UUID fits). A ' +
            'replay with the same method/account answers 200 with the ' +
            'original payout; the same key with a different payload ' +
            'is 409 `IDEMPOTENCY_CONFLICT`.',
        }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (body.method === 'cash' && body.accountRef !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['accountRef'],
          params: { rule: 'account_ref_not_allowed_for_cash' },
        });
      }
      if (body.method !== 'cash' && body.accountRef === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['accountRef'],
          params: { rule: 'account_ref_required' },
        });
      }
    })
    .openapi({
      description:
        'Request a payout of every unpaid earning. The amount is ' +
        'never the client’s. Refused 422 `PAYOUT_EXCEEDS_BALANCE` ' +
        'when nothing is unpaid or COD cash held / an open payout ' +
        'leaves the bundle above the available balance — remit the ' +
        'cash first. First request answers 201, an idempotent ' +
        'replay 200.',
      additionalProperties: false,
    }),
);
export type CreateRiderPayoutBody = z.infer<typeof CreateRiderPayoutBodySchema>;

export const RiderPayoutSchema = registry.register(
  'RiderPayout',
  z
    .object({
      id: z.string().uuid(),
      riderId: z.string().uuid().describe('The rider profile id.'),
      type: z
        .enum(['payout', 'cod_remittance'])
        .describe(
          '`payout` pays earnings to the rider (positive amount); ' +
            '`cod_remittance` records COD cash handed back ' +
            '(negative amount, already `paid`).',
        ),
      amount: moneyStringSchema(
        'Signed decimal string NPR: positive for a payout, ' + 'negative for a COD remittance.',
      ),
      method: z
        .enum(RIDER_PAYOUT_METHODS)
        .nullable()
        .describe('How it is paid; null only on legacy/ops rows.'),
      accountRefMasked: z
        .string()
        .nullable()
        .describe(
          'The account reference masked to the last four: `****1234`. ' +
            'Never the full reference, for any role. Null for cash ' +
            'and for rows whose ciphertext cannot be decrypted.',
        ),
      status: z.enum(PAYOUT_STATUSES),
      note: z
        .string()
        .nullable()
        .describe(
          'The admin rejection reason (shown to the rider) or a ' +
            'remittance note, when one was recorded.',
        ),
      reference: z
        .string()
        .nullable()
        .describe(
          'The payment/remittance reference an admin recorded when ' +
            'processing or remitting, when one was given.',
        ),
      earningsCount: z
        .number()
        .int()
        .describe('Earnings bundled into this payout (0 for a remittance).'),
      requestedAt: z.string().describe('ISO 8601 request time.'),
      processedAt: z
        .string()
        .nullable()
        .describe('ISO 8601 decision time, once processed or rejected.'),
    })
    .openapi({
      description: 'One payout request or COD remittance.',
      additionalProperties: false,
    }),
);
export type RiderPayout = z.infer<typeof RiderPayoutSchema>;

export const RiderPayoutEarningSchema = registry.register(
  'RiderPayoutEarning',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      totalAmount: moneyStringSchema('The earning’s total, decimal string NPR.'),
      status: z.enum(EARNING_STATUSES),
    })
    .openapi({
      description: 'One earning bundled into a payout.',
      additionalProperties: false,
    }),
);
export type RiderPayoutEarning = z.infer<typeof RiderPayoutEarningSchema>;

export const RiderPayoutDetailSchema = registry.register(
  'RiderPayoutDetail',
  RiderPayoutSchema.extend({
    earnings: z
      .array(RiderPayoutEarningSchema)
      .describe('The bundled earnings, oldest first; empty for a remittance.'),
  }).openapi({
    description: 'One payout with the earnings it bundles.',
    additionalProperties: false,
  }),
);
export type RiderPayoutDetail = z.infer<typeof RiderPayoutDetailSchema>;

export const RiderPayoutListQuerySchema = registry.register(
  'RiderPayoutListQuery',
  z
    .object({
      status: z
        .enum(PAYOUT_STATUSES)
        .optional()
        .openapi({ description: 'Only payouts in this status.' }),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .openapi({
      description:
        'Payout list query. Pages are newest first (`requestedAt`, ' +
        'then `id`); COD remittances are included as negative rows.',
      additionalProperties: false,
    }),
);
export type RiderPayoutListQuery = z.infer<typeof RiderPayoutListQuerySchema>;

export const RiderPayoutListResponseSchema = registry.register(
  'RiderPayoutListResponse',
  z
    .object({
      items: z.array(RiderPayoutSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of payouts, newest first.',
      additionalProperties: false,
    }),
);
export type RiderPayoutListResponse = z.infer<typeof RiderPayoutListResponseSchema>;

/**
 * Admin payout schemas (T6.08): the queue an admin works, the
 * process/reject decisions, and COD remittance recording. The
 * account reference is masked for admins too — there is no
 * full-reference field for any role (the KYC-number rule).
 */

export const AdminRiderPayoutSchema = registry.register(
  'AdminRiderPayout',
  RiderPayoutSchema.extend({
    rider: z
      .object({
        id: z.string().uuid().describe('The rider profile id.'),
        userId: z.string().uuid(),
        fullName: z.string(),
        phone: z.string().describe('E.164. Shown to admins so they can reach the rider.'),
      })
      .openapi({ description: 'Whose payout this is.', additionalProperties: false }),
  }).openapi({
    description: 'One payout as an admin sees it, account masked.',
    additionalProperties: false,
  }),
);
export type AdminRiderPayout = z.infer<typeof AdminRiderPayoutSchema>;

export const AdminRiderPayoutDetailSchema = registry.register(
  'AdminRiderPayoutDetail',
  AdminRiderPayoutSchema.extend({
    earnings: z
      .array(RiderPayoutEarningSchema)
      .describe('The bundled earnings, oldest first; empty for a remittance.'),
  }).openapi({
    description: 'One payout with its rider and bundled earnings.',
    additionalProperties: false,
  }),
);
export type AdminRiderPayoutDetail = z.infer<typeof AdminRiderPayoutDetailSchema>;

export const AdminRiderPayoutListQuerySchema = registry.register(
  'AdminRiderPayoutListQuery',
  z
    .object({
      status: z
        .enum(PAYOUT_STATUSES)
        .optional()
        .openapi({
          description:
            'Only payouts in this status. Omit for every payout; ' +
            '`status=requested` is the process queue.',
        }),
      riderId: z.string().uuid().optional().openapi({ description: 'Only this rider’s payouts.' }),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .openapi({
      description:
        'Admin payout list query. Pages are oldest first ' +
        '(`requestedAt`, then `id`) — a queue is worked front to back.',
      additionalProperties: false,
    }),
);
export type AdminRiderPayoutListQuery = z.infer<typeof AdminRiderPayoutListQuerySchema>;

export const AdminRiderPayoutListResponseSchema = registry.register(
  'AdminRiderPayoutListResponse',
  z
    .object({
      items: z.array(AdminRiderPayoutSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of payouts, oldest first.',
      additionalProperties: false,
    }),
);
export type AdminRiderPayoutListResponse = z.infer<typeof AdminRiderPayoutListResponseSchema>;

export const ProcessRiderPayoutBodySchema = registry.register(
  'ProcessRiderPayoutBody',
  z
    .object({
      reference: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'The bank/wallet transaction reference for the payment, ' +
            'recorded on the payout and shown to the rider.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Mark a `requested`/`processing` payout `paid` (the DB guard ' +
        'refuses unless the amount equals the linked earnings, and ' +
        'the earnings flip to `paid` with it). Processing an ' +
        'already-decided payout is 409 `PAYOUT_STATUS_CONFLICT`. ' +
        'The body may be empty.',
      additionalProperties: false,
    }),
);
export type ProcessRiderPayoutBody = z.infer<typeof ProcessRiderPayoutBodySchema>;

export const RejectRiderPayoutBodySchema = registry.register(
  'RejectRiderPayoutBody',
  z
    .object({ reason: adminReasonSchema })
    .strict()
    .openapi({
      description:
        'Reject a `requested`/`processing` payout. The bundled ' +
        'earnings are released back to unpaid and can be requested ' +
        'again. `reason` is required, stored on the payout and ' +
        'shown to the rider. Rejecting an already-decided payout ' +
        'is 409 `PAYOUT_STATUS_CONFLICT`.',
      additionalProperties: false,
    }),
);
export type RejectRiderPayoutBody = z.infer<typeof RejectRiderPayoutBodySchema>;

export const CodRemittanceBodySchema = registry.register(
  'CodRemittanceBody',
  z
    .object({
      amount: z
        .string()
        .trim()
        .superRefine((value, ctx) => {
          if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) {
            ctx.addIssue({ code: 'custom', params: { rule: 'money_format' } });
          } else if (Number(value) <= 0) {
            ctx.addIssue({ code: 'custom', params: { rule: 'amount_positive' } });
          }
        })
        .openapi({
          description:
            'COD cash handed in, decimal string NPR, greater than ' +
            'zero and at most the rider’s COD outstanding — more is ' +
            '422 `COD_REMITTANCE_EXCEEDS_OUTSTANDING`.',
          example: '150.00',
        }),
      reference: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .openapi({
          description:
            'Required receipt/reference for the cash handed in, ' +
            'recorded on the remittance row and shown to the rider.',
        }),
      note: z.string().trim().min(1).max(500).optional(),
    })
    .strict()
    .openapi({
      description:
        'Record COD cash a rider handed back: a negative payout ' +
        'row, already `paid`, method `cash`. Partial remittances ' +
        'are allowed; the outstanding amount falls by `amount`.',
      additionalProperties: false,
    }),
);
export type CodRemittanceBody = z.infer<typeof CodRemittanceBodySchema>;
