import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import { phoneSchema } from '../../auth/phone.schema.js';
import { registry, z } from '../registry.js';
import { slugSchema } from './common.schema.js';
import { defaultImageField } from './default-images.schema.js';

/**
 * Store lifecycle + staff schemas (T3.03).
 *
 * These objects are both the runtime validation and the published document
 * (ADR 0005). Field lengths mirror the `stores` columns in migration
 * `0001`, so a value the API accepts is a value the database can store.
 * Money and commission cross the wire as decimal strings (roadmap §3
 * rule 10) — `pg` returns NUMERIC as a string and it stays one.
 *
 * Required on create is exactly what the schema requires: both names
 * (bilingual by construction, rule 6 — a missing Nepali name is rejected,
 * never copied from English), phone, address text and the pin.
 * `status`, `isOpen`, `commissionRate` and the rating fields are not
 * create inputs: a store starts `pending` and closed, commission is
 * copied from `platform_settings.default_store_commission_pct`, and only
 * an admin may later change it (PATCH).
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
 * A NUMERIC(12,2) money amount as a string: up to ten integer digits and
 * at most two decimals, never negative, never a float.
 */
export const moneySchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) {
      ctx.addIssue({ code: 'custom', params: { rule: 'money_format' } });
    }
  })
  .openapi({ description: 'Money amount in NPR as a decimal string, e.g. "500.00".' });

/** A NUMERIC(5,2) percentage as a string, 0–100. */
const commissionSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(value) || Number(value) > 100) {
      ctx.addIssue({ code: 'custom', params: { rule: 'commission_range' } });
    }
  })
  .openapi({ description: 'Commission percentage as a decimal string, 0–100. Admin only.' });

