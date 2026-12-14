import { registry, z } from '../registry.js';
import { slugSchema } from './common.schema.js';
import { defaultImageField } from './default-images.schema.js';

/**
 * Category schemas (T3.05): admin CRUD under `/admin/categories` and
 * the public tree at `GET /categories`.
 *
 * Decisions where the roadmap was silent (phase3-notes §5):
 *
 *   - The tree is at most three levels deep (root → child →
 *     grandchild). The schema has no depth column; the cap is an API
 *     rule enforced on create and reparent (a reparent must fit the
 *     whole subtree, not just the moved node).
 *   - `DELETE` deactivates (`is_active = false`) and returns the
 *     category; rows are never deleted (gap G13). Deactivation does
 *     not cascade: children keep their own `is_active` and are hidden
 *     publicly only because an inactive ancestor hides its subtree,
 *     so reactivating the parent restores the subtree exactly.
 *   - Both names are required on create (bilingual by construction);
 *     a missing Nepali name is rejected, never copied from English.
 *   - The slug may be changed by an admin on PATCH (there is no
 *     lifecycle state to gate it on, unlike stores); clients should
 *     key on `id`, not slug.
 */

const nameEnSchema = z.string().trim().min(1).max(100);
const nameNeSchema = z.string().trim().min(1).max(100);

const parentIdSchema = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .openapi({
    description:
      'Parent category id, or `null`/omitted for a root. The parent must exist; ' +
      'the resulting depth may not exceed three levels. On PATCH, `null` moves ' +
      'the category to the root and omitting the field leaves the parent unchanged; ' +
      'parenting a category to itself or a descendant is 422 (`category_cycle`).',
  });

const sortOrderSchema = z
  .number()
  .int()
  .min(0)
  .max(100_000)
  .optional()
  .openapi({
    description:
      'Order among siblings (then `nameEn`, then `id`). Omit on create to append ' +
      'after the current siblings.',
    example: 1,
  });

const imageFileKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .nullable()
  .optional()
  .openapi({
    description:
      "fileKey of the caller's own confirmed `category_image` upload. " +
      "Another user's, an unconfirmed or a wrong-purpose key is 422. " +
      '`null` clears the image on PATCH.',
  });

export const CreateCategoryBodySchema = registry.register(
  'CreateCategoryBody',
  z
    .object({
      nameEn: nameEnSchema,
      nameNe: nameNeSchema,
      slug: slugSchema.optional(),
      parentId: parentIdSchema,
      sortOrder: sortOrderSchema,
      isActive: z
        .boolean()
        .optional()
        .openapi({
          description:
            'Default true. An inactive category (and its subtree) is hidden from ' +
            'the public tree but visible to admins.',
        }),
      imageFileKey: imageFileKeySchema,
      defaultImage: defaultImageField('categories'),
    })
    .strict()
    .openapi({
      description:
        'Create a category (admin only). Both names are required. Omit `slug` to ' +
        'derive one from `nameEn` (suffixed when taken); an explicit taken slug ' +
        'is 409 `SLUG_TAKEN`.',
      additionalProperties: false,
    }),
);
export type CreateCategoryBody = z.infer<typeof CreateCategoryBodySchema>;

export const UpdateCategoryBodySchema = registry.register(
  'UpdateCategoryBody',
  z
    .object({
      nameEn: nameEnSchema.optional(),
      nameNe: nameNeSchema.optional(),
      slug: slugSchema.optional(),
      parentId: parentIdSchema,
      sortOrder: sortOrderSchema,
      isActive: z.boolean().optional(),
      imageFileKey: imageFileKeySchema,
      defaultImage: defaultImageField('categories'),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial category update (admin only). At least one field is required. ' +
        '`parentId: null` moves the category to the root; reparenting under itself ' +
        'or a descendant is 422 (`category_cycle`), and the moved subtree must ' +
        'still fit within three levels (`category_depth_exceeded`). ' +
        '`imageFileKey: null` clears the image.',
      additionalProperties: false,
    }),
);
export type UpdateCategoryBody = z.infer<typeof UpdateCategoryBodySchema>;

/**
 * Admin list query: the keyset convention (`cursor` + `limit`, see
 * `common/pagination`) plus the parent filter. The list is flat —
 * the tree shape is the public endpoint's; the console walks
 * `parentId=root`, then each node's children.
 */
export const CategoryAdminListQuerySchema = registry.register(
  'CategoryAdminListQuery',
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
      parentId: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .openapi({
          description:
            'Omit for every category (flat, inactive included); `root` for roots ' +
            'only; a category id for that category’s children. Anything else is 422.',
          example: 'root',
        }),
    })
    .strict()
    .openapi({ description: 'Admin category list query.', additionalProperties: false }),
);
export type CategoryAdminListQuery = z.infer<typeof CategoryAdminListQuerySchema>;

/** One category as an admin sees it, inactive included. */
export const CategoryResponseSchema = registry.register(
  'CategoryResponse',
  z
    .object({
      id: z.string().uuid(),
      parentId: z.string().uuid().nullable(),
      nameEn: z.string(),
      nameNe: z.string(),
      slug: z.string(),
      sortOrder: z.number().int(),
      isActive: z.boolean(),
      imageFileKey: z
        .string()
        .nullable()
        .describe('Storage key of the attached image upload, when one is attached.'),
      imageUrl: z.string().nullable().describe('Public URL of the image, when one is set.'),
      defaultImage: z
        .string()
        .nullable()
        .describe('System default-image slug, when the image is a system default.'),
    })
    .openapi({
      description: 'One category (admin view; inactive categories included).',
      additionalProperties: false,
    }),
);
export type CategoryResponse = z.infer<typeof CategoryResponseSchema>;

export const CategoryAdminListResponseSchema = registry.register(
  'CategoryAdminListResponse',
  z
    .object({
      items: z.array(CategoryResponseSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description:
        'One keyset page of categories, flat, ordered by `sortOrder`, then ' +
        '`nameEn`, then `id`. Inactive categories are included.',
      additionalProperties: false,
    }),
);
export type CategoryAdminListResponse = z.infer<typeof CategoryAdminListResponseSchema>;

/**
 * One node of the public tree. Recursive (children are nodes), even
 * though the API caps depth at three: the shape does not bake the cap
 * into the contract. `isActive` is absent — every node here is active,
 * and an inactive ancestor hides its whole subtree.
 */
export interface CategoryTreeNode {
  id: string;
  parentId: string | null;
  nameEn: string;
  nameNe: string;
  slug: string;
  sortOrder: number;
  imageUrl: string | null;
  children: CategoryTreeNode[];
}

export const CategoryTreeNodeSchema: z.ZodType<CategoryTreeNode> = registry.register(
  'CategoryTreeNode',
  z
    .object({
      id: z.string().uuid(),
      parentId: z.string().uuid().nullable(),
      nameEn: z.string(),
      nameNe: z.string(),
      slug: z.string(),
      sortOrder: z.number().int(),
      imageUrl: z.string().nullable().describe('Public URL of the image, when one is set.'),
      get children() {
        return z.array(CategoryTreeNodeSchema);
      },
    })
    .openapi({
      description:
        'One active category with its active children, nested. Siblings are ' +
        'ordered by `sortOrder`, then `nameEn`, then `id`.',
      additionalProperties: false,
    }),
);

export const CategoryTreeResponseSchema = registry.register(
  'CategoryTreeResponse',
  z.array(CategoryTreeNodeSchema).openapi({
    description:
      'The public category tree: active roots with nested active children. ' +
      'An inactive category hides its whole subtree.',
  }),
);
export type CategoryTreeResponse = CategoryTreeNode[];
