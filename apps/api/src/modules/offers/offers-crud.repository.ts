import { Injectable } from '@nestjs/common';
import type {
  ApprovalStatus,
  DiscountType,
  OfferFunder,
  OfferScope,
  OfferTarget as AppliesTo,
} from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { OfferTargetRef } from './offers.rules.js';

/**
 * The offer CRUD statements (T4.06). Discount reads stay in
 * `offers.repository.ts`; this file owns management/public list
 * reads and every write.
 *
 * Writes are whole-row: the service merges PATCH onto the locked
 * current row and validates the merged state (`offers.rules.ts`),
 * so the UPDATE binds every column and there is no partial-update
 * allowlist to drift. Targets replace wholesale in the same
 * transaction (delete + insert) — at most 100 rows, and a
 * diffing writer would buy nothing.
 *
 * List orderings: public soonest-ending first (the catalog
 * summary's order), management/admin newest first. Cursors carry
 * microsecond timestamps formatted in SQL, as everywhere.
 */

export interface OfferStoreRow extends Row {
  id: string;
  owner_id: string;
  status: string;
  staff_role: 'manager' | 'staff' | null;
}

export interface OfferCrudRow extends Row {
  id: string;
  scope: OfferScope;
  store_id: string | null;
  created_by: string;
  funded_by: OfferFunder;
  code: string | null;
  title_en: string;
  title_ne: string;
  description_en: string | null;
  description_ne: string | null;
  discount_type: DiscountType;
  discount_value: string;
  max_discount_amount: string | null;
  min_order_amount: string;
  applies_to: AppliesTo;
  targets: OfferTargetRef[];
  starts_at: Date;
  ends_at: Date;
  usage_limit_total: number | null;
  usage_limit_per_user: number | null;
  used_count: number;
  first_order_only: boolean;
  approval: ApprovalStatus;
  approved_by: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  created_at_cursor: string;
  ends_at_cursor: string;
}

/** Whole-row write fields, already validated by the service. */
/** A public offer row plus its store summary columns (T8.04). */
export interface PublicOfferDetailRow extends OfferCrudRow {
  store_summary_id: string | null;
  store_slug: string | null;
  store_name_en: string | null;
  store_name_ne: string | null;
  store_open_now: boolean | null;
}

export interface OfferWriteFields {
  scope: OfferScope;
  storeId: string | null;
  createdBy: string;
  fundedBy: OfferFunder;
  code: string | null;
  titleEn: string;
  titleNe: string;
  descriptionEn: string | null;
  descriptionNe: string | null;
  discountType: DiscountType;
  discountValue: string;
  maxDiscountAmount: string | null;
  minOrderAmount: string;
  appliesTo: AppliesTo;
  targets: OfferTargetRef[];
  startsAt: Date;
  endsAt: Date;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  firstOrderOnly: boolean;
  approval: ApprovalStatus;
  approvedBy: string | null;
  isActive: boolean;
}

export interface ProductTargetState {
  id: string;
  storeId: string;
  deleted: boolean;
}

const CURSOR_TS = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const OFFER_COLUMNS = `
  o.id, o.scope, o.store_id, o.created_by, o.funded_by, o.code,
  o.title_en, o.title_ne, o.description_en, o.description_ne,
  o.discount_type, o.discount_value::text AS discount_value,
  o.max_discount_amount::text AS max_discount_amount,
  o.min_order_amount::text AS min_order_amount,
  o.applies_to,
  COALESCE((
    SELECT jsonb_agg(
             jsonb_build_object(
               'type', CASE WHEN t.product_id IS NOT NULL THEN 'product' ELSE 'category' END,
               'id', COALESCE(t.product_id, t.category_id))
             ORDER BY CASE WHEN t.product_id IS NOT NULL THEN 'product' ELSE 'category' END,
                      COALESCE(t.product_id, t.category_id))
      FROM offer_targets t WHERE t.offer_id = o.id
  ), '[]'::jsonb) AS targets,
  o.starts_at, o.ends_at, o.usage_limit_total, o.usage_limit_per_user,
  o.used_count, o.first_order_only, o.approval, o.approved_by,
  o.is_active, o.created_at, o.updated_at,
  ${CURSOR_TS('o.created_at')} AS created_at_cursor,
  ${CURSOR_TS('o.ends_at')} AS ends_at_cursor`;

@Injectable()
export class OffersCrudRepository {
  constructor(private readonly db: DbService) {}