/** A confirmed upload's fileKey, as returned by `POST /me/uploads` (T3.02). */
const fileKeySchema = (purpose: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .openapi({
      description:
        `fileKey of the caller's own confirmed \`${purpose}\` upload. ` +
        "Another user's, an unconfirmed or a wrong-purpose key is 422. " +
        '`null` clears the image on PATCH.',
    });

const emailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .nullable()
  .optional()
  .openapi({ description: 'Store contact email. `null` clears it.' });

const wardNoSchema = z
  .number()
  .int()
  .min(1)
  .max(35)
  .nullable()
  .optional()
  .openapi({ description: 'Ward number, 1–35. `null` clears it.' });

const storeFields = {
  nameEn: z.string().trim().min(1).max(255),
  nameNe: z.string().trim().min(1).max(255),
  slug: slugSchema.optional(),
  descriptionEn: optionalText(2000),
  descriptionNe: optionalText(2000),
  phone: phoneSchema.openapi({
    description: 'Store phone, a Nepali mobile in any accepted spelling; stored as E.164.',
    example: '+9779812345678',
  }),
  email: emailSchema,
  addressText: z.string().trim().min(1).max(500),
  addressTextNe: optionalText(500),
  district: optionalText(100),
  municipality: optionalText(150),
  wardNo: wardNoSchema,
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  logoFileKey: fileKeySchema('store_logo'),
  bannerFileKey: fileKeySchema('store_banner'),
  logoDefaultImage: defaultImageField('store'),
  bannerDefaultImage: defaultImageField('store'),
  registrationNumber: optionalText(50),
  minOrderAmount: moneySchema.optional(),
  freeDeliveryAbove: moneySchema.nullable().optional(),
  maxDeliveryDistanceM: z
    .number()
    .int()
    .min(100)
    .max(100_000)
    .optional()
    .openapi({ description: 'Delivery radius in metres (default 5000).' }),
  avgPrepMinutes: z
    .number()
    .int()
    .min(1)
    .max(480)
    .optional()
    .openapi({ description: 'Average preparation time in minutes (default 20).' }),
};

export const CreateStoreBodySchema = registry.register(
  'CreateStoreBody',
  z
    .object(storeFields)
    .strict()
    .openapi({
      description:
        'Register a store. It starts `pending` and closed; an admin approves it ' +
        '(T3.10) before it can open. Commission is copied from the platform default.',
      additionalProperties: false,
    }),
);
export type CreateStoreBody = z.infer<typeof CreateStoreBodySchema>;

export const UpdateStoreBodySchema = registry.register(
  'UpdateStoreBody',
  z
    .object({
      ...storeFields,
      nameEn: storeFields.nameEn.optional(),
      nameNe: storeFields.nameNe.optional(),
      phone: storeFields.phone.optional(),
      addressText: storeFields.addressText.optional(),
      latitude: latitudeSchema.optional(),
      longitude: longitudeSchema.optional(),
      commissionRate: commissionSchema.optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
      // A pin is a pair, as on addresses: one coordinate would silently
      // move the store along one axis.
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
        'Partial store update (owner or admin; staff are read-only). At least one ' +
        'field is required; `latitude` and `longitude` move together. The slug ' +
        'may change only while the store is `pending` (an admin may always change ' +
        'it); `commissionRate` is admin-only. Optional fields accept `null` to clear.',
      additionalProperties: false,
    }),
);
export type UpdateStoreBody = z.infer<typeof UpdateStoreBodySchema>;

/** The caller's relationship to a store, for console rendering. */
export const StoreMyRoleSchema = registry.register(
  'StoreMyRole',
  z
    .enum(['owner', 'manager', 'staff', 'admin'])
    .openapi({ description: 'How the caller relates to this store.' }),
);
export type StoreMyRole = z.infer<typeof StoreMyRoleSchema>;

export const StoreResponseSchema = registry.register(
  'StoreResponse',
  z
    .object({
      id: z.string().uuid(),
      ownerId: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      slug: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionNe: z.string().nullable(),
      phone: z.string().describe('Normalized to E.164.'),
      email: z.string().nullable(),
      addressText: z.string(),
      addressTextNe: z.string().nullable(),
      district: z.string().nullable(),
      municipality: z.string().nullable(),
      wardNo: z.number().int().nullable(),
      latitude: z.number(),
      longitude: z.number(),
      logoFileKey: z
        .string()
        .nullable()
        .describe('Storage key of the attached logo upload, when one is attached.'),
      logoUrl: z.string().nullable().describe('Public URL of the logo, when one is set.'),
      bannerFileKey: z.string().nullable(),
      bannerUrl: z.string().nullable().describe('Public URL of the banner, when one is set.'),
      logoDefaultImage: z
        .string()
        .nullable()
        .describe('System default-image slug for the logo, when it is a system default.'),
      bannerDefaultImage: z
        .string()
        .nullable()
        .describe('System default-image slug for the banner, when it is a system default.'),
      registrationNumber: z.string().nullable(),
      status: z.enum(['pending', 'approved', 'suspended', 'closed']),
      approvedBy: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'Admin who last approved/reinstated/reopened the store; null while never approved.',
        ),
      approvedAt: z
        .string()
        .nullable()
        .describe('ISO 8601 timestamp of that approval; null while never approved.'),
      isOpen: z.boolean(),
      minOrderAmount: z.string().describe('Decimal string, NPR.'),
      freeDeliveryAbove: z.string().nullable().describe('Decimal string, NPR.'),
      maxDeliveryDistanceM: z.number().int(),
      avgPrepMinutes: z.number().int(),
      timezone: z.string(),
      commissionRate: z.string().describe('Decimal string percentage.'),
      ratingAvg: z.string().describe('Decimal string, 0–5.'),
      ratingCount: z.number().int(),
      myRole: StoreMyRoleSchema,
      createdAt: z.string().describe('ISO 8601 timestamp.'),
      updatedAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description:
        'One store as its owner, staff or an admin sees it. The public store ' +
        'profile is discovery by slug (T4.01); this shape is not public.',
      additionalProperties: false,
    }),
);
export type StoreResponse = z.infer<typeof StoreResponseSchema>;

export const StoreListResponseSchema = registry.register(
  'StoreListResponse',
  z
    .array(StoreResponseSchema)
    .openapi({ description: 'Stores the caller owns or staffs, newest first.' }),
);
export type StoreListResponse = z.infer<typeof StoreListResponseSchema>;

