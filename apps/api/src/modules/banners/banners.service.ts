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
  BannerAdminListQuery,
  BannerResponse,
  CreateBannerBody,
  PublicBanner,
  UpdateBannerBody,
} from '../../openapi/schemas/banners.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { BannersRepository, type BannerFields, type BannerRow } from './banners.repository.js';
import {
  bannerState,
  linkTargetProblem,
  windowProblem,
  type BannerEntityLinkType,
  type BannerLinkType,
} from './banners.rules.js';

/**
 * Banners (T7.03): admin CRUD plus the public carousel.
 *
 * Decisions where the roadmap was silent (phase7-notes §3):
 *
 *   - **DELETE removes the row** and returns it as it was (200).
 *     Categories deactivate because products reference them (G13);
 *     nothing references a banner, banners are ephemeral
 *     marketing, and an expired campaign the admin cannot remove
 *     is clutter forever. The `banner.delete` audit row (titles,
 *     link, window, sort — never the image key) is the record.
 *     `isActive: false` remains the reversible off-switch.
 *   - **Image by upload id**, the caller's own confirmed
 *     `banner_image` (public purpose, T3.02), stored as the
 *     storage key in `image_url` and rendered through the storage
 *     port. Another admin's upload is refused like anyone else's:
 *     the attach check is owner-scoped everywhere, and the admin
 *     who publishes uploads the creative.
 *   - **Link targets must exist** (product/store not soft-deleted)
 *     but need not be live: preparing a banner ahead of a store
 *     approval or offer activation is a legitimate flow, and the
 *     target's own surface decides what a tap sees meanwhile.
 *     Existence is re-judged only when a PATCH touches the link
 *     pair — a target deleted after publication must not block an
 *     unrelated title fix.
 *   - **PATCH judges the merged banner**: link pair and window
 *     against the stored halves, under the row lock. A patch that
 *     changes nothing writes no audit row (the category pattern).
 *   - `sortOrder` omitted on create appends after the current
 *     banners.
 *
 * Audit is API-written (`banner.create/update/delete`, entity
 * `banner`); no DB trigger exists on the table, so nothing is
 * double-written.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BannerAuditContext {
  ip?: string | null;
}

@Injectable()
export class BannersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: BannersRepository,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  // ---- admin ------------------------------------------------------------

  async create(
    caller: AuthenticatedUser,
    body: CreateBannerBody,
    context: BannerAuditContext = {},
  ): Promise<BannerResponse> {
    this.assertAdmin(caller);
    const linkType = body.linkType ?? 'none';
    const linkTarget = body.linkTarget ?? null;
    // The schema judged the pair and window already; the service
    // repeats the pair check so a future caller cannot skip it.
    const problem = linkTargetProblem(linkType, linkTarget);
    if (problem !== null) throw Errors.validation([problem]);

    const row = await this.db.withTx(caller.id, async (client) => {
      const image = await this.assertImage(caller, body.imageUploadId, client);
      await this.assertTargetExists(client, linkType, linkTarget);
      const created = await this.repo.insert(client, {
        titleEn: body.titleEn,
        titleNe: body.titleNe,
        imageFileKey: image.storage_key,
        linkType,
        linkTarget,
        sortOrder: body.sortOrder ?? (await this.repo.nextSortOrder(client)),
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        isActive: body.isActive,
        createdBy: caller.id,
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.bannerCreate,
        entityType: 'banner',
        entityId: created.id,
        data: auditSlice(created),
        ip: context.ip ?? null,
      });
      return created;
    });
    return this.toBanner(row);
  }

  async listAdmin(
    caller: AuthenticatedUser,
    query: BannerAdminListQuery,
  ): Promise<CursorPage<BannerResponse>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ s: number; c: string; id: string }>(query.cursor, {
            s: 'number',
            c: 'string',
            id: 'string',
          });
    if (cursor !== null && !UUID_SHAPE.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.listAdmin(
      { state: query.state, linkType: query.linkType },
      cursor,
      limit + 1,
    );
    const now = new Date();
    return cursorPage(
      rows,
      limit,
      (row) => this.toBanner(row, now),
      (row) => ({ s: row.sort_order, c: row.created_at_cursor, id: row.id }),
    );
  }

  async get(caller: AuthenticatedUser, id: string): Promise<BannerResponse> {
    this.assertAdmin(caller);
    const row = UUID_SHAPE.test(id) ? await this.repo.findById(id) : null;
    if (row === null) throw Errors.notFound('banner');
    return this.toBanner(row);
  }

  async update(
    caller: AuthenticatedUser,
    id: string,
    body: UpdateBannerBody,
    context: BannerAuditContext = {},
  ): Promise<BannerResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(id)) throw Errors.notFound('banner');

    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, id);
      if (current === null) throw Errors.notFound('banner');

      // Judge the merged banner, not the patch: one half sent
      // against an incompatible stored half is the same refusal
      // as sending both halves wrong.
      const linkType = body.linkType ?? current.link_type;
      const linkTarget = body.linkTarget !== undefined ? body.linkTarget : current.link_target;
      const linkProblem = linkTargetProblem(linkType, linkTarget);
      if (linkProblem !== null) throw Errors.validation([linkProblem]);
      if (body.linkType !== undefined || body.linkTarget !== undefined) {
        await this.assertTargetExists(client, linkType, linkTarget);
      }

      const startsAt =
        body.startsAt !== undefined
          ? body.startsAt === null
            ? null
            : new Date(body.startsAt)
          : current.starts_at;
      const endsAt =
        body.endsAt !== undefined
          ? body.endsAt === null
            ? null
            : new Date(body.endsAt)
          : current.ends_at;
      const window = windowProblem(startsAt, endsAt);
      if (window !== null) throw Errors.validation([window]);

      const fields: BannerFields = {
        titleEn: body.titleEn,
        titleNe: body.titleNe,
        linkType: body.linkType,
        linkTarget: body.linkTarget,
        sortOrder: body.sortOrder,
        startsAt: body.startsAt !== undefined ? startsAt : undefined,
        endsAt: body.endsAt !== undefined ? endsAt : undefined,
        isActive: body.isActive,
      };
      if (body.imageUploadId !== undefined) {
        const image = await this.assertImage(caller, body.imageUploadId, client);
        fields.imageFileKey = image.storage_key;
      }
      const updated = await this.repo.update(client, id, fields);

      const changed = changedFields(current, updated);
      if (changed.length > 0) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.bannerUpdate,
          entityType: 'banner',
          entityId: id,
          oldData: auditSlice(current, changed),
          data: { fields: changed, ...auditSlice(updated, changed) },
          ip: context.ip ?? null,
        });
      }
      return updated;
    });
    return this.toBanner(row);
  }

  /**
   * `DELETE` semantics: the row goes, the banner as it was comes
   * back, and the audit row is written in the same transaction —
   * a delete that fails to audit does not happen, and an audit
   * row never describes a banner that survived.
   */
  async delete(
    caller: AuthenticatedUser,
    id: string,
    context: BannerAuditContext = {},
  ): Promise<BannerResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(id)) throw Errors.notFound('banner');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, id);
      if (current === null) throw Errors.notFound('banner');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.bannerDelete,
        entityType: 'banner',
        entityId: id,
        oldData: auditSlice(current),
        ip: context.ip ?? null,
      });
      await this.repo.delete(client, id);
      return current;
    });
    return this.toBanner(row);
  }

  // ---- public -------------------------------------------------------------

  /** The live carousel, in display order. */
  async publicList(): Promise<PublicBanner[]> {
    const rows = await this.repo.listPublic();
    return rows.map((row) => ({
      id: row.id,
      titleEn: row.title_en,
      titleNe: row.title_ne,
      imageUrl: this.imageFields(row.image_url).url,
      linkType: row.link_type,
      linkTarget: row.link_target,
      sortOrder: row.sort_order,
    }));
  }

  // ---- internals ----------------------------------------------------------

  private assertAdmin(caller: AuthenticatedUser): void {
    // The route roles already enforce this; the service repeats it so
    // a future caller of the service cannot skip the audience check.
    if (caller.role !== 'admin') throw Errors.forbidden();
  }

  /**
   * Image attach check (T3.02): the caller's own confirmed
   * `banner_image` upload, inside this transaction. The uploads
   * service is told the wire field so its 422 names
   * `imageUploadId` directly.
   */
  private async assertImage(
    caller: AuthenticatedUser,
    imageUploadId: string,
    client: TxClient,
  ): Promise<{ storage_key: string }> {
    try {
      return await this.uploads.assertOwnedConfirmedUploadById(
        caller.id,
        'banner_image',
        imageUploadId,
        client,
        'imageUploadId',
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
        throw Errors.validation([{ field: 'imageUploadId', rule: 'not_owned_confirmed_upload' }]);
      }
      throw error;
    }
  }

  /** Entity targets must exist; `none`/`url` have nothing to check. */
  private async assertTargetExists(
    client: TxClient,
    linkType: BannerLinkType,
    linkTarget: string | null,
  ): Promise<void> {
    if (linkType === 'none' || linkType === 'url' || linkTarget === null) return;
    const exists = await this.repo.targetExists(
      client,
      linkType as BannerEntityLinkType,
      linkTarget,
    );
    if (!exists) {
      throw Errors.validation([{ field: 'linkTarget', rule: 'link_target_not_found' }]);
    }
  }

  /** Row to admin wire shape, field by field — never a spread. */
  private toBanner(row: BannerRow, now: Date = new Date()): BannerResponse {
    const image = this.imageFields(row.image_url);
    return {
      id: row.id,
      titleEn: row.title_en,
      titleNe: row.title_ne,
      imageFileKey: image.fileKey,
      imageUrl: image.url,
      linkType: row.link_type,
      linkTarget: row.link_target,
      sortOrder: row.sort_order,
      startsAt: row.starts_at?.toISOString() ?? null,
      endsAt: row.ends_at?.toISOString() ?? null,
      isActive: row.is_active,
      state: bannerState(
        { isActive: row.is_active, startsAt: row.starts_at, endsAt: row.ends_at },
        now,
      ),
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * A stored `image_url` is normally an attached fileKey; the
   * public URL is derived through the storage port. A value that
   * is not a `banner_image` key — a legacy external URL — passes
   * through as the URL with no fileKey (the category pattern).
   */
  private imageFields(stored: string): { fileKey: string | null; url: string | null } {
    if (stored.startsWith('banner_image/')) {
      return { fileKey: stored, url: this.storage.publicUrl(stored, 'banner_image') };
    }
    return { fileKey: null, url: stored };
  }
}

/** Which fields a patch actually changed, by wire name. */
function changedFields(before: BannerRow, after: BannerRow): string[] {
  const pairs: Array<[string, unknown, unknown]> = [
    ['titleEn', before.title_en, after.title_en],
    ['titleNe', before.title_ne, after.title_ne],
    ['imageUploadId', before.image_url, after.image_url],
    ['linkType', before.link_type, after.link_type],
    ['linkTarget', before.link_target, after.link_target],
    ['sortOrder', before.sort_order, after.sort_order],
    ['startsAt', before.starts_at?.getTime() ?? null, after.starts_at?.getTime() ?? null],
    ['endsAt', before.ends_at?.getTime() ?? null, after.ends_at?.getTime() ?? null],
    ['isActive', before.is_active, after.is_active],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([name]) => name);
}

/**
 * The audit slice of a row: every field, or only the changed
 * ones. Titles, link, window, sort and the active flag are safe
 * to copy; the image storage key is reported only as present —
 * a public key is not a secret, but audit rows never carry
 * storage keys (the upload/category rule), and presence is all
 * the trail needs.
 */
function auditSlice(row: BannerRow, changed?: string[]): Record<string, unknown> {
  const full: Record<string, unknown> = {
    titleEn: row.title_en,
    titleNe: row.title_ne,
    hasImage: true,
    linkType: row.link_type,
    linkTarget: row.link_target,
    sortOrder: row.sort_order,
    startsAt: row.starts_at?.toISOString() ?? null,
    endsAt: row.ends_at?.toISOString() ?? null,
    isActive: row.is_active,
  };
  if (changed === undefined) return full;
  const slice: Record<string, unknown> = {};
  for (const field of changed) {
    slice[field === 'imageUploadId' ? 'hasImage' : field] =
      full[field === 'imageUploadId' ? 'hasImage' : field];
  }
  return slice;
}
