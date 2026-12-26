import {
  ACCOUNT_STATUSES,
  KYC_STATUSES,
  RIDER_STATUSES,
  STORE_STATUSES,
  USER_ROLES,
  VEHICLE_TYPES,
} from '@etarkari/shared/enums';
import { ANONYMISATION_BLOCKERS } from '../../modules/admin/admin-users.rules.js';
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
      temporaryDeletedAt: z
        .string()
        .datetime()
        .nullable()
        .describe(
          'When an admin temporary-deleted this rider (stage 1, the trash ' +
            'section), or null. Temporary-deleted riders are excluded ' +
            'from the admin user list and appear under ' +
            '`GET /admin/temporary-deleted-riders` instead.',
        ),
      temporaryDeletedReason: z
        .string()
        .nullable()
        .describe('The admin reason for the temporary delete, or null.'),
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

/**
 * Rider account-deletion requests (0035).
 *
 * A rider cannot self-delete — `DELETE /me` is customer-only —
 * so a rider asks, and only an admin may approve. Deletion is
 * two-stage: approval (or an admin-initiated delete) moves the
 * rider to temporary-deleted (the trash section: suspended,
 * forced offline, sessions revoked, login blocked, restorable,
 * nothing erased), and only from there may an admin permanently
 * delete. A working rider (`rider_online` online/busy,
 * `active_delivery`, `reserved_package`) cannot even move to
 * temporary delete; remaining COD, unpaid earnings or an open
 * payout may move to temporary but block permanent delete. The
 * blockers on the admin items are the anonymisation set
 * (`ANONYMISATION_BLOCKERS`).
 */

export const RiderDeletionRequestStatusSchema = registry.register(
  'RiderDeletionRequestStatus',
  z
    .enum(['pending', 'approved', 'rejected', 'cancelled'])
    .openapi({ description: 'Where a rider deletion request stands.' }),
);
export type RiderDeletionRequestStatus = z.infer<typeof RiderDeletionRequestStatusSchema>;

export const CreateRiderDeletionRequestBodySchema = registry.register(
  'CreateRiderDeletionRequestBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .openapi({
          description:
            'Why the rider wants the account deleted. Optional, at most ' +
            '500 characters, shown to the reviewing admin.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Ask an admin to delete the rider account. An empty body is a ' +
        'valid ask. Repeating the ask while one is pending returns the ' +
        'existing pending request (idempotent) instead of creating a ' +
        'second one or erroring.',
      additionalProperties: false,
    }),
);
export type CreateRiderDeletionRequestBody = z.infer<typeof CreateRiderDeletionRequestBodySchema>;

export const RiderDeletionRequestCreatedSchema = registry.register(
  'RiderDeletionRequestCreated',
  z
    .object({
      id: z.string().uuid(),
      status: z.literal('pending'),
      reason: z.string().nullable(),
      createdAt: z.string().datetime(),
    })
    .openapi({
      description:
        'The pending deletion request. On an idempotent repeat this is ' +
        'the request that already existed, unchanged.',
      additionalProperties: false,
    }),
);
export type RiderDeletionRequestCreated = z.infer<typeof RiderDeletionRequestCreatedSchema>;

export const RiderDeletionRequestSchema = registry.register(
  'RiderDeletionRequest',
  z
    .object({
      id: z.string().uuid(),
      status: RiderDeletionRequestStatusSchema,
      reason: z.string().nullable().describe('The reason the rider gave, or null.'),
      createdAt: z.string().datetime(),
      reviewedAt: z
        .string()
        .datetime()
        .nullable()
        .describe('When an admin decided, or the rider cancelled. Null while pending.'),
      reviewReason: z
        .string()
        .nullable()
        .describe('Why an admin rejected the request. Null otherwise.'),
    })
    .openapi({
      description: 'One rider deletion request, as the rider sees their own.',
      additionalProperties: false,
    }),
);
export type RiderDeletionRequest = z.infer<typeof RiderDeletionRequestSchema>;

export const RiderDeletionRequestStateSchema = registry.register(
  'RiderDeletionRequestState',
  z
    .object({
      request: RiderDeletionRequestSchema.nullable().describe(
        'The latest request, or null when the rider has never asked.',
      ),
    })
    .openapi({
      description: 'The rider’s latest deletion request, if any.',
      additionalProperties: false,
    }),
);
export type RiderDeletionRequestState = z.infer<typeof RiderDeletionRequestStateSchema>;

export const AdminRiderDeletionRequestListQuerySchema = registry.register(
  'AdminRiderDeletionRequestListQuery',
  z
    .object({
      status: RiderDeletionRequestStatusSchema.optional().openapi({
        description: 'Only requests in this status. Omit for every status.',
      }),
    })
    .strict()
    .openapi({
      description:
        'Admin deletion-request queue query. Newest first, at most 100 ' +
        'requests — a support queue worked by hand, not an export.',
      additionalProperties: false,
    }),
);
export type AdminRiderDeletionRequestListQuery = z.infer<
  typeof AdminRiderDeletionRequestListQuerySchema
