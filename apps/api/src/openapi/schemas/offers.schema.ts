import {
  APPROVAL_STATUSES,
  DISCOUNT_TYPES,
  OFFER_FUNDERS,
  OFFER_SCOPES,
  OFFER_TARGETS,
} from '@etarkari/shared/enums';
import { MONEY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { OfferSummarySchema } from './catalog.schema.js';

/**
 * Offer schemas (T4.06): owner/manager CRUD under
 * `/stores/:id/offers`, admin platform CRUD + approve/reject under
 * `/admin/offers`, and the public list at the store path.
 *
 * Decisions where the roadmap was silent (phase4-notes §6):
 *
 *   - **One GET, two audiences, explicit widening.** `GET
 *     /stores/:id/offers` is public (approved, active, in-window,
 *     not total-exhausted offers of an approved store, platform
 *     offers included — the catalog summary extended). The
 *     management list is the same path with `management=true`,
 *     which requires a signed-in caller with store access (owner,
 *     staff or admin; anonymous 401, anyone else the ownership
 *     404) and answers the full management shape in every approval
 *     state. The flag is explicit — like the shelf's
 *     `includeInactive` — so an owner previewing the shopper view
 *     and a cache never guess which shape a caller got.
 *   - **Wire names follow the columns and the catalog summary**
 *     (`fixed_amount`, `discountValue`, `maxDiscountAmount`,
 *     `minOrderAmount`, `usageLimitTotal`/`usageLimitPerUser`),
 *     not new synonyms. Money/percent are decimal strings.
 *   - **`code: null` is an auto-applied sale** everywhere; a code
 *     is trimmed and upper-cased (`fest50` is stored `FEST50`) and
 *     is globally unique (`uq_offer_code` on `upper(code)`), so a
 *     taken code is 409 `COUPON_CODE_TAKEN` even on another store
 *     and even after the other offer is deactivated.
 *   - **Targets are one kind.** `targets: []` (or omitted) is
 *     `all_products`; all-product targets are `products`,
 *     all-category targets are `categories` (subtree included at
 *     quote time). Mixing kinds is 422: `applies_to` is a single
 *     enum and the discount service judges one kind, so a mixed
 *     list could not mean what it says. `appliesTo` is derived,
 *     never accepted from the client.
 *   - **`fundedBy` is not the store's to choose.** Store offers
 *     are always `store`-funded (sending `platform` is 422);
 *     platform offers default to `platform`-funded and an admin
 *     may explicitly choose `store`.
 *   - **DELETE deactivates** and returns the offer; the row and
 *     its redemptions stay. Reactivation is PATCH `isActive:
 *     true` (which, alone, never re-pends an approved offer).
 */

export const MAX_OFFER_TARGETS = 100;

const titleSchema = z.string().trim().min(1).max(150);
const descriptionSchema = z.string().trim().min(1).max(2000).nullable().optional();

const codeSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  .nullable()
  .optional()
  .openapi({
    description:
      'Coupon code, 3–40 letters/digits/`-`/`_`, stored upper-cased. ' +
      'Globally unique across every offer (409 `COUPON_CODE_TAKEN`); ' +
      '`null`/omitted is an auto-applied sale with no code to present.',
    example: 'FEST50',
  });

const moneySchema = (description: string, example: string) =>
  z.string().regex(MONEY_STRING).openapi({ description, example });

const timestampSchema = (description: string) =>
  z
    .string()
    .datetime({ offset: true })
    .openapi({ description, example: '2026-12-20T00:00:00.000Z' });

export const OfferTargetInputSchema = registry.register(
  'OfferTargetInput',
  z
    .object({
      type: z
        .enum(['product', 'category'])
        .describe('What the target names. One offer targets one kind only.'),
      id: z.string().uuid().describe('The product or category id.'),
    })
    .strict()
    .openapi({
      description:
        'One offer target. A store offer may target only its own ' +
        "store's products (another store's is 422); categories are " +
        'the global taxonomy and cover their subtree. A platform ' +
        'offer may target any product or category.',
      additionalProperties: false,
    }),
);
export type OfferTargetInput = z.infer<typeof OfferTargetInputSchema>;

const targetsSchema = z
  .array(OfferTargetInputSchema)
  .max(MAX_OFFER_TARGETS)
  .optional()
  .openapi({
    description:
      `Targeted products or categories, at most ${MAX_OFFER_TARGETS}, ` +
      'one kind only, no duplicates. Empty/omitted covers every ' +
      'product. On PATCH the array replaces the targets wholesale ' +
      '(`[]` back to all products); omitting it leaves them unchanged.',
  });

/** Fields create and PATCH share; PATCH makes every one optional. */
const offerFields = {
  code: codeSchema,
  titleEn: titleSchema,
  titleNe: titleSchema,
  descriptionEn: descriptionSchema,
  descriptionNe: descriptionSchema,
  discountType: z.enum(DISCOUNT_TYPES).openapi({
    description:
      '`percentage` (value is a percent), `fixed_amount` (value is ' +
      'NPR off the eligible subtotal) or `free_delivery` (the whole ' +
      'fee is waived; value must be `"0.00"`/omitted and ' +
      '`maxDiscountAmount` must be null — a cap cannot partially ' +
      'waive a fee, phase4-notes §5).',
    example: 'percentage',
  }),
  discountValue: moneySchema(
    'Decimal string: percent for `percentage` (above 0, at most ' +
      '100), NPR for `fixed_amount` (above 0), `"0.00"` for ' +
      '`free_delivery`. Required unless the type is `free_delivery`.',
    '10.00',
  ).optional(),
  maxDiscountAmount: moneySchema(
    'Cap on the computed discount, NPR decimal string above 0, or ' +
      '`null` for no cap. Refused with `free_delivery`.',
    '200.00',
  )
    .nullable()
    .optional(),
  minOrderAmount: moneySchema(
    'Whole-cart subtotal the offer needs, NPR decimal string. ' +
      'Default `"0.00"` (no minimum). Compared pre-discount, as ' +
      'placement compares it.',
    '500.00',
  ).optional(),
  startsAt: timestampSchema('ISO 8601 instant the offer starts applying (inclusive).'),
  endsAt: timestampSchema(
    'ISO 8601 instant the offer stops applying; must be after ' +
      '`startsAt`. Redemption is inclusive of this instant; the ' +
      'public list stops advertising at it.',
  ),
  usageLimitTotal: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .nullable()
    .optional()
    .openapi({
      description:
        'Total redemptions across all customers, or `null`/omitted ' +
        'for unlimited. May not be set below the already-used count.',
      example: 100,
    }),
  usageLimitPerUser: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .nullable()
    .optional()
    .openapi({
      description:
        'Redemptions per customer. Default 1 (the column default); ' +
        'explicit `null` is unlimited. May not exceed ' +
        '`usageLimitTotal` when both are set.',
      example: 1,
    }),
  firstOrderOnly: z
    .boolean()
    .optional()
    .openapi({ description: 'Only a customer’s first order qualifies. Default false.' }),
  isActive: z
    .boolean()
    .optional()
    .openapi({
      description:
        'Default true. An inactive offer is invisible publicly and ' +
        'unredeemable; DELETE deactivates, PATCH `true` reactivates.',
    }),
  fundedBy: z
    .enum(OFFER_FUNDERS)
    .optional()
    .openapi({
      description:
        'Who funds the discount. Store offers are always `store` ' +
        '(sending `platform` is 422); platform offers default to ' +
        '`platform` and an admin may choose `store`.',
    }),
  targets: targetsSchema,
};

export const CreateOfferBodySchema = registry.register(
  'CreateOfferBody',
  z
    .object({ ...offerFields })
    .strict()
    .openapi({
      description:
        'Create an offer. Under `/stores/:id/offers` it is a store ' +
        'offer and always starts `pending` approval (invisible ' +
        'publicly and unredeemable until an admin approves); under ' +
        '`/admin/offers` it is a platform offer and starts ' +
        '`approved`. Both titles are required.',
      additionalProperties: false,
    }),
);
export type CreateOfferBody = z.infer<typeof CreateOfferBodySchema>;

export const UpdateOfferBodySchema = registry.register(
  'UpdateOfferBody',
  z
    .object({
      code: offerFields.code,
      titleEn: offerFields.titleEn.optional(),
      titleNe: offerFields.titleNe.optional(),
      descriptionEn: offerFields.descriptionEn,
      descriptionNe: offerFields.descriptionNe,
      discountType: offerFields.discountType.optional(),
      discountValue: offerFields.discountValue,
      maxDiscountAmount: offerFields.maxDiscountAmount,
      minOrderAmount: offerFields.minOrderAmount,
      startsAt: offerFields.startsAt.optional(),
      endsAt: offerFields.endsAt.optional(),
      usageLimitTotal: offerFields.usageLimitTotal,
      usageLimitPerUser: offerFields.usageLimitPerUser,
      firstOrderOnly: offerFields.firstOrderOnly,
      isActive: offerFields.isActive,
      fundedBy: offerFields.fundedBy,
      targets: offerFields.targets,
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial offer update; at least one field is required and ' +
        'the merged state must satisfy every create rule (so ' +
        'switching to `free_delivery` also sends ' +
        '`discountValue: "0.00"` and `maxDiscountAmount: null`). A ' +
        'material change to a store offer — anything except an ' +
        '`isActive`-only toggle, and except a no-op — returns it ' +
        'to `pending` approval (a `rejected` offer resubmits the ' +
        'same way); platform offers stay `approved`.',
      additionalProperties: false,
    }),
);
export type UpdateOfferBody = z.infer<typeof UpdateOfferBodySchema>;

const reasonSchema = z.string().trim().min(1).max(500).optional().openapi({
  description:
    'Optional decision reason, recorded in the audit log (`offer.approve`/`offer.reject`).',
});

export const OfferDecisionBodySchema = registry.register(
  'OfferDecisionBody',
  z
    .object({ reason: reasonSchema })
    .strict()
    .openapi({
      description:
        'Approve or reject a store offer (admin only). The body may ' +
        'be empty; `reason` is optional and audited when sent. ' +
        'Approve is allowed from `pending`/`rejected`, reject from ' +
        '`pending`/`approved`; anything else — platform offers ' +
        'included — is 409 `OFFER_STATUS_CONFLICT`.',
      additionalProperties: false,
    }),
);
export type OfferDecisionBody = z.infer<typeof OfferDecisionBodySchema>;

const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one. Restart the ' +
      'walk when the audience or filters change.',
  });

const limitSchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

export const StoreOfferListQuerySchema = registry.register(
  'StoreOfferListQuery',
  z
    .object({
      management: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .openapi({
          description:
            'Management view: every offer of this store in every ' +
            'approval state, full shape, newest first. Requires a ' +
            'signed-in caller with store access (owner, staff or ' +
            'admin); anonymous is 401, anyone else 404. Omit/false ' +
            'is the public list (approved, active, in-window, ' +
            'soonest-ending first, platform offers included).',
        }),
      approval: z
        .enum(APPROVAL_STATUSES)
        .optional()
        .openapi({ description: 'Management view only: only this approval state.' }),
      cursor: cursorSchema,
      limit: limitSchema,
    })
    .strict()
    .openapi({
      description: 'Store offer list query (public, or management with the flag).',
      additionalProperties: false,
    }),
);
export type StoreOfferListQuery = z.infer<typeof StoreOfferListQuerySchema>;

export const AdminOfferListQuerySchema = registry.register(
  'AdminOfferListQuery',
  z
    .object({
      scope: z.enum(OFFER_SCOPES).optional().openapi({ description: 'Only this scope.' }),
      approval: z
        .enum(APPROVAL_STATUSES)
        .optional()
        .openapi({ description: 'Only this approval state (`pending` is the approval queue).' }),
      status: z
        .enum(APPROVAL_STATUSES)
        .optional()
        .openapi({
          description:
            'Alias of `approval`, so every admin queue list filters by ' +
            '`status` (T7.04). Sending both with different values is a 422.',
        }),
      storeId: z.string().uuid().optional().openapi({ description: 'Only this store’s offers.' }),
      order: z
        .enum(['newest', 'oldest'])
        .optional()
        .openapi({
          description:
            'Page order by creation. Default `newest` (the original list); ' +
            '`oldest` works the approval queue front to back like every ' +
            'other admin queue. Restart the cursor walk when it changes.',
        }),
      cursor: cursorSchema,
      limit: limitSchema,
    })
    .strict()
    .superRefine((query, ctx) => {
      if (
        query.approval !== undefined &&
        query.status !== undefined &&
        query.approval !== query.status
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['status'],
          params: { rule: 'status_approval_conflict' },
        });
      }
    })
    .openapi({
      description:
        'Admin offer list query: every scope, keyset-paginated, newest ' +
        'first unless `order=oldest` (the approval-queue walk).',
      additionalProperties: false,
    }),
);
export type AdminOfferListQuery = z.infer<typeof AdminOfferListQuerySchema>;

