import { Inject, Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  CreateStoreBody,
  CreateStoreStaffBody,
  StoreMyRole,
  StoreResponse,
  StoreStaffResponse,
  UpdateStoreBody,
  UpdateStoreStaffBody,
} from '../../openapi/schemas/stores.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import type { UploadPurpose } from '../../storage/upload-policy.js';
import { OwnershipService, ownershipFailure } from '../ownership/ownership.service.js';
import { mergeImageSelection } from '../default-images/default-image-selection.js';
import { defaultImageSlugOf } from '../default-images/default-images.manifest.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { RESERVED_SLUGS, slugCandidate, slugifyStoreName } from './slug.js';
import {
  StoresRepository,
  type StoreFields,
  type StoreRow,
  type StoreStaffRow,
} from './stores.repository.js';

/**
 * Store lifecycle + staff provisioning (T3.03).
 *
 * Audience decisions (roadmap was silent; recorded in phase3-notes §3):
 *
 *   - `GET /stores/mine` serves owners *and* staff, each row carrying
 *     `myRole` — the console landing list for both. Admins use the
 *     T3.10 admin list, not `mine`.
 *   - `GET /stores/:id` is owner/admin/staff only. The public store
 *     profile is Phase 4 discovery; nothing here is public, so a
 *     pending store's phone/address/commission never leak pre-approval.
 *   - Staff are read-only on the store profile: PATCH answers staff
 *     403 (they legitimately know the store exists — it was listed to
 *     them), while a cross-owner probe answers the ownership 404.
 *   - Open/close is any staff (manager or staff): closing up at night
 *     is day-to-day operations, not an owner decision. Staff
 *     *management* and delete are owner-only (404 for staff, per
 *     `assertStoreAccess(ownerOnly)`).
 *   - The slug may change only while `pending` (admins exempt): once
 *     approved it is in shared links and printed material.
 *   - `commissionRate` is admin-only on PATCH; an owner sending it is
 *     403, not silently ignored.
 *
 * Audit ownership (roadmap §3 rule 8, do not duplicate): the DB
 * trigger `audit_row_change()` writes `stores.insert` on create and
 * `stores.update` whenever status/commission_rate/is_open/deleted_at/
 * min_order_amount changes — covering create, open, close, delete and
 * commission/min-order patches with the full row diff. The API writes
 * `store.update` only for a patch that changed none of those watched
 * columns, plus `store.staff_add/update/remove` (no trigger exists on
 * `store_staff`). One event, one audit row.
 *
 * Every mutation runs in `withTx(caller.id, …)` so trigger rows are
 * attributed to the actor, locks the store row before stateful
 * decisions, and re-verifies the caller's relationship under that lock
 * (the pre-check via `OwnershipService` decides the 404/403 shape;
 * the locked row is the authority the write acts on).
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How far the derived-slug suffix search walks before giving up. */
const MAX_SLUG_SUFFIX = 100;

/** Whole-create retries when a derived slug loses an insert race. */
const MAX_CREATE_ATTEMPTS = 5;