>;

export const AdminRiderDeletionRequestItemSchema = registry.register(
  'AdminRiderDeletionRequestItem',
  z
    .object({
      id: z.string().uuid(),
      riderUserId: z.string().uuid(),
      riderName: z
        .string()
        .describe('The rider’s name. "Deleted user" once an approval has anonymised them.'),
      phoneMasked: z.string().describe('Masked to the last four digits, like the admin user list.'),
      reason: z.string().nullable(),
      status: RiderDeletionRequestStatusSchema,
      createdAt: z.string().datetime(),
      reviewedAt: z.string().datetime().nullable(),
      reviewReason: z.string().nullable(),
      blockers: z
        .array(z.enum(ANONYMISATION_BLOCKERS))
        .describe(
          'What currently blocks APPROVING this request, computed live. ' +
            'Approval is stage 1 (temporary delete), so only working ' +
            'blockers count: `rider_online` (online or busy), ' +
            '`active_delivery`, `reserved_package`. Remaining COD, ' +
            'unpaid earnings or an open payout do not block approval. ' +
            'Empty means approval would succeed right now. Always empty ' +
            'for a decided or cancelled request.',
        ),
      permanentBlockers: z
        .array(z.enum(ANONYMISATION_BLOCKERS))
        .describe(
          'What would block PERMANENT delete (stage 2, from the ' +
            'Temporary Deleted section) right now: the full set, ' +
            'including `cod_outstanding`, `unpaid_earnings` and ' +
            '`open_payout`. Always empty for a decided or cancelled ' +
            'request.',
        ),
    })
    .openapi({
      description: 'One rider deletion request in the admin queue, with live blockers.',
      additionalProperties: false,
    }),
);
export type AdminRiderDeletionRequestItem = z.infer<typeof AdminRiderDeletionRequestItemSchema>;

export const AdminRiderDeletionRequestListResponseSchema = registry.register(
  'AdminRiderDeletionRequestListResponse',
  z
    .object({
      items: z.array(AdminRiderDeletionRequestItemSchema),
    })
    .openapi({
      description: 'The deletion-request queue, newest first.',
      additionalProperties: false,
    }),
);
export type AdminRiderDeletionRequestListResponse = z.infer<
  typeof AdminRiderDeletionRequestListResponseSchema
>;

export const RejectRiderDeletionRequestBodySchema = registry.register(
  'RejectRiderDeletionRequestBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the request is rejected. Required, shown to the rider, ' +
            'and recorded in the audit log.',
        }),
    })
    .strict()
    .openapi({
      description: 'Reject a rider deletion request, with the reason the rider sees.',
      additionalProperties: false,
    }),
);
export type RejectRiderDeletionRequestBody = z.infer<typeof RejectRiderDeletionRequestBodySchema>;

export const AdminRiderDeletionRequestDecisionSchema = registry.register(
  'AdminRiderDeletionRequestDecision',
  z
    .object({
      id: z.string().uuid().describe('The deletion request id.'),
      riderUserId: z.string().uuid(),
      status: z.enum(['approved', 'rejected']),
      reviewedAt: z.string().datetime(),
      reviewReason: z.string().nullable().describe('The rejection reason, or null on approval.'),
      temporaryDeletedAt: z
        .string()
        .datetime()
        .nullable()
        .describe(
          'On approval, when the rider entered temporary-deleted ' +
            '(stage 1). Null on rejection.',
        ),
    })
    .openapi({
      description:
        'The decided request. Approval moves the rider to ' +
        'temporary-deleted (suspended, forced offline, sessions ' +
        'revoked, login blocked) — it does NOT permanently erase ' +
        'them. Permanent delete is a separate admin step from the ' +
        'Temporary Deleted section, once COD/work/money is clear.',
      additionalProperties: false,
    }),
);
export type AdminRiderDeletionRequestDecision = z.infer<
  typeof AdminRiderDeletionRequestDecisionSchema
>;

/**
 * Two-stage rider deletion, admin side (0035): temporary delete
 * (trash), restore, and permanent delete only from trash.
 */