/** One target as management and public views render it. */
export const OfferTargetSchema = registry.register(
  'OfferTarget',
  z
    .object({
      type: z.enum(['product', 'category']),
      id: z.string().uuid(),
    })
    .openapi({ description: 'One targeted product or category.', additionalProperties: false }),
);
export type OfferTarget = z.infer<typeof OfferTargetSchema>;

/**
 * The public offer: the catalog summary (T4.02) extended with the
 * description, the start instant, the targets and an explicit
 * `autoApplied` beside `code: null`, so a client renders the
 * code/auto distinction without re-deriving it.
 */
export const PublicOfferSchema = registry.register(
  'PublicOffer',
  OfferSummarySchema.extend({
    descriptionEn: z.string().nullable(),
    descriptionNe: z.string().nullable(),
    startsAt: z.string().describe('ISO 8601 timestamp the offer started applying.'),
    autoApplied: z
      .boolean()
      .describe('True when `code` is null: the sale applies without a code at checkout.'),
    targets: z
      .array(OfferTargetSchema)
      .describe('Targeted products/categories; empty when `appliesTo` is `all_products`.'),
  }).openapi({
    description:
      'An approved, active, in-window offer a shopper can use at ' +
      'this store (its own, plus platform offers). Summary only — ' +
      'minimum-order, first-order and per-user eligibility are ' +
      'quote-time verdicts.',
    additionalProperties: false,
  }),
);
export type PublicOffer = z.infer<typeof PublicOfferSchema>;

