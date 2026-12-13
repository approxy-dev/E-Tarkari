import { Injectable } from '@nestjs/common';
import type { ValidationFieldError } from '@etarkari/shared/constants';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  BatchListQuery,
  BatchResponse,
  CreateBatchBody,
  NearExpiryItemResponse,
  NearExpiryQuery,
  UpdateBatchBody,
} from '../../openapi/schemas/batches.schema.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';
import {
  addDays,
  batchRuleViolations,
  isCalendarDate,
  isLegalTransition,
  kathmanduDate,
  type BatchRuleState,
} from './batch-rules.js';
import {
  BatchesRepository,
  type BatchFields,
  type BatchRow,
  type BatchStoreRow,
  type NearExpiryRow,
} from './batches.repository.js';

/**
 * Stock batches (T3.09): receiving/expiry visibility per product,
 * plus the store's near-expiry list for the console.
 *
 * Audience: reads (list, detail, near-expiry) are admin, the owner,
 * or **any staff** of the store — plain staff check expiry dates on
 * the shelf. Writes (create, patch, discard) are admin, owner or
 * **manager**; plain staff get 403, a cross-store probe the
 * ownership 404 on every verb, including a product or batch id
 * under the wrong store. Nothing is public: cost price and supplier
 * are the store's business. Writes are allowed in any store status
 * and on an inactive product (receiving before approval/activation,
 * the inventory pattern); a soft-deleted product's batches are 404
 * and absent from near-expiry.
 *
 * **No inventory coupling (G8).** Creating, editing, expiring or
 * discarding a batch never moves `quantity_on_hand`, and sales
 * never decrement `remainingQty` — order sale movements carry no
 * `batch_id` in the pilot. The batch list is what the console picks
 * and writes off by eye; restock/spoilage movements are the stock
 * ledger. Coupling the two (auto-restock on batch create, FEFO
 * decrement on sale) is post-pilot (§13) and must not be smuggled
 * in here: a half-coupled ledger would disagree with both.
 *
 * Lifecycle (`batch_status` = available/depleted/expired/discarded;
 * see `batch-rules.ts` for the transition table): DELETE discards
 * and returns the row, idempotent — the table has no `deleted_at`
 * and order history references batches. Discarded is terminal and
 * immutable. An `available` batch may not be past expiry (Kathmandu
 * day); the daily `batch-expiry` job flips the ones that cross the
 * line, auditing `batch.expire` per batch with a null actor and
 * writing **no** spoilage movement (G8 — a human reconciles).
 *
 * Audit: no trigger exists on `stock_batches`, so create/patch/
 * discard are API-written (`batch.create` / `batch.update`, entity
 * `batch`) inside the write transaction; a no-op PATCH writes
 * nothing. Cost price and supplier values stay out of the payload
 * (margin data) — a change to them is named in the field list only.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The cursor's `received_at`, as the repository formats it (microseconds, UTC). */
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export interface BatchAuditContext {
  ip?: string | null;
}

@Injectable()
export class BatchesService {
  constructor(
    private readonly db: DbService,
    private readonly repo: BatchesRepository,
    private readonly audit: AuditService,
  ) {}

  // ---- reads (admin / owner / any staff) -------------------------------------

