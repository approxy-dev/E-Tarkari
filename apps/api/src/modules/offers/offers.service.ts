import { Injectable } from '@nestjs/common';
import type { ValidationFieldError } from '@etarkari/shared/constants';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AdminOfferListQuery,
  CreateOfferBody,
  OfferDecisionBody,
  OfferResponse,
  PublicOffer,
  PublicOfferDetail,
  StoreOfferListQuery,
  UpdateOfferBody,
} from '../../openapi/schemas/offers.schema.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import {
  OffersCrudRepository,
  type OfferCrudRow,
  type OfferStoreRow,
  type OfferWriteFields,
} from './offers-crud.repository.js';
import {
  OFFER_TRANSITIONS,
  appliesToFor,
  canDecide,
  changedOfferFields,
  normalizeOfferCode,
  triggerAuditsUpdate,
  validateOfferState,
  type OfferDecisionAction,
  type OfferRuleState,
} from './offers.rules.js';

/**
 * Offers CRUD (T4.06): store offers under `/stores/:id/offers`,
 * platform offers and approval decisions under `/admin/offers`,
 * and the public list at the store path. Discount computation is
 * T4.05's service; this class only writes the rows it reads.
 *
 * Audience (the products pattern): store writes are admin, the
 * owner, or a **manager** — plain staff read the management view
 * but get 403 on write, and a cross-store probe gets the
 * ownership 404 on every verb. Writes are allowed whatever the
 * store's status (a pending owner prepares promotions; only a
 * deleted/missing store refuses). The public list is an approved
 * store's approved/active/in-window offers, platform included,
 * with no widening except the explicit `management=true` flag.
 *
 * Approval lifecycle, and what the DB does vs the API:
 * `guard_offer_creator` forces an owner-created store offer to
 * `pending` on INSERT and refuses a non-admin approver, but it
 * does not fire on title/value/target edits and an admin-created
 * store offer would start approved. So the API forces **every**
 * store offer to `pending` on create (whoever pressed the
 * button), auto-approves platform offers (admin-created, the
 * guard's own requirement), and re-pends a store offer on any
 * material edit (`offers.rules.ts`). A manager-created store
 * offer records the store owner as `created_by` — the guard
 * admits only the owner or an admin as creator — while the audit
 * actor (`app.user_id`) is the manager who acted.
 *
 * Audit, reconciled with `trg_audit_offers_*` (roadmap §3 rule
 * 8, phase4-notes §6): create is the trigger's `offers.insert`,
 * deactivation its `offers.update` (is_active flip), and a
 * watched-column update likewise; the API writes `offer.update`
 * only for changes the trigger cannot capture, and
 * `offer.approve`/`offer.reject` as the decision record carrying
 * the reason (the `store.approve` pairing).
 *
 * DELETE deactivates and returns the offer, idempotently: the
 * row, its targets and its redemption history stay, and the code
 * stays taken (`uq_offer_code` has no active-only clause).
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export interface OfferAuditContext {
  ip?: string | null;
}

@Injectable()
export class OffersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: OffersCrudRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  // ---- store offers ---------------------------------------------------------

  async createForStore(
    caller: AuthenticatedUser,
    storeId: string,
    body: CreateOfferBody,
  ): Promise<OfferResponse> {
    this.assertStoreWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    const state = createState(body, 'store');
    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritableStore(caller, client, storeId);
      await this.assertWritable(client, state, 'store', store.id, 0);
      // Store offers are always pending and always the owner's of
      // record (see header), whoever created them.
      return this.repo.insert(client, {
        ...writeFields(state, 'store', store.id),
        createdBy: store.owner_id,
        approval: 'pending',
        approvedBy: null,
      });
    });
    return toOfferResponse(row);
  }

  async listForStore(
    caller: AuthenticatedUser | undefined,
    storeId: string,
    query: StoreOfferListQuery,
  ): Promise<CursorPage<PublicOffer | OfferResponse>> {
    if (!UUID_SHAPE.test(storeId)) throw Errors.notFound('store');
    const limit = clampLimit(query.limit);
    if (query.management === true) {
      if (caller === undefined) throw Errors.unauthorized();
      const store = await this.repo.findStore(storeId, caller.id);
      if (store === null || !hasStoreAccess(caller, store)) ownershipFailure();
      const cursor = decodeListCursor(query.cursor, 'c');
      const rows = await this.repo.listForStore(store.id, query.approval, cursor, limit + 1);
      return cursorPage(
        rows,
        limit,
        (row) => toOfferResponse(row),
        (row) => ({ c: row.created_at_cursor, id: row.id }),
      );
    }
    if (query.approval !== undefined) {
      throw Errors.validation([{ field: 'approval', rule: 'approval_requires_management' }]);
    }
    const store = await this.repo.findStore(storeId, caller?.id ?? null);
    if (store === null || store.status !== 'approved') throw Errors.notFound('store');
    const cursor = decodeListCursor(query.cursor, 'e');
    const rows = await this.repo.listPublic(store.id, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => toPublicOffer(row),
      (row) => ({ e: row.ends_at_cursor, id: row.id }),
    );
  }

  /**
   * The public offer page by id (T8.04): banner `offer` targets
   * resolve here. Only a currently-public offer answers (the
   * repository's applicability, store approved when store-scoped);
   * everything else is the same 404 as missing, so the route is
   * never an oracle for pending or expired promotions.
   */
  async getPublicById(offerId: string): Promise<PublicOfferDetail> {
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const row = await this.repo.findPublicById(offerId);
    if (row === null) throw Errors.notFound('offer');
    return {
      ...toPublicOffer(row),
      store:
        row.store_summary_id === null ||
        row.store_slug === null ||
        row.store_name_en === null ||
        row.store_name_ne === null
          ? null
          : {
              id: row.store_summary_id,
              slug: row.store_slug,
              nameEn: row.store_name_en,
              nameNe: row.store_name_ne,
              openNow: row.store_open_now ?? false,
            },
    };
  }

  async getForStore(
    caller: AuthenticatedUser,
    storeId: string,
    offerId: string,
  ): Promise<OfferResponse> {
    this.assertStoreWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const store = await this.repo.findStore(storeId, caller.id);
    if (store === null || !hasStoreAccess(caller, store)) ownershipFailure();
    const row = await this.repo.findById(offerId);
    if (row === null || row.scope !== 'store' || row.store_id !== store.id) {
      throw Errors.notFound('offer');
    }
    return toOfferResponse(row);
  }

  async updateForStore(
    caller: AuthenticatedUser,
    storeId: string,
    offerId: string,
    body: UpdateOfferBody,
    context: OfferAuditContext = {},
  ): Promise<OfferResponse> {
    this.assertStoreWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritableStore(caller, client, storeId);
      const current = await this.lockStoreOffer(client, store.id, offerId);
      return this.applyUpdate(caller, client, current, body, context);
    });
    return toOfferResponse(row);
  }

  async deactivateForStore(
    caller: AuthenticatedUser,
    storeId: string,
    offerId: string,
  ): Promise<OfferResponse> {
    this.assertStoreWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritableStore(caller, client, storeId);
      const current = await this.lockStoreOffer(client, store.id, offerId);
      // Already inactive: idempotent success, no second audit row.
      return current.is_active ? this.repo.setActive(client, current.id, false) : current;
    });
    return toOfferResponse(row);
  }

  // ---- admin: platform CRUD + decisions --------------------------------------

  async createPlatform(caller: AuthenticatedUser, body: CreateOfferBody): Promise<OfferResponse> {
    this.assertAdmin(caller);
    const state = createState(body, 'platform');
    const row = await this.db.withTx(caller.id, async (client) => {
      await this.assertWritable(client, state, 'platform', null, 0);
      // Platform offers are admin-created (the guard requires it)
      // and start approved, the admin as approver of record.
      return this.repo.insert(client, {
        ...writeFields(state, 'platform', null),
        createdBy: caller.id,
        approval: 'approved',
        approvedBy: caller.id,
      });
    });
    return toOfferResponse(row);
  }

  async listAdmin(
    caller: AuthenticatedUser,
    query: AdminOfferListQuery,
  ): Promise<CursorPage<OfferResponse>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor = decodeListCursor(query.cursor, 'c');
    const rows = await this.repo.listAdmin(
      {
        scope: query.scope,
        // `status` is the T7.04 alias of `approval`; the schema
        // refuses the pair when they disagree.
        approval: query.approval ?? query.status,
        storeId: query.storeId,
        order: query.order ?? 'newest',
      },
      cursor,
      limit + 1,
    );
    return cursorPage(
      rows,
      limit,
      (row) => toOfferResponse(row),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  async getAdmin(caller: AuthenticatedUser, offerId: string): Promise<OfferResponse> {
    this.assertAdmin(caller);
    const row = UUID_SHAPE.test(offerId) ? await this.repo.findById(offerId) : null;
    if (row === null) throw Errors.notFound('offer');
    return toOfferResponse(row);
  }

  async updatePlatform(
    caller: AuthenticatedUser,
    offerId: string,
    body: UpdateOfferBody,
    context: OfferAuditContext = {},
  ): Promise<OfferResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.lockPlatformOffer(client, offerId);
      return this.applyUpdate(caller, client, current, body, context);
    });
    return toOfferResponse(row);
  }

  async deactivatePlatform(caller: AuthenticatedUser, offerId: string): Promise<OfferResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.lockPlatformOffer(client, offerId);
      return current.is_active ? this.repo.setActive(client, current.id, false) : current;
    });
    return toOfferResponse(row);
  }

  approve(
    caller: AuthenticatedUser,
    offerId: string,
    body: OfferDecisionBody,
    context: OfferAuditContext = {},
  ): Promise<OfferResponse> {
    return this.decide(caller, offerId, 'approve', body, context);
  }

  reject(
    caller: AuthenticatedUser,
    offerId: string,
    body: OfferDecisionBody,
    context: OfferAuditContext = {},
  ): Promise<OfferResponse> {
    return this.decide(caller, offerId, 'reject', body, context);
  }

  private async decide(
    caller: AuthenticatedUser,
    offerId: string,
    action: OfferDecisionAction,
    body: OfferDecisionBody,
    context: OfferAuditContext,
  ): Promise<OfferResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(offerId)) throw Errors.notFound('offer');
    const rule = OFFER_TRANSITIONS[action];
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, offerId);
      if (current === null) throw Errors.notFound('offer');
      // Decisions are for store offers; a platform offer is the
      // admin's own and is deactivated, not approved/rejected.
      if (current.scope !== 'store' || !canDecide(action, current.approval)) {
        throw new AppError('OFFER_STATUS_CONFLICT', {
          fromStatus: current.approval,
          toStatus: rule.to,
        });
      }
      const updated = await this.repo.setApproval(
        client,
        current.id,
        rule.to,
        action === 'approve' ? caller.id : null,
      );
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: action === 'approve' ? AUDIT_ACTIONS.offerApprove : AUDIT_ACTIONS.offerReject,
        entityType: 'offer',
        entityId: current.id,
        oldData: { approval: current.approval, storeId: current.store_id },
        data: {
          fromStatus: current.approval,
          toStatus: rule.to,
          storeId: current.store_id,
          ...(body.reason === undefined ? {} : { reason: body.reason }),
        },
        ip: context.ip ?? null,
      });
      // T7.06: the store's decision-makers get the outcome as an
      // in-app record in the deciding transaction. The offer
      // title names it; the coupon code never enters a body.
      // Keyed by the update stamp: a material edit re-pends the
      // offer and a second decision notifies again.
      if (current.store_id !== null) {
        const recipients = await this.notifications.storeUserIds(
          client,
          current.store_id,
          'managers',
        );
        await this.notifications.enqueueMany(
          client,
          recipients.map((userId) => ({
            userId,
            templateKey: action === 'approve' ? 'offerApproved' : 'offerRejected',
            params: { offerTitleEn: updated.title_en, offerTitleNe: updated.title_ne },
            dedupeKey: `offer.${action}:${current.id}:${updated.updated_at.toISOString()}`,
            data: {
              entityType: 'offer',
              entityId: current.id,
              offerId: current.id,
              storeId: current.store_id!,
            },
          })),
        );
      }
      return updated;
    });
    return toOfferResponse(row);
  }

  // ---- internals --------------------------------------------------------------

  /**
   * The shared PATCH: merge, validate the merged state, decide
   * approval, write whole-row, audit what the trigger cannot.
   * A no-op returns the current row untouched.
   */
  private async applyUpdate(
    caller: AuthenticatedUser,
    client: TxClient,
    current: OfferCrudRow,
    body: UpdateOfferBody,
    context: OfferAuditContext,
  ): Promise<OfferCrudRow> {
    const before = rowState(current);
    const after = mergeState(before, body);
    const { changed, material } = changedOfferFields(before, after);
    if (changed.length === 0) return current;

    await this.assertWritable(
      client,
      after,
      current.scope,
      current.store_id,
      current.used_count,
      current.id,
      changed.includes('targets'),
    );

    // Material store edits re-pend (approved) or resubmit
    // (rejected); an isActive-only toggle keeps the approval.
    // Platform edits keep theirs — the admin is the approver.
    const approval =
      current.scope === 'store' && material.length > 0 ? 'pending' : current.approval;
    const approvedBy = approval === current.approval ? current.approved_by : null;
    const updated = await this.repo.update(client, current.id, {
      ...writeFields(after, current.scope, current.store_id),
      createdBy: current.created_by,
      approval,
      approvedBy,
    });

    const triggerCaptures = triggerAuditsUpdate(
      { ...before, approval: current.approval },
      { ...after, approval },
    );
    if (!triggerCaptures || changed.includes('targets')) {
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.offerUpdate,
        entityType: 'offer',
        entityId: current.id,
        oldData: { approval: current.approval, isActive: current.is_active },
        data: {
          scope: current.scope,
          storeId: current.store_id,
          fields: changed,
          approvalFrom: current.approval,
          approvalTo: approval,
          ...(changed.includes('targets') ? { targets: after.targets } : {}),
        },
        ip: context.ip ?? null,
      });
    }
    return updated;
  }

  /**
   * Merged-state rules plus target existence/ownership, then the
   * code-uniqueness pre-check (409; the index is the race
   * backstop, mapped in `db-error-mapper`). Target existence is
   * only re-judged when the targets are new/changed — an offer
   * whose product was since deactivated keeps its target.
   */
  private async assertWritable(
    client: TxClient,
    state: OfferRuleState,
    scope: 'store' | 'platform',
    storeId: string | null,
    usedCount: number,
    exceptOfferId?: string,
    judgeTargets = true,
  ): Promise<void> {
    const errors: ValidationFieldError[] = validateOfferState(state, scope, usedCount);
    if (judgeTargets && state.targets.length > 0) {
      errors.push(...(await this.targetErrors(client, state, scope, storeId)));
    }
    if (errors.length > 0) throw Errors.validation(errors);
    if (state.code !== null && (await this.repo.codeTaken(client, state.code, exceptOfferId))) {
      throw new AppError('COUPON_CODE_TAKEN');
    }
  }

  private async targetErrors(
    client: TxClient,
    state: OfferRuleState,
    scope: 'store' | 'platform',
    storeId: string | null,
  ): Promise<ValidationFieldError[]> {
    const errors: ValidationFieldError[] = [];
    const productIds = state.targets.filter((t) => t.type === 'product').map((t) => t.id);
    const categoryIds = state.targets.filter((t) => t.type === 'category').map((t) => t.id);
    if (productIds.length > 0) {
      const states = await this.repo.productTargetStates(client, productIds);
      for (const id of productIds) {
        const found = states.get(id);
        if (found === undefined || found.deleted) {
          errors.push({ field: 'targets', rule: 'target_product_not_found' });
          break;
        }
        if (scope === 'store' && found.storeId !== storeId) {
          errors.push({ field: 'targets', rule: 'target_product_not_in_store' });
          break;
        }
      }
    }
    if (categoryIds.length > 0) {
      const existing = await this.repo.existingCategoryIds(client, categoryIds);
      if (categoryIds.some((id) => !existing.has(id))) {
        errors.push({ field: 'targets', rule: 'target_category_not_found' });
      }
    }
    return errors;
  }

  private async lockStoreOffer(
    client: TxClient,
    storeId: string,
    offerId: string,
  ): Promise<OfferCrudRow> {
    const row = await this.repo.lockById(client, offerId);
    if (row === null || row.scope !== 'store' || row.store_id !== storeId) {
      throw Errors.notFound('offer');
    }
    return row;
  }

  private async lockPlatformOffer(client: TxClient, offerId: string): Promise<OfferCrudRow> {
    const row = await this.repo.lockById(client, offerId);
    // Store offers are not the admin CRUD's to edit — approve/
    // reject is their admin surface — so they are absent here.
    if (row === null || row.scope !== 'platform') throw Errors.notFound('offer');
    return row;
  }

  /** Admin, owner or manager under the store lock; plain staff 403, others 404. */
  private async lockWritableStore(
    caller: AuthenticatedUser,
    client: TxClient,
    storeId: string,
  ): Promise<OfferStoreRow> {
    const store = await this.repo.lockStore(client, storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return store;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }

  /** Route roles already enforce this; the service repeats it for future callers. */
  private assertStoreWriteRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }
}