const adminReasonSchema = (what: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .openapi({
      description:
        `Why ${what}. Optional — a default decision note is recorded ` +
        'when omitted — and kept in the audit log when given.',
    });

export const AdminTemporaryDeleteBodySchema = registry.register(
  'AdminTemporaryDeleteBody',
  z
    .object({ reason: adminReasonSchema('the rider is being temporary-deleted') })
    .strict()
    .openapi({
      description:
        'Move a rider to temporary-deleted (stage 1). Refused with 409 ' +
        '`ACCOUNT_ANONYMISATION_BLOCKED` while the rider is working ' +
        '(`rider_online`, `active_delivery`, `reserved_package`); ' +
        'remaining COD/unpaid earnings/open payout do not block this stage.',
      additionalProperties: false,
    }),
);
export type AdminTemporaryDeleteBody = z.infer<typeof AdminTemporaryDeleteBodySchema>;

export const AdminTemporaryDeleteResponseSchema = registry.register(
  'AdminTemporaryDeleteResponse',
  z
    .object({
      id: z.string().uuid().describe('The rider user id.'),
      role: z.literal('rider'),
      status: z.literal('suspended'),
      temporaryDeletedAt: z.string().datetime(),
      temporaryDeletedReason: z.string(),
    })
    .openapi({
      description:
        'The rider in temporary-deleted: suspended, forced offline, ' +
        'sessions revoked, login/refresh blocked, nothing erased. ' +
        'Restore or permanently delete from the Temporary Deleted section.',
      additionalProperties: false,
    }),
);
export type AdminTemporaryDeleteResponse = z.infer<typeof AdminTemporaryDeleteResponseSchema>;

export const AdminRestoreTemporaryDeleteBodySchema = registry.register(
  'AdminRestoreTemporaryDeleteBody',
  z
    .object({ reason: adminReasonSchema('the rider is being restored') })
    .strict()
    .openapi({
      description:
        'Restore a temporary-deleted rider: account active again, ' +
        'rider stays offline until they go online themselves, old ' +
        'sessions stay revoked (fresh login required).',
      additionalProperties: false,
    }),
);
export type AdminRestoreTemporaryDeleteBody = z.infer<typeof AdminRestoreTemporaryDeleteBodySchema>;

export const AdminRestoreTemporaryDeleteResponseSchema = registry.register(
  'AdminRestoreTemporaryDeleteResponse',
  z
    .object({
      id: z.string().uuid().describe('The rider user id.'),
      role: z.literal('rider'),
      status: z.literal('active'),
    })
    .openapi({
      description: 'The restored rider account.',
      additionalProperties: false,
    }),
);
export type AdminRestoreTemporaryDeleteResponse = z.infer<
  typeof AdminRestoreTemporaryDeleteResponseSchema
>;

export const AdminPermanentDeleteBodySchema = registry.register(
  'AdminPermanentDeleteBody',
  z
    .object({ reason: adminReasonSchema('the rider is being permanently deleted') })
    .strict()
    .openapi({
      description:
        'Permanently delete a rider (stage 2). Only from ' +
        'temporary-deleted — an active rider answers 409 ' +
        '`ACCOUNT_STATUS_CONFLICT`. Blocked with 409 ' +
        '`ACCOUNT_ANONYMISATION_BLOCKED` naming every blocker while ' +
        'COD, work or money is open (`cod_outstanding`, ' +
        '`rider_online`, `active_delivery`, `reserved_package`, ' +
        '`unpaid_earnings`, `open_payout`, …).',
      additionalProperties: false,
    }),
);
export type AdminPermanentDeleteBody = z.infer<typeof AdminPermanentDeleteBodySchema>;

export const TemporaryDeletedRiderItemSchema = registry.register(
  'TemporaryDeletedRiderItem',
  z
    .object({
      id: z.string().uuid().describe('The rider user id.'),
      riderName: z.string(),
      phoneMasked: z.string().describe('Masked to the last four digits.'),
      temporaryDeletedAt: z.string().datetime(),
      temporaryDeletedBy: z.string().uuid().describe('The admin who temporary-deleted them.'),
      temporaryDeletedReason: z.string(),
      reason: z.string().describe('Alias of `temporaryDeletedReason`, for list renderers.'),
      blockers: z
        .array(z.enum(ANONYMISATION_BLOCKERS))
        .describe(
          'What currently blocks PERMANENT delete, computed live. ' +
            'Empty means permanent delete would succeed right now.',
        ),
    })
    .openapi({
      description: 'One rider in the Temporary Deleted section, with live permanent blockers.',
      additionalProperties: false,
    }),
);
export type TemporaryDeletedRiderItem = z.infer<typeof TemporaryDeletedRiderItemSchema>;

export const TemporaryDeletedRiderListResponseSchema = registry.register(
  'TemporaryDeletedRiderListResponse',
  z.object({ items: z.array(TemporaryDeletedRiderItemSchema) }).openapi({
    description: 'The Temporary Deleted section, newest first (at most 100).',
    additionalProperties: false,
  }),
);
export type TemporaryDeletedRiderListResponse = z.infer<
  typeof TemporaryDeletedRiderListResponseSchema
>;