  /** The store plus the caller's staff role in it (the products shape). */
  async findStore(storeId: string, callerId: string | null): Promise<OfferStoreRow | null> {
    return this.db.queryOne<OfferStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2::uuid
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** As {@link findStore}, locking the store row for the write transaction. */
  async lockStore(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<OfferStoreRow | null> {
    const { rows } = await client.query<OfferStoreRow>(
      `SELECT s.id, s.owner_id, s.status, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL
        FOR UPDATE OF s`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  async findById(id: string): Promise<OfferCrudRow | null> {
    return this.db.queryOne<OfferCrudRow>(`SELECT ${OFFER_COLUMNS} FROM offers o WHERE o.id = $1`, [
      id,
    ]);
  }

  /** Locks the offer row, then reads it whole (targets included). */
  async lockById(client: TxClient, id: string): Promise<OfferCrudRow | null> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM offers WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (rows.length === 0) return null;
    return this.findByIdTx(client, id);
  }

  private async findByIdTx(client: TxClient, id: string): Promise<OfferCrudRow | null> {
    const { rows } = await client.query<OfferCrudRow>(
      `SELECT ${OFFER_COLUMNS} FROM offers o WHERE o.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * The public list for one approved store: approved, active,
   * in-window, not total-exhausted, this store's plus platform —
   * the catalog summary's applicability, soonest-ending first.
   * `ends_at > now()` (advertising stops at the end instant;
   * redemption stays inclusive, T4.05 §5.2).
   */
  async listPublic(
    storeId: string,
    cursor: { e: string; id: string } | null,
    fetchLimit: number,
  ): Promise<OfferCrudRow[]> {
    return this.db.query<OfferCrudRow>(
      `SELECT ${OFFER_COLUMNS}
         FROM offers o
        WHERE o.is_active AND o.approval = 'approved'
          AND o.starts_at <= now() AND o.ends_at > now()
          AND (o.usage_limit_total IS NULL OR o.used_count < o.usage_limit_total)
          AND (o.scope = 'platform' OR o.store_id = $1)
          AND ($2::timestamptz IS NULL OR (o.ends_at, o.id) > ($2::timestamptz, $3::uuid))
        ORDER BY o.ends_at ASC, o.id ASC
        LIMIT $4`,
      [storeId, cursor?.e ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /**
   * One currently-public offer by id (T8.04 banner landing): the
   * public list's applicability (approved, active, in-window, not
   * total-exhausted) plus, for a store offer, an approved live
   * store — joined for the slug summary. A platform offer needs no
   * store. Anything else is null, the service's one 404.
   */
  async findPublicById(id: string): Promise<PublicOfferDetailRow | null> {
    return this.db.queryOne<PublicOfferDetailRow>(
      `SELECT ${OFFER_COLUMNS},
              s.id AS store_summary_id, s.slug AS store_slug,
              s.name_en AS store_name_en, s.name_ne AS store_name_ne,
              CASE WHEN s.id IS NULL THEN NULL ELSE store_is_open_now(s.id) END AS store_open_now
         FROM offers o
         LEFT JOIN stores s
           ON s.id = o.store_id AND s.status = 'approved' AND s.deleted_at IS NULL
        WHERE o.id = $1
          AND o.is_active AND o.approval = 'approved'
          AND o.starts_at <= now() AND o.ends_at > now()
          AND (o.usage_limit_total IS NULL OR o.used_count < o.usage_limit_total)
          AND (o.scope = 'platform' OR s.id IS NOT NULL)`,
      [id],
    );
  }

  /** The management list for one store: every state, newest first. */
  async listForStore(
    storeId: string,
    approval: ApprovalStatus | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<OfferCrudRow[]> {
    return this.db.query<OfferCrudRow>(
      `SELECT ${OFFER_COLUMNS}
         FROM offers o
        WHERE o.scope = 'store' AND o.store_id = $1
          AND ($2::approval_status IS NULL OR o.approval = $2::approval_status)
          AND ($3::timestamptz IS NULL OR (o.created_at, o.id) < ($3::timestamptz, $4::uuid))
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT $5`,
      [storeId, approval ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /**
   * The admin list: every scope, filtered. Newest first by
   * default (the original list); `order: 'oldest'` walks the
   * approval queue front to back like every other admin queue
   * (T7.04) — the direction is an allowlisted enum mapped to
   * constant fragments, never caller text.
   */
  async listAdmin(
    filters: {
      scope?: OfferScope;
      approval?: ApprovalStatus;
      storeId?: string;
      order?: 'newest' | 'oldest';
    },
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<OfferCrudRow[]> {
    const oldest = filters.order === 'oldest';
    const comparison = oldest ? '>' : '<';
    const direction = oldest ? 'ASC' : 'DESC';
    return this.db.query<OfferCrudRow>(
      `SELECT ${OFFER_COLUMNS}
         FROM offers o
        WHERE ($1::offer_scope IS NULL OR o.scope = $1::offer_scope)
          AND ($2::approval_status IS NULL OR o.approval = $2::approval_status)
          AND ($3::uuid IS NULL OR o.store_id = $3::uuid)
          AND ($4::timestamptz IS NULL
               OR (o.created_at, o.id) ${comparison} ($4::timestamptz, $5::uuid))
        ORDER BY o.created_at ${direction}, o.id ${direction}
        LIMIT $6`,
      [
        filters.scope ?? null,
        filters.approval ?? null,
        filters.storeId ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** Whether another offer already holds this code (global, case-insensitive). */
  async codeTaken(client: TxClient, code: string, exceptOfferId?: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM offers
        WHERE code IS NOT NULL AND upper(code) = upper($1)
          AND ($2::uuid IS NULL OR id <> $2::uuid)
        LIMIT 1`,
      [code, exceptOfferId ?? null],
    );
    return rows.length === 1;
  }

  /** Existence/ownership facts for product targets, keyed by id. */
  async productTargetStates(
    client: TxClient,
    productIds: readonly string[],
  ): Promise<Map<string, ProductTargetState>> {
    if (productIds.length === 0) return new Map();
    const { rows } = await client.query<{ id: string; store_id: string; deleted: boolean }>(
      `SELECT id, store_id, deleted_at IS NOT NULL AS deleted
         FROM products WHERE id = ANY($1::uuid[])`,
      [[...productIds]],
    );
    return new Map(
      rows.map((row) => [row.id, { id: row.id, storeId: row.store_id, deleted: row.deleted }]),
    );
  }

  /** Which of these category ids exist. */
  async existingCategoryIds(
    client: TxClient,
    categoryIds: readonly string[],
  ): Promise<Set<string>> {
    if (categoryIds.length === 0) return new Set();
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM categories WHERE id = ANY($1::uuid[])',
      [[...categoryIds]],
    );
    return new Set(rows.map((row) => row.id));
  }

  async insert(client: TxClient, fields: OfferWriteFields): Promise<OfferCrudRow> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO offers (scope, store_id, created_by, funded_by, code,
                           title_en, title_ne, description_en, description_ne,
                           discount_type, discount_value, max_discount_amount,
                           min_order_amount, applies_to, starts_at, ends_at,
                           usage_limit_total, usage_limit_per_user,
                           first_order_only, approval, approved_by, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, $16, $17, $18, $19, $20, $21, $22)
       RETURNING id`,
      writeParams(fields),
    );
    const id = rows[0]?.id as string;
    await this.insertTargets(client, id, fields.targets);
    return (await this.findByIdTx(client, id)) as OfferCrudRow;
  }

  /** Whole-row update plus wholesale target replacement. */
  async update(client: TxClient, id: string, fields: OfferWriteFields): Promise<OfferCrudRow> {
    await client.query(
      `UPDATE offers
          SET scope = $2, store_id = $3, created_by = $4, funded_by = $5,
              code = $6, title_en = $7, title_ne = $8,
              description_en = $9, description_ne = $10,
              discount_type = $11, discount_value = $12,
              max_discount_amount = $13, min_order_amount = $14,
              applies_to = $15, starts_at = $16, ends_at = $17,
              usage_limit_total = $18, usage_limit_per_user = $19,
              first_order_only = $20, approval = $21, approved_by = $22,
              is_active = $23
        WHERE id = $1`,
      [id, ...writeParams(fields)],
    );
    await client.query('DELETE FROM offer_targets WHERE offer_id = $1', [id]);
    await this.insertTargets(client, id, fields.targets);
    return (await this.findByIdTx(client, id)) as OfferCrudRow;
  }

  /** Approval flip only (approve/reject); targets and terms untouched. */
  async setApproval(
    client: TxClient,
    id: string,
    approval: ApprovalStatus,
    approvedBy: string | null,
  ): Promise<OfferCrudRow> {
    await client.query('UPDATE offers SET approval = $2, approved_by = $3 WHERE id = $1', [
      id,
      approval,
      approvedBy,
    ]);
    return (await this.findByIdTx(client, id)) as OfferCrudRow;
  }

  /** Deactivation flip only (DELETE); redemptions and targets stay. */
  async setActive(client: TxClient, id: string, isActive: boolean): Promise<OfferCrudRow> {
    await client.query('UPDATE offers SET is_active = $2 WHERE id = $1', [id, isActive]);
    return (await this.findByIdTx(client, id)) as OfferCrudRow;
  }

  private async insertTargets(
    client: TxClient,
    offerId: string,
    targets: readonly OfferTargetRef[],
  ): Promise<void> {
    if (targets.length === 0) return;
    // Placeholder positions are generated from the array index only;
    // every value is a bind parameter.
    const values = targets
      .map((_, index) => `($1, $${index * 2 + 2}, $${index * 2 + 3})`)
      .join(', ');
    await client.query(
      `INSERT INTO offer_targets (offer_id, product_id, category_id) VALUES ${values}`,
      [
        offerId,
        ...targets.flatMap((target) =>
          target.type === 'product' ? [target.id, null] : [null, target.id],
        ),
      ],
    );
  }
}

function writeParams(fields: OfferWriteFields): unknown[] {
  return [
    fields.scope,
    fields.storeId,
    fields.createdBy,
    fields.fundedBy,
    fields.code,
    fields.titleEn,
    fields.titleNe,
    fields.descriptionEn,
    fields.descriptionNe,
    fields.discountType,
    fields.discountValue,
    fields.maxDiscountAmount,
    fields.minOrderAmount,
    fields.appliesTo,
    fields.startsAt,
    fields.endsAt,
    fields.usageLimitTotal,
    fields.usageLimitPerUser,
    fields.firstOrderOnly,
    fields.approval,
    fields.approvedBy,
    fields.isActive,
  ];
}