function hasStoreAccess(caller: AuthenticatedUser, store: OfferStoreRow): boolean {
  return caller.role === 'admin' || store.owner_id === caller.id || store.staff_role !== null;
}

function decodeListCursor<K extends 'c' | 'e'>(
  raw: string | undefined,
  key: K,
): ({ [P in K]: string } & { id: string }) | null {
  if (raw === undefined) return null;
  const cursor = decodeCursor<{ [P in K]: string } & { id: string }>(raw, {
    [key]: 'string',
    id: 'string',
  } as Record<K | 'id', 'string'>);
  if (!CURSOR_TIMESTAMP.test(cursor[key]) || !UUID_SHAPE.test(cursor.id)) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}

/** Create defaults: per-user limit 1, platform-funded platform offers, store-funded store offers. */
function createState(body: CreateOfferBody, scope: 'store' | 'platform'): OfferRuleState {
  return {
    code: body.code === undefined || body.code === null ? null : normalizeOfferCode(body.code),
    titleEn: body.titleEn,
    titleNe: body.titleNe,
    descriptionEn: body.descriptionEn ?? null,
    descriptionNe: body.descriptionNe ?? null,
    discountType: body.discountType,
    discountValue: body.discountValue ?? '0.00',
    maxDiscountAmount: body.maxDiscountAmount ?? null,
    minOrderAmount: body.minOrderAmount ?? '0.00',
    startsAt: new Date(body.startsAt),
    endsAt: new Date(body.endsAt),
    usageLimitTotal: body.usageLimitTotal ?? null,
    usageLimitPerUser: body.usageLimitPerUser === undefined ? 1 : body.usageLimitPerUser,
    firstOrderOnly: body.firstOrderOnly ?? false,
    isActive: body.isActive ?? true,
    fundedBy: body.fundedBy ?? (scope === 'platform' ? 'platform' : 'store'),
    targets: body.targets ?? [],
  };
}

