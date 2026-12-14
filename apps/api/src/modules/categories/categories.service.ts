import { Inject, Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  CategoryAdminListQuery,
  CategoryResponse,
  CategoryTreeNode,
  CreateCategoryBody,
  UpdateCategoryBody,
} from '../../openapi/schemas/categories.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { RESERVED_SLUGS, slugCandidate, slugifyCategoryName } from '../stores/slug.js';
import { mergeImageSelection } from '../default-images/default-image-selection.js';
import { defaultImageSlugOf } from '../default-images/default-images.manifest.js';
import { UploadsService } from '../uploads/uploads.service.js';
import {
  CategoriesRepository,
  type CategoryFields,
  type CategoryRow,
} from './categories.repository.js';
import { buildCategoryTree } from './categories.tree.js';

/**
 * Categories (T3.05): admin CRUD plus the public tree.
 *
 * Decisions where the roadmap was silent (phase3-notes §5):
 *
 *   - **Depth is capped at three levels** (root → child →
 *     grandchild), enforced on create and on reparent — a reparent
 *     must fit the moved subtree's whole height under its new
 *     parent. The schema has no depth rule; three is what a grocery
 *     taxonomy uses (Vegetables → Leafy Greens → Spinach) and what
 *     clients can render without a tree widget.
 *   - **`DELETE` deactivates and returns the category** (200, not
 *     204): gap G13 says deactivate via `is_active`, never delete,
 *     and returning the row lets the console confirm the state.
 *     Idempotent — deactivating an inactive category answers it
 *     unchanged and writes no second audit row. Deactivation does
 *     **not** cascade to children or products: children keep their
 *     own `is_active` and are hidden publicly only because an
 *     inactive ancestor hides its subtree, so reactivation restores
 *     the subtree exactly; products keep their `category_id`
 *     (nullable FK) and their own visibility rules.
 *   - **The public tree hides an inactive node's whole subtree**
 *     (see `categories.tree.ts`), while the admin flat list shows
 *     everything, inactive included, keyset-paginated with an
 *     optional `parentId=root|<uuid>` filter.
 *   - **Slug**: derived from `nameEn` with numeric suffixes when
 *     omitted (the store helper, `category` fallback); explicit and
 *     taken is 409 `SLUG_TAKEN`; reserved words refused. An admin
 *     may change the slug on PATCH — there is no lifecycle state to
 *     gate it on as there is for stores — so clients key on `id`.
 *   - **Creating or reparenting under an inactive parent is
 *     allowed**: preparing a subtree before switching it on is a
 *     legitimate admin flow; it stays hidden publicly until every
 *     ancestor is active.
 *   - `sortOrder` omitted on create appends after the siblings.
 *
 * Structural writes (create, reparent) run under the repository's
 * advisory tree lock inside `withTx`, so the recursive-CTE cycle
 * and depth checks read a tree no concurrent reparent is halfway
 * through changing. Audit is API-written (`category.create/update/
 * deactivate`, entity `category`); no DB trigger exists on the
 * table, so nothing is double-written. A PATCH that changes nothing
 * writes no audit row.
 */

/** Root → child → grandchild. See the header. */
export const MAX_CATEGORY_DEPTH = 3;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How far the derived-slug suffix search walks before giving up. */
const MAX_SLUG_SUFFIX = 100;

/** Whole-create retries when a derived slug loses an insert race. */
const MAX_CREATE_ATTEMPTS = 5;

export interface CategoryAuditContext {
  ip?: string | null;
}

