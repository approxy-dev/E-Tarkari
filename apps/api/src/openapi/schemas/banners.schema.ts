import {
  BANNER_LINK_TYPES,
  BANNER_SORT_ORDER_MAX,
  BANNER_SORT_ORDER_MIN,
  BANNER_STATES,
  MAX_BANNER_LINK_URL_LENGTH,
  linkTargetProblem,
  windowProblem,
} from '../../modules/banners/banners.rules.js';
import { registry, z } from '../registry.js';

/**
 * Banner schemas (T7.03): admin CRUD under `/admin/banners` and
 * the public carousel at `GET /banners`.
 *
 * Decisions where the roadmap was silent (phase7-notes §3):
 *
 *   - Both titles are required on create (bilingual by
 *     construction); a missing Nepali title is rejected, never
 *     copied from English.
 *   - The image is required and named by upload id
 *     (`imageUploadId`): the caller's own confirmed `banner_image`
 *     upload (T3.02). `banners.image_url` is NOT NULL, so PATCH
 *     may replace the image but never clear it.
 *   - `linkType`/`linkTarget` are judged as a pair (see
 *     `banners.rules.ts`): `none` carries no target, entity types
 *     carry the target row's UUID (existence is checked in the
 *     writing transaction), `url` carries an https URL only.
 *   - The window bounds are independently nullable (open-ended is
 *     legitimate); a closed window must satisfy
 *     `chk_banner_dates`, judged here on create and on the merged
 *     row on PATCH.
 *   - `DELETE` removes the row and returns it as it was: banners
 *     are ephemeral marketing with no inbound references, and the
 *     `banner.delete` audit row keeps the record. Deactivating
 *     (`isActive: false`) is the reversible alternative.
 */

const titleSchema = z.string().trim().min(1).max(150);

const imageUploadIdSchema = z
  .string()
  .uuid()
  .openapi({
    description:
      "Id of the caller's own confirmed `banner_image` upload (T3.02). " +
      "Another user's, an unconfirmed or a wrong-purpose upload is 422 " +
      '(`not_owned_confirmed_upload`).',
  });

const linkTypeSchema = z.enum(BANNER_LINK_TYPES).openapi({
  description:
    'What tapping the banner opens: nothing (`none`, the default), a ' +
    '`product`/`category`/`store`/`offer` by id, or an external https ' +
    '`url`. Mirrors the `banners.link_type` CHECK.',
  example: 'category',
});

const linkTargetSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_BANNER_LINK_URL_LENGTH)
  .nullable()
  .optional()
  .openapi({
    description:
      'The link destination, judged with `linkType`: omitted/`null` for ' +
      '`none` (a target beside `none` is 422), the target row’s UUID for ' +
      'entity types (a missing target is 422 `link_target_not_found`), an ' +
      'https URL for `url` (anything else — `http:`, `javascript:`, ' +
      'credentials in the URL — is 422 `link_url_invalid`).',
  });

const sortOrderSchema = z
  .number()
  .int()
  .min(BANNER_SORT_ORDER_MIN)
  .max(BANNER_SORT_ORDER_MAX)
  .optional()
  .openapi({
    description:
      'Carousel order (then creation time, then `id`). Omit on create to ' +
      'append after the current banners. Negative values pin ahead of ' +
      'the default order.',
    example: 1,
  });

const windowBoundSchema = (description: string) =>
  z
    .string()
    .datetime({ offset: true })
    .nullable()
    .optional()
    .openapi({ description, example: '2026-12-20T00:00:00.000Z' });

const startsAtSchema = windowBoundSchema(
  'ISO 8601 instant the banner starts showing (inclusive), or ' +
    '`null`/omitted for no start bound. On PATCH, `null` clears the bound.',
);
const endsAtSchema = windowBoundSchema(
  'ISO 8601 instant the banner stops showing (exclusive), or ' +
    '`null`/omitted for no end bound. Must be after `startsAt` when both ' +
    'are set (422 `banner_window_invalid`). On PATCH, `null` clears the bound.',
);

const isActiveSchema = z
  .boolean()
  .optional()
  .openapi({
    description:
      'Default true. An inactive banner is absent from the public list ' +
      'whatever its window says, but visible to admins.',
  });

export const CreateBannerBodySchema = registry.register(
  'CreateBannerBody',
  z
    .object({
      titleEn: titleSchema,
      titleNe: titleSchema,
      imageUploadId: imageUploadIdSchema,
      linkType: linkTypeSchema.optional(),
      linkTarget: linkTargetSchema,
      sortOrder: sortOrderSchema,
      startsAt: startsAtSchema,
      endsAt: endsAtSchema,
      isActive: isActiveSchema,
    })
    .strict()
    .superRefine((body, ctx) => {
      const linkProblem = linkTargetProblem(body.linkType ?? 'none', body.linkTarget ?? null);
      if (linkProblem !== null) {
        ctx.addIssue({
          code: 'custom',
          path: [linkProblem.field],
          params: { rule: linkProblem.rule },
        });
      }
      const window = windowProblem(
        body.startsAt ? new Date(body.startsAt) : null,
        body.endsAt ? new Date(body.endsAt) : null,
      );
      if (window !== null) {
        ctx.addIssue({ code: 'custom', path: [window.field], params: { rule: window.rule } });
      }
    })
    .openapi({
      description:
        'Create a banner (admin only). Both titles and the image upload ' +
        'are required; the link pair and window are judged together.',
      additionalProperties: false,
    }),
);
export type CreateBannerBody = z.infer<typeof CreateBannerBodySchema>;