@Injectable()
export class StoresService {
  constructor(
    private readonly db: DbService,
    private readonly repo: StoresRepository,
    private readonly ownership: OwnershipService,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  // ---- store lifecycle --------------------------------------------------

  async create(caller: AuthenticatedUser, body: CreateStoreBody): Promise<StoreResponse> {
    if (caller.role !== 'store_owner') throw Errors.forbidden();
    if (body.slug !== undefined && RESERVED_SLUGS.has(body.slug)) {
      throw Errors.validation([{ field: 'slug', rule: 'slug_reserved' }]);
    }

    for (let attempt = 1; ; attempt++) {
      try {
        const row = await this.db.withTx(caller.id, async (client) => {
          await this.assertImages(caller, body, client);
          const slug = await this.resolveCreateSlug(client, body);
          const commissionRate = await this.repo.defaultCommissionRate(client);
          return this.repo.insert(
            client,
            caller.id,
            mergedStoreImageFields(body),
            slug,
            commissionRate,
          );
        });
        return this.toStore(row, caller);
      } catch (error) {
        // A derived slug can lose the insert race to a concurrent
        // create of the same name: the suffix search re-runs against
        // the now-committed winner. An explicit slug is the caller's
        // choice — its collision is the answer, not a retry.
        const retryable =
          body.slug === undefined &&
          error instanceof AppError &&
          error.code === 'SLUG_TAKEN' &&
          attempt < MAX_CREATE_ATTEMPTS;
        if (!retryable) throw error;
      }
    }
  }

  async listMine(caller: AuthenticatedUser): Promise<StoreResponse[]> {
    if (caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    const rows = await this.repo.listMine(caller.id);
    return rows.map((row) => this.toStore(row, caller));
  }

  async get(caller: AuthenticatedUser, storeId: string): Promise<StoreResponse> {
    await this.assertReadable(caller, storeId);
    const row = await this.repo.findById(storeId, caller.id);
    if (row === null) ownershipFailure();
    return this.toStore(row, caller);
  }

  async update(
    caller: AuthenticatedUser,
    storeId: string,
    body: UpdateStoreBody,
  ): Promise<StoreResponse> {
    await this.assertReadable(caller, storeId);
    // Staff read-only: 403, because the store was listed to them and
    // hiding it now would only confuse the console (see header).
    if (caller.role === 'store_staff') throw Errors.forbidden();
    if (body.commissionRate !== undefined && caller.role !== 'admin') {
      throw Errors.forbidden();
    }
    if (body.slug !== undefined && RESERVED_SLUGS.has(body.slug)) {
      throw Errors.validation([{ field: 'slug', rule: 'slug_reserved' }]);
    }

    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, storeId, caller.id);
      if (current === null) ownershipFailure();
      this.assertOwnerOrAdmin(caller, current);

      if (body.slug !== undefined && body.slug !== current.slug) {
        if (current.status !== 'pending' && caller.role !== 'admin') {
          throw Errors.validation([{ field: 'slug', rule: 'slug_immutable' }]);
        }
        if (await this.repo.slugTaken(client, body.slug, storeId)) {
          throw new AppError('SLUG_TAKEN');
        }
      }
      await this.assertImages(caller, body, client);

      const updated = await this.repo.update(
        client,
        storeId,
        caller.id,
        mergedStoreImageFields(body),
      );
      if (updated === null) ownershipFailure();

      // The trigger audits the patch itself when a watched column
      // actually changed; only then is an API row a duplicate.
      const triggerAudited =
        current.commission_rate !== updated.commission_rate ||
        current.min_order_amount !== updated.min_order_amount;
      if (!triggerAudited) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.storeUpdate,
          entityType: 'store',
          entityId: storeId,
          data: { fields: changedFieldNames(current, updated) },
        });
      }
      return updated;
    });
    return this.toStore(row, caller);
  }

  /**
   * Opens or closes the store. Idempotent: opening an open store (or
   * closing a closed one) answers the current state. Opening a
   * non-approved store is 409 `STORE_NOT_APPROVED` — checked here for
   * the clean answer, backed by `chk_store_open_only_when_approved`
   * (mapped in db-error-mapper) behind a racing suspend.
   */
  async setOpen(
    caller: AuthenticatedUser,
    storeId: string,
    isOpen: boolean,
  ): Promise<StoreResponse> {
    await this.assertReadable(caller, storeId);
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, storeId, caller.id);
      if (current === null) ownershipFailure();
      this.assertRelated(caller, current);
      if (isOpen && current.status !== 'approved') {
        throw new AppError('STORE_NOT_APPROVED');
      }
      if (current.is_open === isOpen) return current;
      const updated = await this.repo.setOpen(client, storeId, caller.id, isOpen);
      if (updated === null) ownershipFailure();
      return updated;
    });
    return this.toStore(row, caller);
  }

  /**
   * Soft-deletes the store (owner only). Refused with 409
   * `STORE_HAS_OPEN_ORDERS` while any non-terminal order exists —
   * customers and riders mid-order must not lose the store under
   * them. The row (and its staff rows) remain; access checks filter
   * `deleted_at`, and the slug is freed by the partial unique index.
   */
  async remove(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role !== 'store_owner') throw Errors.forbidden();
    await this.ownership.assertStoreAccess(caller, storeId, { ownerOnly: true });
    await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, storeId, caller.id);
      if (current === null || current.owner_id !== caller.id) ownershipFailure();
      const openOrders = await this.repo.countOpenOrders(client, storeId);
      if (openOrders > 0) {
        throw new AppError('STORE_HAS_OPEN_ORDERS', { openOrders });
      }
      if (!(await this.repo.softDelete(client, storeId))) ownershipFailure();
    });
  }

  // ---- staff --------------------------------------------------------------

  /**
   * Provisions a staff member (owner only, ADR 0015). A new phone
   * creates a passwordless `store_staff` account whose first login is
   * the `reset_password` OTP flow; an existing `store_staff` account
   * is reused as-is (name untouched — one owner must not rename
   * another store's staff) and may staff several stores; a phone
   * held by any other role is 409 `ROLE_MISMATCH` (roles are
   * immutable, so there is nothing to convert), a suspended staff
   * account is 409 `ACCOUNT_STATUS_CONFLICT`, and someone already
   * staffing this store is 409 `STORE_STAFF_EXISTS`.
   */
  async addStaff(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateStoreStaffBody,
  ): Promise<StoreStaffResponse> {
    if (caller.role !== 'store_owner') throw Errors.forbidden();
    await this.ownership.assertStoreAccess(caller, storeId, { ownerOnly: true });

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.withTx(caller.id, async (client) => {
          const store = await this.repo.lockById(client, storeId, caller.id);
          if (store === null || store.owner_id !== caller.id) ownershipFailure();

          const existing = await this.repo.findUserByPhone(client, body.phone);
          let userId: string;
          let userCreated: boolean;
          if (existing === null) {
            userId = await this.repo.insertStaffUser(client, body.phone, body.fullName);
            userCreated = true;
          } else {
            if (existing.role !== 'store_staff') throw new AppError('ROLE_MISMATCH');
            if (existing.status !== 'active') {
              throw new AppError('ACCOUNT_STATUS_CONFLICT');
            }
            userId = existing.id;
            userCreated = false;
          }

          if ((await this.repo.staffRoleOf(client, storeId, userId)) !== null) {
            throw new AppError('STORE_STAFF_EXISTS');
          }
          await this.repo.insertStaff(client, storeId, userId, body.role);
          await this.audit.record(client, {
            actorUserId: caller.id,
            action: AUDIT_ACTIONS.storeStaffAdd,
            entityType: 'store',
            entityId: storeId,
            data: { staffUserId: userId, role: body.role, userCreated },
          });
          const row = await this.repo.findStaff(client, storeId, userId);
          if (row === null) throw Errors.internal('Staff row vanished after insert');
          return { ...toStaff(row), userCreated };
        });
      } catch (error) {
        // Two owners provisioning the same new phone at once: the
        // loser's user insert hits uq_users_phone; retrying finds the
        // now-committed account and takes the reuse path.
        const retryable = error instanceof AppError && error.code === 'PHONE_TAKEN' && attempt < 3;
        if (!retryable) throw error;
      }
    }
  }

  /** Staff list: the owner, or a manager of this store. Plain staff: 403. */
  async listStaff(caller: AuthenticatedUser, storeId: string): Promise<StoreStaffResponse[]> {
    await this.assertReadable(caller, storeId);
    if (caller.role === 'store_staff') {
      const store = await this.repo.findById(storeId, caller.id);
      if (store === null) ownershipFailure();
      if (store.staff_role !== 'manager') throw Errors.forbidden();
    }
    const rows = await this.repo.listStaff(storeId);
    return rows.map(toStaff);
  }

  async updateStaff(
    caller: AuthenticatedUser,
    storeId: string,
    userId: string,
    body: UpdateStoreStaffBody,
  ): Promise<StoreStaffResponse> {
    if (caller.role !== 'store_owner') throw Errors.forbidden();
    await this.ownership.assertStoreAccess(caller, storeId, { ownerOnly: true });
    if (!UUID_SHAPE.test(userId)) throw Errors.notFound('store_staff');
    return this.db.withTx(caller.id, async (client) => {
      const store = await this.repo.lockById(client, storeId, caller.id);
      if (store === null || store.owner_id !== caller.id) ownershipFailure();
      const before = await this.repo.staffRoleOf(client, storeId, userId);
      if (before === null) throw Errors.notFound('store_staff');
      if (before !== body.role) {
        await this.repo.updateStaffRole(client, storeId, userId, body.role);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.storeStaffUpdate,
          entityType: 'store',
          entityId: storeId,
          oldData: { staffUserId: userId, role: before },
          data: { staffUserId: userId, role: body.role },
        });
      }
      const row = await this.repo.findStaff(client, storeId, userId);
      if (row === null) throw Errors.notFound('store_staff');
      return toStaff(row);
    });
  }

  async removeStaff(caller: AuthenticatedUser, storeId: string, userId: string): Promise<void> {
    if (caller.role !== 'store_owner') throw Errors.forbidden();
    await this.ownership.assertStoreAccess(caller, storeId, { ownerOnly: true });
    if (!UUID_SHAPE.test(userId)) throw Errors.notFound('store_staff');
    await this.db.withTx(caller.id, async (client) => {
      const store = await this.repo.lockById(client, storeId, caller.id);
      if (store === null || store.owner_id !== caller.id) ownershipFailure();
      const before = await this.repo.staffRoleOf(client, storeId, userId);
      if (before === null) throw Errors.notFound('store_staff');
      await this.repo.deleteStaff(client, storeId, userId);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.storeStaffRemove,
        entityType: 'store',
        entityId: storeId,
        oldData: { staffUserId: userId, role: before },
        data: { staffUserId: userId },
      });
    });
  }

  // ---- helpers --------------------------------------------------------------

  /**
   * The read audience: admin, the owner, or staff of this store.
   * Everyone else — including another owner — gets the ownership 404.
   */
  private async assertReadable(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    await this.ownership.assertStoreAccess(caller, storeId);
  }

  /** Under the row lock: the caller still owns the store, or is admin. */
  private assertOwnerOrAdmin(caller: AuthenticatedUser, row: StoreRow): void {
    if (caller.role === 'admin') return;
    if (row.owner_id !== caller.id) ownershipFailure();
  }

  /** Under the row lock: owner, staff (any store role), or admin. */
  private assertRelated(caller: AuthenticatedUser, row: StoreRow): void {
    if (caller.role === 'admin' || row.owner_id === caller.id || row.staff_role !== null) {
      return;
    }
    ownershipFailure();
  }

  /**
   * Explicit slug: taken is 409. Derived slug: first free candidate
   * `base`, `base-2`, … (the insert race is retried by the caller).
   */
  private async resolveCreateSlug(client: TxClient, body: CreateStoreBody): Promise<string> {
    if (body.slug !== undefined) {
      if (await this.repo.slugTaken(client, body.slug)) throw new AppError('SLUG_TAKEN');
      return body.slug;
    }
    const base = slugifyStoreName(body.nameEn);
    for (let n = 1; n <= MAX_SLUG_SUFFIX; n++) {
      const candidate = slugCandidate(base, n);
      if (!(await this.repo.slugTaken(client, candidate))) return candidate;
    }
    throw new AppError('SLUG_TAKEN');
  }

  /**
   * Logo/banner attach check (T3.02): the caller's own confirmed
   * upload of exactly that purpose, inside this transaction. The
   * uploads service reports field `fileKey`; remap it to the field
   * the client actually sent.
   */
  private async assertImages(
    caller: AuthenticatedUser,
    body: { logoFileKey?: string | null; bannerFileKey?: string | null },
    client: TxClient,
  ): Promise<void> {
    const checks: Array<[string, UploadPurpose, string | null | undefined]> = [
      ['logoFileKey', 'store_logo', body.logoFileKey],
      ['bannerFileKey', 'store_banner', body.bannerFileKey],
    ];
    for (const [field, purpose, fileKey] of checks) {
      if (fileKey === undefined || fileKey === null) continue;
      try {
        await this.uploads.assertOwnedConfirmedUpload(caller.id, purpose, fileKey, client);
      } catch (error) {
        if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
          throw Errors.validation([{ field, rule: 'not_owned_confirmed_upload' }]);
        }
        throw error;
      }
    }
  }

  private toStore(row: StoreRow, caller: AuthenticatedUser): StoreResponse {
    return toStoreResponse(row, caller, this.storage);
  }
}