@Injectable()
export class CategoriesService {
  constructor(
    private readonly db: DbService,
    private readonly repo: CategoriesRepository,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  // ---- admin ------------------------------------------------------------

  async create(
    caller: AuthenticatedUser,
    body: CreateCategoryBody,
    context: CategoryAuditContext = {},
  ): Promise<CategoryResponse> {
    this.assertAdmin(caller);
    if (body.slug !== undefined && RESERVED_SLUGS.has(body.slug)) {
      throw Errors.validation([{ field: 'slug', rule: 'slug_reserved' }]);
    }

    for (let attempt = 1; ; attempt++) {
      try {
        const row = await this.db.withTx(caller.id, async (client) => {
          await this.repo.lockTree(client);
          const parentId = body.parentId ?? null;
          if (parentId !== null) {
            const parentDepth = await this.repo.depthOf(client, parentId);
            if (parentDepth === null) {
              throw Errors.validation([{ field: 'parentId', rule: 'parent_not_found' }]);
            }
            if (parentDepth + 1 > MAX_CATEGORY_DEPTH) {
              throw Errors.validation([{ field: 'parentId', rule: 'category_depth_exceeded' }]);
            }
          }
          await this.assertImage(caller, body.imageFileKey, client);
          const slug = await this.resolveCreateSlug(client, body);
          const sortOrder = body.sortOrder ?? (await this.repo.nextSortOrder(client, parentId));
          const created = await this.repo.insert(client, {
            nameEn: body.nameEn,
            nameNe: body.nameNe,
            slug,
            parentId,
            sortOrder,
            isActive: body.isActive,
            imageFileKey:
              mergeImageSelection({
                kind: 'categories',
                defaultField: 'defaultImage',
                fileKey: body.imageFileKey,
                defaultImage: body.defaultImage,
              }) ?? null,
          });
          await this.audit.record(client, {
            actorUserId: caller.id,
            action: AUDIT_ACTIONS.categoryCreate,
            entityType: 'category',
            entityId: created.id,
            data: {
              slug: created.slug,
              parentId: created.parent_id,
              sortOrder: created.sort_order,
              isActive: created.is_active,
              hasImage: created.image_url !== null,
            },
            ip: context.ip ?? null,
          });
          return created;
        });
        return this.toCategory(row);
      } catch (error) {
        // A derived slug can lose the insert race to a concurrent
        // create of the same name: re-run the suffix search against
        // the now-committed winner. An explicit slug's collision is
        // the answer, not a retry (the store pattern, T3.03).
        const retryable =
          body.slug === undefined &&
          error instanceof AppError &&
          error.code === 'SLUG_TAKEN' &&
          attempt < MAX_CREATE_ATTEMPTS;
        if (!retryable) throw error;
      }
    }
  }

  async listAdmin(
    caller: AuthenticatedUser,
    query: CategoryAdminListQuery,
  ): Promise<CursorPage<CategoryResponse>> {
    this.assertAdmin(caller);
    const parentId = this.parseParentFilter(query.parentId);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ s: number; n: string; id: string }>(query.cursor, {
            s: 'number',
            n: 'string',
            id: 'string',
          });
    if (cursor !== null && !UUID_SHAPE.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.listAdmin(parentId, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => this.toCategory(row),
      (row) => ({ s: row.sort_order, n: row.name_en, id: row.id }),
    );
  }

  async get(caller: AuthenticatedUser, id: string): Promise<CategoryResponse> {
    this.assertAdmin(caller);
    const row = UUID_SHAPE.test(id) ? await this.repo.findById(id) : null;
    if (row === null) throw Errors.notFound('category');
    return this.toCategory(row);
  }

  async update(
    caller: AuthenticatedUser,
    id: string,
    body: UpdateCategoryBody,
    context: CategoryAuditContext = {},
  ): Promise<CategoryResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(id)) throw Errors.notFound('category');
    if (body.slug !== undefined && RESERVED_SLUGS.has(body.slug)) {
      throw Errors.validation([{ field: 'slug', rule: 'slug_reserved' }]);
    }

