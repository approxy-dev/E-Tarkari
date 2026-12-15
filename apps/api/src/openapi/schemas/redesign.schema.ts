import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import {
  BANNER_AUDIENCES,
  BANNER_PLACEMENTS,
  COD_DEPOSIT_METHODS,
  COD_DEPOSIT_STATUSES,
  KYC_REJECTION_REASON_CODES,
  KYC_STATUSES,
  ORDER_STATUSES,
  PACKAGE_RESERVATION_STATUSES,
  RIDER_DOC_TYPES,
  RIDER_REGISTRATION_STATUSES,
  RIDER_STATUSES,
  VEHICLE_TYPES,
} from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Redesign Phase F wire schemas: rider registration drafts, package
 * reservation, COD ledger/deposits, commission rules + earning
 * breakdown, home feed, and Rider Admin 360. Money is a decimal
 * string NPR everywhere; identity numbers are inbound-only and
 * masked last-4 (last-3 in Rider Admin lists) on every response
 * except the audit-logged admin reveal.
 */

const money = (description: string) =>
  z
    .string()
    .regex(/^-?\d+\.\d{2}$/)
    .openapi({ description, example: '85.00' });
const moneyInput = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, 'must be a decimal amount')
  .openapi({ description: 'Decimal amount string, NPR.', example: '1500.00' });
const latitude = z.number().min(NEPAL_BOUNDS.minLat).max(NEPAL_BOUNDS.maxLat).openapi({
  description: 'Latitude within Nepal.',
  example: 27.7154,
});
const longitude = z.number().min(NEPAL_BOUNDS.minLng).max(NEPAL_BOUNDS.maxLng).openapi({
  description: 'Longitude within Nepal.',
  example: 85.3123,
});
const identityInput = (label: string) =>
  z
    .string()
    .trim()
    .min(5)
    .max(40)
    .openapi({
      description:
        `${label} number as printed. Spaces/hyphens ignored; stored ` +
        'AES-256-GCM encrypted with an HMAC duplicate hash; never returned in full.',
    });

// ---- Rider registration -------------------------------------------------