/**
 * Logo/banner may each be the owner's uploaded photo or a system
 * default image (never both); merge into the stored values.
 */
function mergedStoreImageFields(
  body: CreateStoreBody | UpdateStoreBody,
): StoreFields &
  Pick<CreateStoreBody, 'nameEn' | 'nameNe' | 'phone' | 'addressText' | 'latitude' | 'longitude'> {
  const { logoDefaultImage, bannerDefaultImage, ...rest } = body;
  const logo = mergeImageSelection({
    kind: 'store',
    defaultField: 'logoDefaultImage',
    fileKey: body.logoFileKey,
    defaultImage: logoDefaultImage,
  });
  const banner = mergeImageSelection({
    kind: 'store',
    defaultField: 'bannerDefaultImage',
    fileKey: body.bannerFileKey,
    defaultImage: bannerDefaultImage,
  });
  return {
    ...rest,
    ...(logo !== undefined ? { logoFileKey: logo } : {}),
    ...(banner !== undefined ? { bannerFileKey: banner } : {}),
  } as StoreFields &
    Pick<CreateStoreBody, 'nameEn' | 'nameNe' | 'phone' | 'addressText' | 'latitude' | 'longitude'>;
}

function myRole(row: StoreRow, caller: AuthenticatedUser): StoreMyRole {
  if (row.owner_id === caller.id) return 'owner';
  if (row.staff_role !== null) return row.staff_role;
  return 'admin';
}