    const row = await this.db.withTx(caller.id, async (client) => {
      // The tree lock before the row lock, always in that order, so a
      // reparent check cannot race another structural write.
      await this.repo.lockTree(client);
      const current = await this.repo.lockById(client, id);
      if (current === null) throw Errors.notFound('category');

      if (body.slug !== undefined && body.slug !== current.slug) {
        if (await this.repo.slugTaken(client, body.slug, id)) {
          throw new AppError('SLUG_TAKEN');
        }
      }
      if (body.parentId !== undefined && body.parentId !== current.parent_id) {
        await this.assertReparent(client, id, body.parentId);
      }
      await this.assertImage(caller, body.imageFileKey, client);

      const fields: CategoryFields = {
        nameEn: body.nameEn,
        nameNe: body.nameNe,
        slug: body.slug,
        parentId: body.parentId,
        sortOrder: body.sortOrder,
        isActive: body.isActive,
        imageFileKey: mergeImageSelection({
          kind: 'categories',
          defaultField: 'defaultImage',
          fileKey: body.imageFileKey,
          defaultImage: body.defaultImage,
        }),
      };
      const updated = await this.repo.update(client, id, fields);

      const changed = changedFields(current, updated);
      if (changed.length > 0) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.categoryUpdate,
          entityType: 'category',
          entityId: id,
          oldData: auditSlice(current, changed),
          data: { fields: changed, ...auditSlice(updated, changed) },
          ip: context.ip ?? null,
        });
      }
      return updated;
    });
    return this.toCategory(row);
  }

  /**
   * `DELETE` semantics: deactivate, never delete (gap G13), and
   * return the category. Idempotent; children and products are not
   * touched (see the header).
   */
  async deactivate(
    caller: AuthenticatedUser,
    id: string,
    context: CategoryAuditContext = {},
  ): Promise<CategoryResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(id)) throw Errors.notFound('category');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, id);
      if (current === null) throw Errors.notFound('category');
      if (!current.is_active) return current;
      const updated = await this.repo.update(client, id, { isActive: false });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.categoryDeactivate,
        entityType: 'category',
        entityId: id,
        oldData: { isActive: true },
        data: { slug: updated.slug, isActive: false },
        ip: context.ip ?? null,
      });
      return updated;
    });
    return this.toCategory(row);
  }

  // ---- public -------------------------------------------------------------

  /** The active tree; an inactive ancestor hides its whole subtree. */
  async publicTree(): Promise<CategoryTreeNode[]> {
    const rows = await this.repo.listActive();
    return buildCategoryTree(
      rows.map((row) => ({
        id: row.id,
        parentId: row.parent_id,
        nameEn: row.name_en,
        nameNe: row.name_ne,
        slug: row.slug,
        sortOrder: row.sort_order,
        imageUrl: this.imageFields(row.image_url).url,
      })),
    );
  }

  // ---- internals ----------------------------------------------------------

  private assertAdmin(caller: AuthenticatedUser): void {
    // The route roles already enforce this; the service repeats it so
    // a future caller of the service cannot skip the audience check.
    if (caller.role !== 'admin') throw Errors.forbidden();
  }

  private parseParentFilter(raw: string | undefined): string | 'root' | undefined {
    if (raw === undefined) return undefined;
    if (raw === 'root') return 'root';
    if (UUID_SHAPE.test(raw)) return raw;
    throw Errors.validation([{ field: 'parentId', rule: 'parent_filter_invalid' }]);
  }

  /**
   * A reparent is legal when the new parent exists, is neither the
   * category itself nor one of its descendants (the cycle check,
   * G13), and the moved subtree still fits within the depth cap.
   * Runs under the tree lock.
   */
  private async assertReparent(
    client: TxClient,
    id: string,
    parentId: string | null,
  ): Promise<void> {
    if (parentId === null) return; // Moving to the root only shortens the chain.
    if (await this.repo.isSelfOrDescendant(client, id, parentId)) {
      throw Errors.validation([{ field: 'parentId', rule: 'category_cycle' }]);
    }
    const parentDepth = await this.repo.depthOf(client, parentId);
    if (parentDepth === null) {
      throw Errors.validation([{ field: 'parentId', rule: 'parent_not_found' }]);
    }
    const height = await this.repo.subtreeHeight(client, id);
    if (parentDepth + height > MAX_CATEGORY_DEPTH) {
      throw Errors.validation([{ field: 'parentId', rule: 'category_depth_exceeded' }]);
    }
  }

  /**
   * Explicit slug: taken is 409. Derived slug: first free candidate
   * `base`, `base-2`, … (the insert race is retried by the caller).
   */
  private async resolveCreateSlug(client: TxClient, body: CreateCategoryBody): Promise<string> {
    if (body.slug !== undefined) {
      if (await this.repo.slugTaken(client, body.slug)) throw new AppError('SLUG_TAKEN');
      return body.slug;
    }
    const base = slugifyCategoryName(body.nameEn);
    for (let n = 1; n <= MAX_SLUG_SUFFIX; n++) {
      const candidate = slugCandidate(base, n);
      if (!(await this.repo.slugTaken(client, candidate))) return candidate;
    }
    throw new AppError('SLUG_TAKEN');
  }

  /**
   * Image attach check (T3.02): the caller's own confirmed
   * `category_image` upload, inside this transaction. The uploads
   * service reports field `fileKey`; remap it to `imageFileKey`.
   */
  private async assertImage(
    caller: AuthenticatedUser,
    imageFileKey: string | null | undefined,
    client: TxClient,
  ): Promise<void> {
    if (imageFileKey === undefined || imageFileKey === null) return;
    try {
      await this.uploads.assertOwnedConfirmedUpload(
        caller.id,
        'category_image',
        imageFileKey,
        client,
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
        throw Errors.validation([{ field: 'imageFileKey', rule: 'not_owned_confirmed_upload' }]);
      }
      throw error;
    }
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toCategory(row: CategoryRow): CategoryResponse {
    const image = this.imageFields(row.image_url);
    return {
      id: row.id,
      parentId: row.parent_id,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      slug: row.slug,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      imageFileKey: image.fileKey,
      imageUrl: image.url,
      defaultImage: defaultImageSlugOf(row.image_url),
    };
  }

  /**
   * A stored `image_url` is normally an attached fileKey; the public
   * URL is derived through the storage port. A value that is not a
   * `category_image` key — a legacy external URL — passes through as
   * the URL with no fileKey (the store logo/banner pattern).
   */
  private imageFields(stored: string | null): {
    fileKey: string | null;
    url: string | null;
  } {
    if (stored === null) return { fileKey: null, url: null };
    if (stored.startsWith('category_image/')) {
      return { fileKey: stored, url: this.storage.publicUrl(stored, 'category_image') };
    }
    return { fileKey: null, url: stored };
  }
}

