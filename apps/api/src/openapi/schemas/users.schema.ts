import {
  ACCOUNT_STATUSES,
  KYC_STATUSES,
  RIDER_STATUSES,
  STORE_STATUSES,
  USER_ROLES,
  VEHICLE_TYPES,
} from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Profile and admin user schemas (T2.15, admin list/detail/
 * anonymise T7.01).
 *
 * These objects are both the runtime validation (the controllers pass them
 * to `ZodValidationPipe`) and the published document (ADR 0005), so a field
 * the API rejects cannot be documented as accepted, or the reverse.
 */

const languageSchema = z.enum(['en', 'ne']);

/** Same rule as signup (T2.12/T2.13): trimmed, 2–100 characters. */
const fullNameSchema = z.string().trim().min(2).max(100);

/**
 * An email being set on the profile.
 *
 * Lowercased here, once, so the stored value, the duplicate check and the
 * "did it change?" comparison in the service all see one canonical form.
 * The column is `citext`, so uniqueness was already case-insensitive; the
 * lowercase is about the value the profile returns not depending on how the
 * client happened to capitalise it.
 */
const emailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .transform((value) => value.toLowerCase())
  .openapi({
    description:
      'Email address. Stored lowercased and compared case-insensitively. ' +
      'Changing it clears email verification; send `null` to remove it.',
    example: 'customer@example.com',
  });

export const ProfileResponseSchema = registry.register(
  'ProfileResponse',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z.string(),
      phone: z
        .string()
        .describe(
          'The full phone number. This is the caller’s own profile, so unlike ' +
            'the auth responses it is not masked.',
        ),
      email: z.string().nullable().describe('The account email, or null when none is set.'),
      preferredLanguage: languageSchema,
      status: z.enum(ACCOUNT_STATUSES),
      phoneVerified: z
        .boolean()
        .describe('Whether possession of the phone number has been proved by OTP.'),
    })
    .openapi({ description: 'The signed-in user’s own profile.', additionalProperties: false }),
);
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;

export const UpdateProfileBodySchema = registry.register(
  'UpdateProfileBody',
  z
    .object({
      fullName: fullNameSchema.optional().openapi({ description: '2–100 characters.' }),
      preferredLanguage: languageSchema.optional(),
      email: emailSchema.nullable().optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      // An empty PATCH is a client bug, not a no-op success: answering 200
      // would let the client believe a change it never sent was saved.
      if (
        body.fullName === undefined &&
        body.preferredLanguage === undefined &&
        body.email === undefined
      ) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial profile update. At least one field is required. The phone ' +
        'number and role cannot be changed here.',
      additionalProperties: false,
    }),
);
export type UpdateProfileBody = z.infer<typeof UpdateProfileBodySchema>;

export const AdminUserStatusBodySchema = registry.register(
  'AdminUserStatusBody',
  z
    .object({
      status: z
        .enum(['active', 'suspended'])
        .openapi({ description: 'The status to move the account to.' }),
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the change is being made. Required, and recorded verbatim in ' +
            'the audit log, so it must not contain secrets.',
        }),
    })
    .strict()
    .openapi({
      description: 'Suspend or reactivate an account, with the reason for the audit log.',
      additionalProperties: false,
    }),
);
export type AdminUserStatusBody = z.infer<typeof AdminUserStatusBodySchema>;

export const AdminUserStatusResponseSchema = registry.register(
  'AdminUserStatusResponse',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      status: z.enum(['active', 'suspended']),
    })
    .openapi({
      description:
        'The account after the change. Deliberately not the full profile: an ' +
        'admin changing a status does not need the user’s phone or email.',
      additionalProperties: false,
    }),
);
export type AdminUserStatusResponse = z.infer<typeof AdminUserStatusResponseSchema>;

/**
 * Admin user management (T7.01).
 *
 * Phone numbers are masked with the last four digits in BOTH the
 * list and the detail (`+977******4567`): the admin surface is a
 * support tool, not a phone-book export, and the one flow that
 * needs to reach a person (rider KYC, store approval) already
 * shows the full number on its own scoped detail. Search still
 * works by phone suffix against the stored number, so support
 * can find the account a caller is describing without the API
 * handing the number back. No schema here has a password, MFA,
 * TOTP, recovery-code or OTP field, and the repository never
 * selects those columns — the absence is structural, not a
 * filter applied to a wider row.
 */

export const AdminUserListQuerySchema = registry.register(
  'AdminUserListQuery',
  z
    .object({
      role: z.enum(USER_ROLES).optional().openapi({
        description: 'Only accounts with this role.',
      }),
      status: z
        .enum(['pending_verification', 'active', 'suspended'])
        .optional()
        .openapi({
          description:
            'Only accounts in this status. Deleted (anonymised) accounts are ' +
            'never listed, so `deleted` is not an accepted filter.',
        }),
      query: z
        .string()
        .trim()
        .min(3)
        .max(100)
        .optional()
        .openapi({
          description:
            'Free-text search, at least 3 characters. A digits-only query ' +
            '(optional leading `+`, spaces/dashes ignored) of at least 4 ' +
            'digits matches the END of the stored phone number; anything ' +
            'else matches a case-insensitive substring of the name or ' +
            'email. Answers stay masked either way.',
          example: '4567',
        }),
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
        'Admin user list query. Pages are newest first (`createdAt`, then ' +
        '`id`) — support looks for the account that just registered or ' +
        'just called, not a queue worked front to back.',
      additionalProperties: false,
    }),
);
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