/**
 * Row to wire shape, field by field — never a spread of the row.
 * Exported for the admin store surfaces (T3.10), which render the
 * same profile plus owner/counts rather than a second mapping that
 * could drift from this one.
 */
export function toStoreResponse(
  row: StoreRow,
  caller: AuthenticatedUser,
  storage: StoragePort,
): StoreResponse {
  const logo = imageFields(row.logo_url, 'store_logo', storage);
  const banner = imageFields(row.banner_url, 'store_banner', storage);
  return {
    id: row.id,
    ownerId: row.owner_id,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    slug: row.slug,
    descriptionEn: row.description_en,
    descriptionNe: row.description_ne,
    phone: row.phone,
    email: row.email,
    addressText: row.address_text,
    addressTextNe: row.address_text_ne,
    district: row.district,
    municipality: row.municipality,
    wardNo: row.ward_no,
    latitude: row.latitude,
    longitude: row.longitude,
    logoFileKey: logo.fileKey,
    logoUrl: logo.url,
    bannerFileKey: banner.fileKey,
    bannerUrl: banner.url,
    logoDefaultImage: defaultImageSlugOf(row.logo_url),
    bannerDefaultImage: defaultImageSlugOf(row.banner_url),
    registrationNumber: row.registration_number,
    status: row.status,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at?.toISOString() ?? null,
    isOpen: row.is_open,
    minOrderAmount: row.min_order_amount,
    freeDeliveryAbove: row.free_delivery_above,
    maxDeliveryDistanceM: row.max_delivery_distance_m,
    avgPrepMinutes: row.avg_prep_minutes,
    timezone: row.timezone,
    commissionRate: row.commission_rate,
    ratingAvg: row.rating_avg,
    ratingCount: row.rating_count,
    myRole: myRole(row, caller),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * A stored `logo_url`/`banner_url` is normally an attached fileKey;
 * the public URL is derived through the storage port (local route
 * today, CDN base at T11.04). A value that is not a key of this
 * purpose — a legacy external URL — passes through as the URL.
 * Exported for public discovery (T4.01), which renders the same
 * images without the fileKey.
 */
export function imageFields(
  stored: string | null,
  purpose: UploadPurpose,
  storage: StoragePort,
): { fileKey: string | null; url: string | null } {
  if (stored === null) return { fileKey: null, url: null };
  if (stored.startsWith(`${purpose}/`)) {
    return { fileKey: stored, url: storage.publicUrl(stored, purpose) };
  }
  return { fileKey: null, url: stored };
}

function toStaff(row: StoreStaffRow): StoreStaffResponse {
  return {
    userId: row.user_id,
    fullName: row.full_name,
    phone: row.phone,
    role: row.role,
    userStatus: row.user_status,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Which profile fields a patch actually changed, by wire name — the
 * `store.update` audit payload. Values are deliberately not copied:
 * the trigger row carries full diffs for watched columns, and profile
 * text (phone, address) does not belong in a second copy.
 */
function changedFieldNames(before: StoreRow, after: StoreRow): string[] {
  const pairs: Array<[string, unknown, unknown]> = [
    ['nameEn', before.name_en, after.name_en],
    ['nameNe', before.name_ne, after.name_ne],
    ['slug', before.slug, after.slug],
    ['descriptionEn', before.description_en, after.description_en],
    ['descriptionNe', before.description_ne, after.description_ne],
    ['phone', before.phone, after.phone],
    ['email', before.email, after.email],
    ['addressText', before.address_text, after.address_text],
    ['addressTextNe', before.address_text_ne, after.address_text_ne],
    ['district', before.district, after.district],
    ['municipality', before.municipality, after.municipality],
    ['wardNo', before.ward_no, after.ward_no],
    ['latitude', before.latitude, after.latitude],
    ['longitude', before.longitude, after.longitude],
    ['logoFileKey', before.logo_url, after.logo_url],
    ['bannerFileKey', before.banner_url, after.banner_url],
    ['registrationNumber', before.registration_number, after.registration_number],
    ['freeDeliveryAbove', before.free_delivery_above, after.free_delivery_above],
    ['maxDeliveryDistanceM', before.max_delivery_distance_m, after.max_delivery_distance_m],
    ['avgPrepMinutes', before.avg_prep_minutes, after.avg_prep_minutes],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([name]) => name);
}