/** Which fields a patch actually changed, by wire name. */
function changedFields(before: CategoryRow, after: CategoryRow): string[] {
  const pairs: Array<[string, unknown, unknown]> = [
    ['nameEn', before.name_en, after.name_en],
    ['nameNe', before.name_ne, after.name_ne],
    ['slug', before.slug, after.slug],
    ['parentId', before.parent_id, after.parent_id],
    ['sortOrder', before.sort_order, after.sort_order],
    ['isActive', before.is_active, after.is_active],
    ['imageFileKey', before.image_url, after.image_url],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([name]) => name);
}

/**
 * The audit slice of a row for the changed fields. Values are safe
 * to copy here (names, slug, parent, order, active flag) except the
 * image storage key, which is reported only as present/absent.
 */
function auditSlice(row: CategoryRow, changed: string[]): Record<string, unknown> {
  const slice: Record<string, unknown> = {};
  for (const field of changed) {
    switch (field) {
      case 'nameEn':
        slice.nameEn = row.name_en;
        break;
      case 'nameNe':
        slice.nameNe = row.name_ne;
        break;
      case 'slug':
        slice.slug = row.slug;
        break;
      case 'parentId':
        slice.parentId = row.parent_id;
        break;
      case 'sortOrder':
        slice.sortOrder = row.sort_order;
        break;
      case 'isActive':
        slice.isActive = row.is_active;
        break;
      case 'imageFileKey':
        slice.hasImage = row.image_url !== null;
        break;
    }
  }
  return slice;
}