export const UpdateBannerBodySchema = registry.register(
  'UpdateBannerBody',
  z
    .object({
      titleEn: titleSchema.optional(),
      titleNe: titleSchema.optional(),
      imageUploadId: imageUploadIdSchema.optional(),
      linkType: linkTypeSchema.optional(),
      linkTarget: linkTargetSchema,
      sortOrder: sortOrderSchema,
      startsAt: startsAtSchema,
      endsAt: endsAtSchema,
      isActive: isActiveSchema,
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
        return;
      }
      // A pair sent together is judged here; a half-pair is judged
      // by the service against the merged row, which is the only
      // place the other half exists.
      if (body.linkType !== undefined && body.linkTarget !== undefined) {
        const problem = linkTargetProblem(body.linkType, body.linkTarget);
        if (problem !== null) {
          ctx.addIssue({
            code: 'custom',
            path: [problem.field],
            params: { rule: problem.rule },
          });
        }
      }
      if (body.startsAt && body.endsAt) {
        const problem = windowProblem(new Date(body.startsAt), new Date(body.endsAt));
        if (problem !== null) {
          ctx.addIssue({
            code: 'custom',
            path: [problem.field],
            params: { rule: problem.rule },
          });
        }
      }
    })
    .openapi({
      description:
        'Partial banner update (admin only). At least one field is ' +
        'required. The link pair and window are judged on the merged ' +
        'banner, so patching one half against an incompatible stored ' +
        'half is 422. `startsAt`/`endsAt: null` clears that bound; the ' +
        'image can be replaced but not cleared.',
      additionalProperties: false,
    }),
);
export type UpdateBannerBody = z.infer<typeof UpdateBannerBodySchema>;

/**
 * Admin list query: the keyset convention plus the two filters the
 * console triages by — derived `state` (live/scheduled/expired/
 * inactive, inactive taking precedence over the window) and
 * `linkType`.
 */
export const BannerAdminListQuerySchema = registry.register(
  'BannerAdminListQuery',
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
      state: z
        .enum(BANNER_STATES)
        .optional()
        .openapi({
          description:
            'Only banners in this derived state. `inactive` wins over the ' +
            'window; an active banner is `expired` at/after `endsAt`, ' +
            '`scheduled` before `startsAt`, else `live`.',
          example: 'live',
        }),
      linkType: linkTypeSchema.optional(),
    })
    .strict()
    .openapi({ description: 'Admin banner list query.', additionalProperties: false }),
);
export type BannerAdminListQuery = z.infer<typeof BannerAdminListQuerySchema>;

/** One banner as an admin sees it, inactive/expired included. */
export const BannerResponseSchema = registry.register(
  'BannerResponse',
  z
    .object({
      id: z.string().uuid(),
      titleEn: z.string(),
      titleNe: z.string(),
      imageFileKey: z
        .string()
        .nullable()
        .describe('Storage key of the attached image upload, when one is attached.'),
      imageUrl: z
        .string()
        .nullable()
        .describe(
          'Public URL of the banner image (null only when the storage adapter cannot mint one).',
        ),
      linkType: z.enum(BANNER_LINK_TYPES),
      linkTarget: z.string().nullable(),
      sortOrder: z.number().int(),
      startsAt: z.string().nullable().describe('ISO 8601 window start (inclusive), or null.'),
      endsAt: z.string().nullable().describe('ISO 8601 window end (exclusive), or null.'),
      isActive: z.boolean(),
      state: z
        .enum(BANNER_STATES)
        .describe('Derived state at read time; `live` is exactly public-list membership.'),
      createdBy: z.string().uuid().nullable(),
      createdAt: z.string().describe('ISO 8601 creation time.'),
    })
    .openapi({
      description: 'One banner (admin view; inactive and expired banners included).',
      additionalProperties: false,
    }),
);
export type BannerResponse = z.infer<typeof BannerResponseSchema>;

export const BannerAdminListResponseSchema = registry.register(
  'BannerAdminListResponse',
  z
    .object({
      items: z.array(BannerResponseSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description:
        'One keyset page of banners, ordered by `sortOrder`, then ' +
        'creation time, then `id`. Inactive and expired banners are included.',
      additionalProperties: false,
    }),
);
export type BannerAdminListResponse = z.infer<typeof BannerAdminListResponseSchema>;

/**
 * One banner on the public carousel. No window, active flag or
 * provenance: every row here is live, and the client needs only
 * what it renders and where a tap goes.
 */
export const PublicBannerSchema = registry.register(
  'PublicBanner',
  z
    .object({
      id: z.string().uuid(),
      titleEn: z.string(),
      titleNe: z.string(),
      imageUrl: z
        .string()
        .nullable()
        .describe(
          'Public URL of the banner image (null only when the storage adapter cannot mint one).',
        ),
      linkType: z.enum(BANNER_LINK_TYPES),
      linkTarget: z.string().nullable(),
      sortOrder: z.number().int(),
    })
    .openapi({
      description: 'One live banner on the public carousel.',
      additionalProperties: false,
    }),
);
export type PublicBanner = z.infer<typeof PublicBannerSchema>;

export const PublicBannerListResponseSchema = registry.register(
  'PublicBannerListResponse',
  z.array(PublicBannerSchema).openapi({
    description:
      'The public carousel: active banners inside their window, ordered ' +
      'by `sortOrder`, then creation time, then `id`.',
  }),
);
export type PublicBannerListResponse = PublicBanner[];