  async list(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    query: BatchListQuery,
  ): Promise<CursorPage<BatchResponse>> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!(await this.repo.productInStore(storeId, productId))) {
      throw Errors.notFound('product');
    }
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ e: string; r: string; id: string }>(query.cursor, {
            e: 'string',
            r: 'string',
            id: 'string',
          });
    if (
      cursor !== null &&
      !(
        (cursor.e === 'infinity' || isCalendarDate(cursor.e)) &&
        CURSOR_TIMESTAMP.test(cursor.r) &&
        UUID_SHAPE.test(cursor.id)
      )
    ) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.list(storeId, productId, {
      status: query.status,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toBatchResponse, (row) => ({
      e: row.expiry_date ?? 'infinity',
      r: row.received_at_cursor,
      id: row.id,
    }));
  }

  async get(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    batchId: string,
  ): Promise<BatchResponse> {
    await this.assertReadable(caller, storeId);
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!UUID_SHAPE.test(batchId)) throw Errors.notFound('batch');
    const row = await this.repo.findById(storeId, productId, batchId);
    if (row === null) throw Errors.notFound('batch');
    return toBatchResponse(row);
  }

  /**
   * The console's near-expiry list: `available` batches expiring
   * within `days` (default 7) of the Kathmandu today, overdue
   * included and first. Low stock is the inventory list's
   * `?lowStock=true` filter (T3.08 flag) — the two console lists
   * stay on their own surfaces.
   */
  async listNearExpiry(
    caller: AuthenticatedUser,
    storeId: string,
    query: NearExpiryQuery,
  ): Promise<CursorPage<NearExpiryItemResponse>> {
    await this.assertReadable(caller, storeId);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ e: string; id: string }>(query.cursor, { e: 'string', id: 'string' });
    if (cursor !== null && !(isCalendarDate(cursor.e) && UUID_SHAPE.test(cursor.id))) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const horizon = addDays(kathmanduDate(new Date()), query.days ?? 7);
    const rows = await this.repo.listNearExpiry(storeId, {
      horizon,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toNearExpiryResponse, (row) => ({
      // The query only returns dated batches; the fallback never mints.
      e: row.expiry_date ?? horizon,
      id: row.id,
    }));
  }

  // ---- writes (admin / owner / manager) ---------------------------------------

  async create(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    body: CreateBatchBody,
    context: BatchAuditContext = {},
  ): Promise<BatchResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');

    const fields: Required<Pick<BatchFields, 'quantity' | 'remainingQty' | 'status'>> &
      BatchFields = {
      batchNumber: body.batchNumber ?? null,
      quantity: body.quantity,
      remainingQty: body.remainingQty ?? body.quantity,
      costPrice: body.costPrice ?? null,
      harvestDate: body.harvestDate ?? null,
      expiryDate: body.expiryDate ?? null,
      supplierName: body.supplierName ?? null,
      status: body.status ?? 'available',
    };
    assertRules(ruleState(fields));

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      const created = await this.repo.insert(client, product.id, fields);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.batchCreate,
        entityType: 'batch',
        entityId: created.id,
        data: {
          storeId: store.id,
          productId: product.id,
          quantity: created.quantity,
          remainingQty: created.remaining_qty,
          status: created.status,
          harvestDate: created.harvest_date,
          expiryDate: created.expiry_date,
          hasBatchNumber: created.batch_number !== null,
          hasCostPrice: created.cost_price !== null,
          hasSupplierName: created.supplier_name !== null,
        },
        ip: context.ip ?? null,
      });
      return created;
    });
    return toBatchResponse(row);
  }

  async update(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    batchId: string,
    body: UpdateBatchBody,
    context: BatchAuditContext = {},
  ): Promise<BatchResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!UUID_SHAPE.test(batchId)) throw Errors.notFound('batch');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      const current = await this.repo.lockById(client, product.id, batchId);
      if (current === null) throw Errors.notFound('batch');

      if (current.status === 'discarded') {
        throw Errors.validation([{ field: 'status', rule: 'batch_discarded' }]);
      }
      const fields: BatchFields = { ...body };
      const merged = mergedState(current, fields);
      const violations: ValidationFieldError[] = [];
      if (fields.status !== undefined && !isLegalTransition(current.status, fields.status)) {
        violations.push({ field: 'status', rule: 'illegal_status_transition' });
      }
      violations.push(...batchRuleViolations(merged, kathmanduDate(new Date())));
      if (violations.length > 0) throw Errors.validation(violations);

      const changed = changedFields(current, fields);
      if (changed.length === 0) return current;
      const updated = await this.repo.update(client, product.id, batchId, fields);
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.batchUpdate,
        entityType: 'batch',
        entityId: batchId,
        oldData: auditSlice(current, changed),
        data: {
          storeId: store.id,
          productId: product.id,
          fields: changed,
          ...auditSlice(updated, changed),
        },
        ip: context.ip ?? null,
      });
      return updated;
    });
    return toBatchResponse(row);
  }

  /**
   * Discard (the DELETE verb): the row stays as the disposal
   * record, remainder included — it is the waste quantity a human
   * reconciles with a spoilage movement (G8). Idempotent: deleting
   * a discarded batch answers it unchanged, auditing nothing.
   */
  async remove(
    caller: AuthenticatedUser,
    storeId: string,
    productId: string,
    batchId: string,
    context: BatchAuditContext = {},
  ): Promise<BatchResponse> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(productId)) throw Errors.notFound('product');
    if (!UUID_SHAPE.test(batchId)) throw Errors.notFound('batch');

    const row = await this.db.withTx(caller.id, async (client) => {
      const store = await this.lockWritable(caller, client, storeId);
      const product = await this.lockProduct(client, store.id, productId);
      const current = await this.repo.lockById(client, product.id, batchId);
      if (current === null) throw Errors.notFound('batch');
      if (current.status === 'discarded') return current;
      const updated = await this.repo.update(client, product.id, batchId, {
        status: 'discarded',
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.batchUpdate,
        entityType: 'batch',
        entityId: batchId,
        oldData: { status: current.status },
        data: {
          storeId: store.id,
          productId: product.id,
          fields: ['status'],
          status: 'discarded',
          via: 'delete',
        },
        ip: context.ip ?? null,
      });
      return updated;
    });
    return toBatchResponse(row);
  }

  // ---- internals -----------------------------------------------------------------

  /** Route roles already enforce this; the service repeats it for future callers. */
  private assertWriteRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  /** Admin, owner or any staff may read; everyone else the ownership 404. */
  private async assertReadable(caller: AuthenticatedUser, storeId: string): Promise<void> {
    this.assertWriteRole(caller);
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    const store = await this.repo.findStore(storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role !== null) {
      return;
    }
    ownershipFailure();
  }

  /**
   * Locks the store row and re-verifies write access under the lock:
   * admin, owner or manager. Plain staff get 403; anyone else — and
   * a missing/deleted store — the ownership 404.
   */
  private async lockWritable(
    caller: AuthenticatedUser,
    client: TxClient,
    storeId: string,
  ): Promise<BatchStoreRow> {
    const store = await this.repo.lockStore(client, storeId, caller.id);
    if (store === null) ownershipFailure();
    if (caller.role === 'admin' || store.owner_id === caller.id || store.staff_role === 'manager') {
      return store;
    }
    if (store.staff_role === 'staff') throw Errors.forbidden();
    ownershipFailure();
  }

  /** The live product of this store, locked; cross-store/deleted is 404. */
  private async lockProduct(
    client: TxClient,
    storeId: string,
    productId: string,
  ): Promise<{ id: string }> {
    const product = await this.repo.lockProduct(client, storeId, productId);
    if (product === null) throw Errors.notFound('product');
    return product;
  }
}