/**
 * The public offer page (T8.04): one approved, active, in-window
 * offer addressed by id — banner `offer` targets are UUIDs and had
 * no landing. `store` names the selling store for a store offer
 * (slug for the canonical storefront link); platform offers carry
 * `null` and apply everywhere. Anything not currently redeemable
 * in principle (pending/rejected, inactive, out of window,
 * total-exhausted, or a store offer of a non-approved store) is
 * the same 404 as missing.
 */
export const PublicOfferDetailSchema = registry.register(
  'PublicOfferDetail',
  PublicOfferSchema.extend({
    store: z
      .object({
        id: z.string().uuid(),
        slug: z.string(),
        nameEn: z.string(),
        nameNe: z.string(),
        openNow: z.boolean().describe('Open at this moment: switched on and inside today’s hours.'),
      })
      .nullable()
      .describe('The selling store for a store offer; null for a platform offer.'),
  }).openapi({
    description:
      'One approved, active, in-window offer by id, with its store summary ' +
      'when store-scoped. Summary only — eligibility is a quote-time verdict.',
    additionalProperties: false,
  }),
);
export type PublicOfferDetail = z.infer<typeof PublicOfferDetailSchema>;

/** The full management offer (owner/manager/staff/admin views). */
export const OfferResponseSchema = registry.register(
  'OfferResponse',
  z
    .object({
      id: z.string().uuid(),
      scope: z.enum(OFFER_SCOPES),
      storeId: z.string().uuid().nullable().describe('Null for platform offers.'),
      createdBy: z
        .string()
        .uuid()
        .describe(
          'The creator of record. A manager-created store offer ' +
            'records the store owner (the DB guard admits only the ' +
            'owner or an admin as creator); the audit actor is the ' +
            'manager who actually acted.',
        ),
      fundedBy: z.enum(OFFER_FUNDERS),
      code: z
        .string()
        .nullable()
        .describe('Upper-cased coupon code, or null for an auto-applied sale.'),
      autoApplied: z.boolean().describe('True when `code` is null.'),
      titleEn: z.string(),
      titleNe: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionNe: z.string().nullable(),
      discountType: z.enum(DISCOUNT_TYPES),
      discountValue: z
        .string()
        .describe('Decimal string: percent, NPR, or `"0.00"` for free delivery.'),
      maxDiscountAmount: z.string().nullable(),
      minOrderAmount: z.string(),
      appliesTo: z.enum(OFFER_TARGETS).describe('Derived from `targets`; never client-set.'),
      targets: z.array(OfferTargetSchema),
      startsAt: z.string(),
      endsAt: z.string(),
      usageLimitTotal: z.number().int().nullable(),
      usageLimitPerUser: z.number().int().nullable(),
      usedCount: z.number().int().describe('Redemptions so far (released ones given back).'),
      firstOrderOnly: z.boolean(),
      approval: z.enum(APPROVAL_STATUSES),
      approvedBy: z.string().uuid().nullable(),
      isActive: z.boolean(),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .openapi({
      description: 'One offer as its managers see it, every state included.',
      additionalProperties: false,
    }),
);
export type OfferResponse = z.infer<typeof OfferResponseSchema>;

export const StoreOfferListResponseSchema = registry.register(
  'StoreOfferListResponse',
  z
    .object({
      items: z.array(z.union([PublicOfferSchema, OfferResponseSchema])),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description:
        'One keyset page of store offers. Items are `PublicOffer` ' +
        'in the public view and `OfferResponse` with ' +
        '`management=true` — the flag the client sent decides.',
      additionalProperties: false,
    }),
);
export type StoreOfferListResponse = z.infer<typeof StoreOfferListResponseSchema>;

export const AdminOfferListResponseSchema = registry.register(
  'AdminOfferListResponse',
  z
    .object({
      items: z.array(OfferResponseSchema),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description: 'One keyset page of offers (admin view), newest first.',
      additionalProperties: false,
    }),
);
export type AdminOfferListResponse = z.infer<typeof AdminOfferListResponseSchema>;