export const RegistrationDocumentSchema = registry.register(
  'RegistrationDocument',
  z
    .object({
      docType: z.enum(RIDER_DOC_TYPES),
      status: z.enum(KYC_STATUSES),
      uploadId: z.string().uuid().nullable(),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type RegistrationDocument = z.infer<typeof RegistrationDocumentSchema>;

export const RiderRegistrationSchema = registry.register(
  'RiderRegistration',
  z
    .object({
      id: z.string().uuid(),
      status: z.enum(RIDER_REGISTRATION_STATUSES),
      currentStep: z.number().int().min(1).max(3),
      fullName: z.string().nullable(),
      addressText: z.string().nullable(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      citizenshipNumberMasked: z.string().nullable(),
      licenseNumberMasked: z.string().nullable(),
      licenseExpiry: z.string().nullable(),
      vehicleType: z.enum(VEHICLE_TYPES).nullable(),
      vehicleNumber: z.string().nullable(),
      consentVersion: z.string().nullable(),
      consentAt: z.string().nullable(),
      documents: z.array(RegistrationDocumentSchema),
      requiredDocuments: z.array(z.enum(RIDER_DOC_TYPES)),
      missingDocuments: z.array(z.enum(RIDER_DOC_TYPES)),
      submittedAt: z.string().nullable(),
      reviewSlaDueAt: z.string().nullable(),
      reviewedAt: z.string().nullable(),
      rejectionReasonCode: z.enum(KYC_REJECTION_REASON_CODES).nullable(),
      rejectionNote: z.string().nullable(),
      resubmitCount: z.number().int(),
      riderId: z.string().uuid().nullable(),
      kycStatus: z.enum(KYC_STATUSES).nullable(),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .openapi({
      description:
        'The caller’s rider registration draft and review state. ' +
        'Identity numbers are masked last-4 only.',
      additionalProperties: false,
    }),
);
export type RiderRegistration = z.infer<typeof RiderRegistrationSchema>;

export const SaveRegistrationDraftBodySchema = registry.register(
  'SaveRegistrationDraftBody',
  z
    .object({
      currentStep: z.number().int().min(1).max(3).optional(),
      fullName: z.string().trim().min(1).max(255).optional(),
      addressText: z.string().trim().min(1).max(500).optional(),
      latitude: latitude.optional(),
      longitude: longitude.optional(),
      citizenshipNumber: identityInput('Citizenship').optional(),
      licenseNumber: identityInput('Driving license').optional(),
      licenseExpiry: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      vehicleType: z.enum(VEHICLE_TYPES).optional(),
      vehicleNumber: z.string().trim().min(2).max(40).optional(),
      consentVersion: z.string().trim().min(1).max(20).optional(),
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
        'Partial draft save (any step, resumable). Sending ' +
        '`consentVersion` records consent to KYC processing at that version.',
      additionalProperties: false,
    }),
);
export type SaveRegistrationDraftBody = z.infer<typeof SaveRegistrationDraftBodySchema>;

export const AttachRegistrationDocumentBodySchema = registry.register(
  'AttachRegistrationDocumentBody',
  z
    .object({ uploadId: z.string().uuid() })
    .strict()
    .openapi({
      description:
        'Attach one of the caller’s confirmed `rider_document` uploads ' +
        'as this document type (replace semantics).',
      additionalProperties: false,
    }),
);
export type AttachRegistrationDocumentBody = z.infer<typeof AttachRegistrationDocumentBodySchema>;

// ---- Packages -----------------------------------------------------------

export const EarningBreakdownSchema = registry.register(
  'EarningBreakdown',
  z
    .object({
      deliveryFee: money('Gross delivery fee the commission is judged on.'),
      commissionPct: z.string().openapi({ example: '85.00' }),
      commissionAmount: money('deliveryFee x commissionPct, rounded to paisa.'),
      bonusAmount: money('Per-delivery bonus (Boss model default Rs 15).'),
      totalAmount: money('commissionAmount + bonusAmount.'),
      ruleId: z.string().uuid().nullable(),
      ruleNameEn: z.string().nullable(),
      ruleNameNe: z.string().nullable(),
    })
    .openapi({ additionalProperties: false }),
);
export type EarningBreakdown = z.infer<typeof EarningBreakdownSchema>;

export const AvailablePackageSchema = registry.register(
  'AvailablePackage',
  z
    .object({
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      storeId: z.string().uuid(),
      storeNameEn: z.string(),
      storeNameNe: z.string(),
      storeAddressText: z.string(),
      storeLatitude: z.number(),
      storeLongitude: z.number(),
      dropAreaText: z.string().describe('Coarse drop area only; exact address after confirm-take.'),
      distanceToStoreM: z.number().int(),
      deliveryDistanceM: z.number().int().nullable(),
      itemCount: z.number().int(),
      paymentMethod: z.string(),
      codAmount: money('Cash to collect at the door (0.00 when prepaid).'),
      readyAt: z.string().nullable(),
      earning: EarningBreakdownSchema,
      reservation: z
        .object({
          id: z.string().uuid(),
          status: z.enum(PACKAGE_RESERVATION_STATUSES),
          expiresAt: z.string(),
          secondsRemaining: z.number().int(),
        })
        .nullable()
        .describe('The caller’s own live hold on this package, when held.'),
      mapDeepLink: z
        .string()
        .describe('Free platform-maps deep link to the store (no maps SDK/key needed).'),
    })
    .openapi({ additionalProperties: false }),
);
export type AvailablePackage = z.infer<typeof AvailablePackageSchema>;

export const AvailablePackagesSchema = registry.register(
  'AvailablePackages',
  z
    .object({
      items: z.array(AvailablePackageSchema),
      reservationMinutes: z.number().int(),
      maxActivePackages: z.number().int(),
      activePackages: z.number().int(),
    })
    .openapi({ additionalProperties: false }),
);
export type AvailablePackages = z.infer<typeof AvailablePackagesSchema>;

export const PackageReservationSchema = registry.register(
  'PackageReservation',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.enum(PACKAGE_RESERVATION_STATUSES),
      reservedAt: z.string(),
      expiresAt: z.string(),
      secondsRemaining: z.number().int(),
      confirmedAt: z.string().nullable(),
      assignmentId: z.string().uuid().nullable(),
      earning: EarningBreakdownSchema,
      mapDeepLink: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type PackageReservation = z.infer<typeof PackageReservationSchema>;

// ---- COD ledger / deposits ----------------------------------------------

export const CodDepositSchema = registry.register(
  'CodDeposit',
  z
    .object({
      id: z.string().uuid(),
      riderId: z.string().uuid(),
      amount: money('Deposited amount, NPR.'),
      method: z.enum(COD_DEPOSIT_METHODS),
      reference: z.string().nullable(),
      hasProof: z.boolean(),
      depositDate: z.string(),
      status: z.enum(COD_DEPOSIT_STATUSES),
      confirmedAt: z.string().nullable(),
      rejectionReason: z.string().nullable(),
      createdAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type CodDeposit = z.infer<typeof CodDepositSchema>;

export const CodDepositListSchema = registry.register(
  'CodDepositList',
  z
    .object({
      items: z.array(CodDepositSchema.extend({ riderName: z.string() })),
    })
    .openapi({ additionalProperties: false }),
);
export type CodDepositList = z.infer<typeof CodDepositListSchema>;

export const CodLedgerSchema = registry.register(
  'CodLedger',
  z
    .object({
      codCollected: money('Lifetime COD cash collected.'),
      codDeposited: money('Lifetime COD cash deposited/remitted.'),
      codHeld: money('Cash still in the rider’s hand.'),
      codPendingDeposit: money('Submitted deposits awaiting admin confirmation.'),
      overdue: z.boolean(),
      depositDeadlineHour: z.number().int().describe('Kathmandu hour, 21 = 9 PM.'),
      capAmount: money('Cash cap before auto-offline.'),
      autoOfflineEnabled: z.boolean(),
      days: z.array(
        z.object({
          day: z.string(),
          orders: z.number().int(),
          collected: money('Collected that Kathmandu day.'),
          deposited: money('Confirmed deposits dated that day.'),
          pendingDeposit: money('Pending deposits dated that day.'),
        }),
      ),
      deposits: z.array(CodDepositSchema),
    })
    .openapi({ additionalProperties: false }),
);
export type CodLedger = z.infer<typeof CodLedgerSchema>;

export const CreateCodDepositBodySchema = registry.register(
  'CreateCodDepositBody',
  z
    .object({
      amount: moneyInput,
      method: z.enum(COD_DEPOSIT_METHODS),
      proofUploadId: z.string().uuid().optional(),
      reference: z.string().trim().min(1).max(100).optional(),
      idempotencyKey: z.string().trim().min(1).max(100),
    })
    .strict()
    .openapi({
      description:
        'Submit a COD deposit for admin reconciliation. `proofUploadId` ' +
        'is the caller’s confirmed `rider_document` upload (receipt photo). ' +
        'Money moves only when an admin confirms.',
      additionalProperties: false,
    }),
);
export type CreateCodDepositBody = z.infer<typeof CreateCodDepositBodySchema>;

export const DecideCodDepositBodySchema = registry.register(
  'DecideCodDepositBody',
  z
    .object({ reason: z.string().trim().min(1).max(500).optional() })
    .strict()
    .openapi({ additionalProperties: false }),
);
export type DecideCodDepositBody = z.infer<typeof DecideCodDepositBodySchema>;

// ---- Commission rules -----------------------------------------------------

export const CommissionRuleSchema = registry.register(
  'CommissionRule',
  z
    .object({
      id: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      zoneName: z.string().nullable(),
      minDistanceM: z.number().int().nullable(),
      maxDistanceM: z.number().int().nullable(),
      peakStartHour: z.number().int().nullable(),
      peakEndHour: z.number().int().nullable(),
      commissionPct: z.string(),
      perDeliveryBonus: money('Per-delivery bonus under this rule.'),
      priority: z.number().int(),
      isDefault: z.boolean(),
      isActive: z.boolean(),
      startsAt: z.string().nullable(),
      endsAt: z.string().nullable(),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type CommissionRule = z.infer<typeof CommissionRuleSchema>;

export const CommissionRuleBodySchema = registry.register(
  'CommissionRuleBody',
  z
    .object({
      nameEn: z.string().trim().min(1).max(120),
      nameNe: z.string().trim().min(1).max(120),
      zoneName: z.string().trim().min(1).max(100).nullable().optional(),
      minDistanceM: z.number().int().min(0).nullable().optional(),
      maxDistanceM: z.number().int().positive().nullable().optional(),
      peakStartHour: z.number().int().min(0).max(23).nullable().optional(),
      peakEndHour: z.number().int().min(1).max(24).nullable().optional(),
      commissionPct: z
        .string()
        .regex(/^\d{1,3}(\.\d{1,2})?$/)
        .openapi({ example: '85.00' }),
      perDeliveryBonus: moneyInput,
      priority: z.number().int().optional(),
      isActive: z.boolean().optional(),
      startsAt: z.string().datetime().nullable().optional(),
      endsAt: z.string().datetime().nullable().optional(),
    })
    .strict()
    .openapi({ additionalProperties: false }),
);
export type CommissionRuleBody = z.infer<typeof CommissionRuleBodySchema>;

export const CommissionRulesSchema = registry.register(
  'CommissionRules',
  z.object({ items: z.array(CommissionRuleSchema) }).openapi({ additionalProperties: false }),
);
export type CommissionRules = z.infer<typeof CommissionRulesSchema>;

// ---- Home feed ------------------------------------------------------------

export const HomeFeedQuerySchema = registry.register(
  'HomeFeedQuery',
  z
    .object({
      latitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLat)
        .max(NEPAL_BOUNDS.maxLat)
        .optional()
        .describe('Pin latitude; defaults to Kathmandu centre.'),
      longitude: z.coerce
        .number()
        .min(NEPAL_BOUNDS.minLng)
        .max(NEPAL_BOUNDS.maxLng)
        .optional()
        .describe('Pin longitude; defaults to Kathmandu centre.'),
      district: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe('Banner targeting district, e.g. Kathmandu.'),
      audience: z
        .enum(BANNER_AUDIENCES)
        .optional()
        .describe('Banner audience: all, new or returning.'),
    })
    .strict()
    .openapi({ additionalProperties: false }),
);
export type HomeFeedQuery = z.infer<typeof HomeFeedQuerySchema>;

const feedProduct = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid(),
  storeId: z.string().uuid(),
  storeNameEn: z.string(),
  storeNameNe: z.string(),
  nameEn: z.string(),
  nameNe: z.string(),
  imageUrl: z.string().nullable(),
  variantNameEn: z.string(),
  variantNameNe: z.string(),
  price: money('Effective price charged (flash-deal price while a deal is live).'),
  regularPrice: money('Regular variant price before any flash deal.'),
  distanceM: z.number().int().nullable(),
});

export const HomeFeedSchema = registry.register(
  'HomeFeed',
  z
    .object({
      banners: z.array(
        z.object({
          id: z.string().uuid(),
          titleEn: z.string(),
          titleNe: z.string(),
          imageUrl: z.string(),
          linkType: z.string(),
          linkTarget: z.string().nullable(),
          placement: z.enum(BANNER_PLACEMENTS),
        }),
      ),
      flashDeals: z.array(
        feedProduct.extend({
          dealId: z.string().uuid(),
          titleEn: z.string(),
          titleNe: z.string(),
          originalPrice: money('Price before the deal.'),
          dealPrice: money('Flash-deal price.'),
          discountPct: z.number().int(),
          endsAt: z.string(),
          stockRemaining: z.number().nullable(),
        }),
      ),
      categories: z.array(
        z.object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          slug: z.string(),
          imageUrl: z.string().nullable(),
          homeSortOrder: z.number().int(),
        }),
      ),
      justForYou: z.array(feedProduct),
      nearbyStores: z.array(
        z.object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          slug: z.string(),
          addressText: z.string(),
          addressTextNe: z.string().nullable(),
          district: z.string().nullable(),
          municipality: z.string().nullable(),
          isOpen: z.boolean(),
          ratingAvg: z.string(),
          ratingCount: z.number().int(),
          distanceM: z.number().int().nullable(),
          logoUrl: z.string().nullable(),
          bannerUrl: z.string().nullable(),
        }),
      ),
    })
    .openapi({ additionalProperties: false }),
);
export type HomeFeed = z.infer<typeof HomeFeedSchema>;

export const CreateFlashDealBodySchema = registry.register(
  'CreateFlashDealBody',
  z
    .object({
      storeId: z.string().uuid(),
      variantId: z.string().uuid(),
      titleEn: z.string().trim().min(1).max(150),
      titleNe: z.string().trim().min(1).max(150),
      dealPrice: moneyInput,
      stockLimit: z.number().positive().nullable().optional(),
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
      sortOrder: z.number().int().optional(),
    })
    .strict()
    .openapi({
      description:
        'Admin flash deal on one variant. `originalPrice` is snapshotted ' +
        'from the variant; the deal price must be below it.',
      additionalProperties: false,
    }),
);
export type CreateFlashDealBody = z.infer<typeof CreateFlashDealBodySchema>;

export const FlashDealSchema = registry.register(
  'FlashDeal',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      productId: z.string().uuid(),
      variantId: z.string().uuid(),
      titleEn: z.string(),
      titleNe: z.string(),
      originalPrice: money('Snapshotted regular price.'),
      dealPrice: money('Deal price.'),
      stockLimit: z.number().nullable(),
      soldCount: z.number(),
      startsAt: z.string(),
      endsAt: z.string(),
      sortOrder: z.number().int(),
      isActive: z.boolean(),
      createdAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type FlashDeal = z.infer<typeof FlashDealSchema>;

export const FlashDealListSchema = registry.register(
  'FlashDealList',
  z.object({ items: z.array(FlashDealSchema) }).openapi({ additionalProperties: false }),
);
export type FlashDealList = z.infer<typeof FlashDealListSchema>;

export const SearchSuggestionsQuerySchema = registry.register(
  'SearchSuggestionsQuery',
  z
    .object({
      q: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .describe('Search text; romanised/Nepali synonyms expand it.'),
    })
    .strict()
    .openapi({
      additionalProperties: false,
    }),
);
export type SearchSuggestionsQuery = z.infer<typeof SearchSuggestionsQuerySchema>;

export const SearchSuggestionsSchema = registry.register(
  'SearchSuggestions',
  z
    .object({
      query: z.string(),
      expandedTerms: z.array(z.string()),
      suggestions: z.array(
        z.object({ nameEn: z.string(), nameNe: z.string(), productId: z.string().uuid() }),
      ),
    })
    .openapi({ additionalProperties: false }),
);
export type SearchSuggestions = z.infer<typeof SearchSuggestionsSchema>;

// ---- Rider Admin ----------------------------------------------------------

export const RiderAdmin360Schema = registry.register(
  'RiderAdmin360',
  z
    .object({
      riderId: z.string().uuid(),
      userId: z.string().uuid(),
      fullName: z.string(),
      phone: z.string(),
      kycStatus: z.enum(KYC_STATUSES),
      kycSubmittedAt: z.string().nullable(),
      kycSlaDueAt: z.string().nullable(),
      kycSlaBreached: z.boolean(),
      rejectionReasonCode: z.enum(KYC_REJECTION_REASON_CODES).nullable(),
      riderStatus: z.enum(RIDER_STATUSES),
      vehicleType: z.enum(VEHICLE_TYPES),
      vehicleNumber: z.string(),
      licenseExpiry: z.string(),
      addressText: z.string(),
      citizenshipNumberMasked: z
        .string()
        .nullable()
        .describe('Masked to the last 3 digits in Rider Admin lists.'),
      licenseNumberMasked: z.string().nullable(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      locationUpdatedAt: z.string().nullable(),
      locationAgeSeconds: z.number().int().nullable(),
      currentOrderId: z.string().uuid().nullable(),
      currentOrderNumber: z.string().nullable(),
      currentOrderStatus: z.enum(ORDER_STATUSES).nullable(),
      currentStoreNameEn: z.string().nullable(),
      currentStoreNameNe: z.string().nullable(),
      commissionPct: z.string(),
      perDeliveryBonus: money('Per-delivery bonus.'),
      ratingAvg: z.string(),
      totalDeliveries: z.number().int(),
      earningsTotal: money('Lifetime earnings.'),
      earningsToday: money('Earnings today (Kathmandu).'),
      codHeld: money('COD cash held.'),
      codPendingDeposit: money('Pending COD deposits.'),
      codOverdue: z.boolean(),
      netPayable: money('Unpaid earnings minus COD held.'),
      registrationStatus: z.enum(RIDER_REGISTRATION_STATUSES).nullable(),
      createdAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type RiderAdmin360 = z.infer<typeof RiderAdmin360Schema>;

export const RiderAdminListQuerySchema = registry.register(
  'RiderAdminListQuery',
  z
    .object({
      kycStatus: z
        .enum(KYC_STATUSES)
        .optional()
        .describe('Filter by KYC status; pending is the review queue.'),
      riderStatus: z.enum(RIDER_STATUSES).optional().describe('Filter by availability status.'),
      codOverdue: z
        .enum(['true', 'false'])
        .transform((v) => v === 'true')
        .optional()
        .describe('Filter to COD-overdue riders when true.'),
      q: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .optional()
        .describe('Search name, phone or vehicle number.'),
      limit: z.coerce.number().int().min(1).max(100).optional().describe('Page size (default 50).'),
      offset: z.coerce.number().int().min(0).optional().describe('Page offset.'),
    })
    .strict()
    .openapi({ additionalProperties: false }),
);
export type RiderAdminListQuery = z.infer<typeof RiderAdminListQuerySchema>;

export const RiderAdminListSchema = registry.register(
  'RiderAdminList',
  z
    .object({
      items: z.array(RiderAdmin360Schema),
      total: z.number().int(),
      summary: z.object({
        riders: z.number().int(),
        online: z.number().int(),
        busy: z.number().int(),
        kycPending: z.number().int(),
        codOverdue: z.number().int(),
        codHeldTotal: money('Total COD cash held by listed riders.'),
        earningsTodayTotal: money('Total earnings today.'),
      }),
      zones: z.array(
        z.object({
          district: z.string().nullable(),
          municipality: z.string().nullable(),
          zoneName: z.string().nullable(),
          stores: z.number().int(),
          packagesActive: z.number().int(),
          deliveredToday: z.number().int(),
          riderFeesToday: money('Rider fees earned today in the zone.'),
        }),
      ),
    })
    .openapi({ additionalProperties: false }),
);
export type RiderAdminList = z.infer<typeof RiderAdminListSchema>;

export const RevealIdentityBodySchema = registry.register(
  'RevealIdentityBody',
  z
    .object({
      field: z.enum(['citizenshipNumber', 'licenseNumber']),
      reason: z.string().trim().min(1).max(500).optional(),
    })
    .strict()
    .openapi({
      description:
        'Admin-only full reveal of one identity number. Every reveal ' +
        'writes an audit row naming the admin, rider and field (never the number).',
      additionalProperties: false,
    }),
);
export type RevealIdentityBody = z.infer<typeof RevealIdentityBodySchema>;

export const RevealIdentitySchema = registry.register(
  'RevealIdentity',
  z
    .object({
      riderId: z.string().uuid(),
      field: z.enum(['citizenshipNumber', 'licenseNumber']),
      value: z.string().describe('The full number. Handle as KYC secret; do not log or store.'),
      revealedAt: z.string(),
    })
    .openapi({ additionalProperties: false }),
);
export type RevealIdentity = z.infer<typeof RevealIdentitySchema>;

export const RejectRiderKycWithCodeBodySchema = registry.register(
  'RejectRiderKycWithCodeBody',
  z
    .object({
      reason: z.string().trim().min(1).max(500),
      reasonCode: z.enum(KYC_REJECTION_REASON_CODES).optional(),
    })
    .strict()
    .openapi({ additionalProperties: false }),
);
export type RejectRiderKycWithCodeBody = z.infer<typeof RejectRiderKycWithCodeBodySchema>;