/** The rule state of a create's fields (quantity/remainder/status already defaulted). */
function ruleState(
  fields: Required<Pick<BatchFields, 'quantity' | 'remainingQty' | 'status'>> & BatchFields,
): BatchRuleState {
  return {
    quantity: fields.quantity,
    remainingQty: fields.remainingQty,
    status: fields.status,
    harvestDate: fields.harvestDate ?? null,
    expiryDate: fields.expiryDate ?? null,
  };
}

/** The merged state a PATCH would produce — what the rules judge. */
function mergedState(current: BatchRow, fields: BatchFields): BatchRuleState {
  return {
    quantity: fields.quantity ?? current.quantity,
    remainingQty: fields.remainingQty ?? current.remaining_qty,
    status: fields.status ?? current.status,
    harvestDate: fields.harvestDate === undefined ? current.harvest_date : fields.harvestDate,
    expiryDate: fields.expiryDate === undefined ? current.expiry_date : fields.expiryDate,
  };
}

function assertRules(state: BatchRuleState): void {
  const violations = batchRuleViolations(state, kathmanduDate(new Date()));
  if (violations.length > 0) throw Errors.validation(violations);
}

/**
 * Which of the patched fields actually change the row. Decimals
 * compare by value, so `"10"` over `"10.000"` is not a change (the
 * threshold no-op pattern) and a PATCH of only such spellings
 * writes and audits nothing.
 */
function changedFields(current: BatchRow, fields: BatchFields): string[] {
  const changed: string[] = [];
  const check = (field: keyof BatchFields, differs: boolean) => {
    if (fields[field] !== undefined && differs) changed.push(field);
  };
  check('batchNumber', fields.batchNumber !== current.batch_number);
  check(
    'quantity',
    fields.quantity !== undefined &&
      quantityToMilli(fields.quantity) !== quantityToMilli(current.quantity),
  );
  check(
    'remainingQty',
    fields.remainingQty !== undefined &&
      quantityToMilli(fields.remainingQty) !== quantityToMilli(current.remaining_qty),
  );
  check(
    'costPrice',
    (fields.costPrice === null) !== (current.cost_price === null) ||
      (fields.costPrice != null &&
        current.cost_price !== null &&
        moneyToPaisa(fields.costPrice) !== moneyToPaisa(current.cost_price)),
  );
  check('harvestDate', fields.harvestDate !== current.harvest_date);
  check('expiryDate', fields.expiryDate !== current.expiry_date);
  check('supplierName', fields.supplierName !== current.supplier_name);
  check('status', fields.status !== current.status);
  return changed;
}

/**
 * The audit-safe slice of a row for the changed fields: quantities,
 * dates and status with values; cost price and supplier named in
 * the field list only, never valued (margin data).
 */
function auditSlice(row: BatchRow, changed: string[]): Record<string, unknown> {
  const slice: Record<string, unknown> = {};
  for (const field of changed) {
    switch (field) {
      case 'batchNumber':
        slice.batchNumber = row.batch_number;
        break;
      case 'quantity':
        slice.quantity = row.quantity;
        break;
      case 'remainingQty':
        slice.remainingQty = row.remaining_qty;
        break;
      case 'harvestDate':
        slice.harvestDate = row.harvest_date;
        break;
      case 'expiryDate':
        slice.expiryDate = row.expiry_date;
        break;
      case 'status':
        slice.status = row.status;
        break;
      default:
        break;
    }
  }
  return slice;
}

/** Row to wire shape, field by field — never a spread of the row. Decimals stay strings. */
export function toBatchResponse(row: BatchRow): BatchResponse {
  return {
    id: row.id,
    productId: row.product_id,
    batchNumber: row.batch_number,
    quantity: row.quantity,
    remainingQty: row.remaining_qty,
    costPrice: row.cost_price,
    harvestDate: row.harvest_date,
    expiryDate: row.expiry_date,
    status: row.status,
    supplierName: row.supplier_name,
    receivedAt: row.received_at.toISOString(),
  };
}

export function toNearExpiryResponse(row: NearExpiryRow): NearExpiryItemResponse {
  return {
    ...toBatchResponse(row),
    nameEn: row.name_en,
    nameNe: row.name_ne,
    baseUnit: row.base_unit,
  };
}