export const CreateStoreStaffBodySchema = registry.register(
  'CreateStoreStaffBody',
  z
    .object({
      phone: phoneSchema.openapi({
        description:
          'The staff member’s Nepali mobile, in any accepted spelling; stored as E.164. ' +
          'This is their console login identifier.',
        example: '+9779812345678',
      }),
      fullName: z.string().trim().min(1).max(255),
      role: z.enum(['manager', 'staff']).openapi({
        description:
          'Store-level role. Managers may view the staff list; neither may manage staff.',
      }),
    })
    .strict()
    .openapi({
      description:
        'Provision a staff member (owner only). Creates a `store_staff` account with ' +
        'no password when the phone is new — first login is the existing ' +
        '`reset_password` OTP flow, then console password login. An existing ' +
        '`store_staff` account is reused (and may staff several stores); a phone ' +
        'belonging to another role is 409 `ROLE_MISMATCH`.',
      additionalProperties: false,
    }),
);
export type CreateStoreStaffBody = z.infer<typeof CreateStoreStaffBodySchema>;

export const UpdateStoreStaffBodySchema = registry.register(
  'UpdateStoreStaffBody',
  z
    .object({ role: z.enum(['manager', 'staff']) })
    .strict()
    .openapi({ description: 'Change a staff member’s store-level role (owner only).' }),
);
export type UpdateStoreStaffBody = z.infer<typeof UpdateStoreStaffBodySchema>;

export const StoreStaffResponseSchema = registry.register(
  'StoreStaffResponse',
  z
    .object({
      userId: z.string().uuid(),
      fullName: z.string(),
      phone: z.string().describe('E.164. Shown to the owner/manager who provisioned them.'),
      role: z.enum(['manager', 'staff']),
      userStatus: z.enum(['pending_verification', 'active', 'suspended', 'deleted']),
      userCreated: z
        .boolean()
        .optional()
        .describe('On create only: true when a new account was provisioned, false on reuse.'),
      createdAt: z.string().describe('ISO 8601 timestamp the staff row was created.'),
    })
    .openapi({ description: 'One staff member of a store.', additionalProperties: false }),
);
export type StoreStaffResponse = z.infer<typeof StoreStaffResponseSchema>;

export const StoreStaffListResponseSchema = registry.register(
  'StoreStaffListResponse',
  z.array(StoreStaffResponseSchema).openapi({ description: 'Staff of the store, oldest first.' }),
);
export type StoreStaffListResponse = z.infer<typeof StoreStaffListResponseSchema>;

// ---- admin store approval (T3.10) -------------------------------------------

/** The store status vocabulary, as the `store_status` enum spells it. */
export const StoreStatusSchema = registry.register(
  'StoreStatus',
  z
    .enum(['pending', 'approved', 'suspended', 'closed'])
    .openapi({ description: 'Store lifecycle status, decided by admins (T3.10).' }),
);
export type StoreStatus = z.infer<typeof StoreStatusSchema>;