function rowState(row: OfferCrudRow): OfferRuleState {
  return {
    code: row.code,
    titleEn: row.title_en,
    titleNe: row.title_ne,
    descriptionEn: row.description_en,
    descriptionNe: row.description_ne,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscountAmount: row.max_discount_amount,
    minOrderAmount: row.min_order_amount,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    usageLimitTotal: row.usage_limit_total,
    usageLimitPerUser: row.usage_limit_per_user,
    firstOrderOnly: row.first_order_only,
    isActive: row.is_active,
    fundedBy: row.funded_by,
    targets: row.targets,
  };
}

/** PATCH overlay: a present field replaces, an absent one keeps the current value. */
function mergeState(before: OfferRuleState, body: UpdateOfferBody): OfferRuleState {
  return {
    code:
      body.code === undefined
        ? before.code
        : body.code === null
          ? null
          : normalizeOfferCode(body.code),
    titleEn: body.titleEn ?? before.titleEn,
    titleNe: body.titleNe ?? before.titleNe,
    descriptionEn: body.descriptionEn === undefined ? before.descriptionEn : body.descriptionEn,
    descriptionNe: body.descriptionNe === undefined ? before.descriptionNe : body.descriptionNe,
    discountType: body.discountType ?? before.discountType,
    discountValue: body.discountValue ?? before.discountValue,
    maxDiscountAmount:
      body.maxDiscountAmount === undefined ? before.maxDiscountAmount : body.maxDiscountAmount,
    minOrderAmount: body.minOrderAmount ?? before.minOrderAmount,
    startsAt: body.startsAt === undefined ? before.startsAt : new Date(body.startsAt),
    endsAt: body.endsAt === undefined ? before.endsAt : new Date(body.endsAt),
    usageLimitTotal:
      body.usageLimitTotal === undefined ? before.usageLimitTotal : body.usageLimitTotal,
    usageLimitPerUser:
      body.usageLimitPerUser === undefined ? before.usageLimitPerUser : body.usageLimitPerUser,
    firstOrderOnly: body.firstOrderOnly ?? before.firstOrderOnly,
    isActive: body.isActive ?? before.isActive,
    fundedBy: body.fundedBy ?? before.fundedBy,
    targets: body.targets ?? before.targets,
  };
}