export const AdminUserSummarySchema = registry.register(
  'AdminUserSummary',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z.string(),
      phoneMasked: z
        .string()
        .describe('Masked to the last four digits, e.g. `+977******4567`. Never the full number.'),
      status: z.enum(['pending_verification', 'active', 'suspended']),
      preferredLanguage: languageSchema,
      createdAt: z.string().datetime(),
      lastLoginAt: z.string().datetime().nullable(),
    })
    .openapi({
      description:
        'One account in the admin list. No email: the list is for finding ' +
        'the account, the detail is for reading it.',
      additionalProperties: false,
    }),
);
export type AdminUserSummary = z.infer<typeof AdminUserSummarySchema>;

export const AdminUserOrderCountsSchema = registry.register(
  'AdminUserOrderCounts',
  z
    .object({
      total: z.number().int().nonnegative(),
      open: z
        .number()
        .int()
        .nonnegative()
        .describe('Non-terminal orders (not delivered/cancelled/rejected).'),
      delivered: z.number().int().nonnegative(),
    })
    .openapi({
      description: 'Order counts in one capacity (as customer, store, or rider).',
      additionalProperties: false,
    }),
);
export type AdminUserOrderCounts = z.infer<typeof AdminUserOrderCountsSchema>;

export const AdminUserStoreLinkSchema = registry.register(
  'AdminUserStoreLink',
  z
    .object({
      id: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      slug: z.string(),
      status: z.enum(STORE_STATUSES),
      isOpen: z.boolean(),
    })
    .openapi({
      description: 'A live store this account owns.',
      additionalProperties: false,
    }),
);
export type AdminUserStoreLink = z.infer<typeof AdminUserStoreLinkSchema>;

export const AdminUserStaffLinkSchema = registry.register(
  'AdminUserStaffLink',
  z
    .object({
      storeId: z.string().uuid(),
      storeNameEn: z.string(),
      storeNameNe: z.string(),
      storeStatus: z.enum(STORE_STATUSES),
      role: z.enum(['manager', 'staff']),
    })
    .openapi({
      description: 'A live store this account staffs.',
      additionalProperties: false,
    }),
);
export type AdminUserStaffLink = z.infer<typeof AdminUserStaffLinkSchema>;

export const AdminUserRiderLinkSchema = registry.register(
  'AdminUserRiderLink',
  z
    .object({
      id: z.string().uuid(),
      kycStatus: z.enum(KYC_STATUSES),
      status: z.enum(RIDER_STATUSES),
      vehicleType: z.enum(VEHICLE_TYPES),
      totalDeliveries: z.number().int().nonnegative(),
      ratingAvg: z.string().describe('Decimal string, e.g. "4.50".'),
    })
    .openapi({
      description:
        'The rider profile linked to this account. No identity numbers, ' +
        'plate, address or pin — KYC review owns those, on its own detail.',
      additionalProperties: false,
    }),
);
export type AdminUserRiderLink = z.infer<typeof AdminUserRiderLinkSchema>;

export const AdminUserDetailSchema = registry.register(
  'AdminUserDetail',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z.string(),
      phoneMasked: z
        .string()
        .describe('Masked to the last four digits, like the list. Never the full number.'),
      email: z
        .string()
        .nullable()
        .describe(
          'The account email, or null. Shown in full on the detail (support ' +
            'searched by it); the phone stays masked because it is the OTP ' +
            'login identifier.',
        ),
      preferredLanguage: languageSchema,
      status: z.enum(['pending_verification', 'active', 'suspended']),
      phoneVerified: z.boolean(),
      emailVerified: z.boolean(),
      createdAt: z.string().datetime(),
      lastLoginAt: z.string().datetime().nullable(),
      walletBalance: z
        .string()
        .describe('Wallet balance as a decimal string; "0.00" when no wallet exists yet.'),
      orderCounts: z
        .object({
          asCustomer: AdminUserOrderCountsSchema,
          asStore: AdminUserOrderCountsSchema.describe(
            'Across every live store this account owns.',
          ),
          asRider: AdminUserOrderCountsSchema.describe(
            'Orders assigned to the linked rider profile.',
          ),
        })
        .openapi({ additionalProperties: false }),
      stores: z.array(AdminUserStoreLinkSchema),
      staffOf: z.array(AdminUserStaffLinkSchema),
      rider: AdminUserRiderLinkSchema.nullable(),
    })
    .openapi({
      description:
        'One account as admin support sees it: profile, linkage summaries ' +
        'and order counts. Never password/MFA/TOTP/OTP material, and no ' +
        'credential-existence flags either.',
      additionalProperties: false,
    }),
);
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;

export const AdminAnonymiseUserBodySchema = registry.register(
  'AdminAnonymiseUserBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the account is being anonymised (e.g. the erasure request ' +
            'reference). Required, recorded verbatim in the audit log, so ' +
            'it must not contain the personal data being erased.',
        }),
    })
    .strict()
    .openapi({
      description: 'Admin-mediated anonymisation, with the reason for the audit log.',
      additionalProperties: false,
    }),
);
export type AdminAnonymiseUserBody = z.infer<typeof AdminAnonymiseUserBodySchema>;

export const AdminAnonymiseUserResponseSchema = registry.register(
  'AdminAnonymiseUserResponse',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      status: z.literal('deleted'),
    })
    .openapi({
      description:
        'The account after anonymisation. Deliberately minimal, like the ' +
        'status response: the scrubbed profile is gone, not echoed back.',
      additionalProperties: false,
    }),
);
export type AdminAnonymiseUserResponse = z.infer<typeof AdminAnonymiseUserResponseSchema>;

export const AdminUserListResponseSchema = registry.register(
  'AdminUserListResponse',
  z
    .object({
      items: z.array(AdminUserSummarySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of accounts, newest first.',
      additionalProperties: false,
    }),
);
export type AdminUserListResponse = z.infer<typeof AdminUserListResponseSchema>;