export const AdminStoreListQuerySchema = registry.register(
  'AdminStoreListQuery',
  z
    .object({
      status: StoreStatusSchema.optional().openapi({
        description:
          'Only stores in this status. Omit for every live store; ' +
          '`status=pending` is the approval queue.',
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
        'Admin store list query. Pages are oldest first (`createdAt`, then ' +
        '`id`) — an approval queue is worked front to back. Soft-deleted ' +
        'stores never appear.',
      additionalProperties: false,
    }),
);
export type AdminStoreListQuery = z.infer<typeof AdminStoreListQuerySchema>;

/** The store owner as an admin reviewing the store sees them. */
export const AdminStoreOwnerSchema = registry.register(
  'AdminStoreOwner',
  z
    .object({
      id: z.string().uuid(),
      fullName: z.string(),
      phone: z.string().describe('E.164. Shown to admins so they can reach the owner.'),
      status: z.enum(['pending_verification', 'active', 'suspended', 'deleted']),
    })
    .openapi({ description: 'The store owner’s account facts.', additionalProperties: false }),
);
export type AdminStoreOwner = z.infer<typeof AdminStoreOwnerSchema>;

export const AdminStoreResponseSchema = registry.register(
  'AdminStoreResponse',
  StoreResponseSchema.extend({
    owner: AdminStoreOwnerSchema,
    productCount: z
      .number()
      .int()
      .describe('Live (not soft-deleted) products in the store’s catalog.'),
    staffCount: z.number().int().describe('Provisioned staff rows for the store.'),
  }).openapi({
    description:
      'One store as an admin sees it: the full store profile plus the owner ' +
      'and catalog/staff counts. `myRole` is `admin`.',
    additionalProperties: false,
  }),
);
export type AdminStoreResponse = z.infer<typeof AdminStoreResponseSchema>;

export const AdminStoreListResponseSchema = registry.register(
  'AdminStoreListResponse',
  z
    .object({
      items: z.array(AdminStoreResponseSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of stores, oldest first.',
      additionalProperties: false,
    }),
);
export type AdminStoreListResponse = z.infer<typeof AdminStoreListResponseSchema>;

const adminReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .openapi({
    description:
      'Why the change is being made. Recorded verbatim in the audit log, ' +
      'so it must not contain secrets.',
  });

export const ApproveStoreBodySchema = registry.register(
  'ApproveStoreBody',
  z
    .object({ reason: adminReasonSchema.optional() })
    .strict()
    .openapi({
      description:
        'Approve a `pending` store, reinstate a `suspended` one, or reopen a ' +
        '`closed` one. Sets `approvedBy`/`approvedAt` to the acting admin and ' +
        'now; the store stays closed (`isOpen` false) until the owner opens ' +
        'it. Approving an already-`approved` store is 409 ' +
        '`STORE_STATUS_CONFLICT`. The body may be empty; `reason` is optional ' +
        'here and recorded in the audit log when sent.',
      additionalProperties: false,
    }),
);
export type ApproveStoreBody = z.infer<typeof ApproveStoreBodySchema>;

export const SuspendStoreBodySchema = registry.register(
  'SuspendStoreBody',
  z
    .object({ reason: adminReasonSchema })
    .strict()
    .openapi({
      description:
        'Suspend an `approved` store, forcing `isOpen` false in the same ' +
        'statement. A suspended store disappears from public discovery, the ' +
        'shelf and delivery quotes. Suspending from any other status is 409 ' +
        '`STORE_STATUS_CONFLICT` (a pending application is closed, not ' +
        'suspended). `reason` is required.',
      additionalProperties: false,
    }),
);
export type SuspendStoreBody = z.infer<typeof SuspendStoreBodySchema>;

export const CloseStoreBodySchema = registry.register(
  'CloseStoreBody',
  z
    .object({ reason: adminReasonSchema })
    .strict()
    .openapi({
      description:
        'Close a `pending` (rejected application), `approved` or `suspended` ' +
        'store, forcing `isOpen` false in the same statement. Closing is not ' +
        'deletion: the row, catalog and history remain, and an admin may ' +
        'reopen with approve. Closing a `closed` store is 409 ' +
        '`STORE_STATUS_CONFLICT`. `reason` is required.',
      additionalProperties: false,
    }),
);
export type CloseStoreBody = z.infer<typeof CloseStoreBodySchema>;

export const UpdateStoreCommissionBodySchema = registry.register(
  'UpdateStoreCommissionBody',
  z
    .object({ commissionRate: commissionSchema })
    .strict()
    .openapi({
      description:
        'Set the store’s commission percentage (decimal string, 0–100, the ' +
        'column CHECK). Allowed in any status, so a rate can be agreed ' +
        'before approval. A changed rate is audited by the DB trigger ' +
        '(`stores.update`); sending the current rate is a no-op success.',
      additionalProperties: false,
    }),
);
export type UpdateStoreCommissionBody = z.infer<typeof UpdateStoreCommissionBodySchema>;