function writeFields(
  state: OfferRuleState,
  scope: 'store' | 'platform',
  storeId: string | null,
): Omit<OfferWriteFields, 'createdBy' | 'approval' | 'approvedBy'> {
  return {
    scope,
    storeId,
    fundedBy: state.fundedBy,
    code: state.code,
    titleEn: state.titleEn,
    titleNe: state.titleNe,
    descriptionEn: state.descriptionEn,
    descriptionNe: state.descriptionNe,
    discountType: state.discountType,
    discountValue: state.discountValue,
    maxDiscountAmount: state.maxDiscountAmount,
    minOrderAmount: state.minOrderAmount,
    appliesTo: appliesToFor(state.targets),
    targets: state.targets,
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    usageLimitTotal: state.usageLimitTotal,
    usageLimitPerUser: state.usageLimitPerUser,
    firstOrderOnly: state.firstOrderOnly,
    isActive: state.isActive,
  };
}

/** Row to wire shape, field by field — never a spread of the row. */
export function toOfferResponse(row: OfferCrudRow): OfferResponse {
  return {
    id: row.id,
    scope: row.scope,
    storeId: row.store_id,
    createdBy: row.created_by,
    fundedBy: row.funded_by,
    code: row.code,
    autoApplied: row.code === null,
    titleEn: row.title_en,
    titleNe: row.title_ne,
    descriptionEn: row.description_en,
    descriptionNe: row.description_ne,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscountAmount: row.max_discount_amount,
    minOrderAmount: row.min_order_amount,
    appliesTo: row.applies_to,
    targets: row.targets,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    usageLimitTotal: row.usage_limit_total,
    usageLimitPerUser: row.usage_limit_per_user,
    usedCount: row.used_count,
    firstOrderOnly: row.first_order_only,
    approval: row.approval,
    approvedBy: row.approved_by,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The public shape: catalog summary plus description/start/targets/auto flag. */
export function toPublicOffer(row: OfferCrudRow): PublicOffer {
  return {
    id: row.id,
    scope: row.scope,
    code: row.code,
    titleEn: row.title_en,
    titleNe: row.title_ne,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscountAmount: row.max_discount_amount,
    minOrderAmount: row.min_order_amount,
    appliesTo: row.applies_to,
    firstOrderOnly: row.first_order_only,
    endsAt: row.ends_at.toISOString(),
    descriptionEn: row.description_en,
    descriptionNe: row.description_ne,
    startsAt: row.starts_at.toISOString(),
    autoApplied: row.code === null,
    targets: row.targets,
  };
}
