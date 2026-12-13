import { Injectable } from '@nestjs/common';
import { DbService, type TxClient } from '../../db/db.service.js';
import type { StoreStatus } from '../../openapi/schemas/stores.schema.js';
import type { StoreRow } from '../stores/stores.repository.js';

/**
 * The admin store statements (T3.10): the approval-queue list, the
 * detail read, and the locked transition/commission writes.
 *
 * Every read carries the owner account facts and the live
 * product/staff counts an admin reviews before deciding, in the same
 * statement — a queue page must not fan out into per-store queries.
 * Soft-deleted stores are excluded everywhere: owner deletion is
 * terminal and the audit trail is where a deleted store is reviewed.
 *
 * `staff_role` is always null here (the caller is an admin, never
 * staff in this view) so the row satisfies `StoreRow` and the shared
 * `toStoreResponse` mapper renders `myRole: 'admin'`.
 */

export interface AdminStoreRow extends StoreRow {
  owner_full_name: string;
  owner_phone: string;
  owner_status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
  product_count: number;
  staff_count: number;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

const ADMIN_STORE_COLUMNS = `s.id, s.owner_id, s.name_en, s.name_ne, s.slug,
  s.description_en, s.description_ne, s.phone, s.email,
  s.address_text, s.address_text_ne, s.district, s.municipality, s.ward_no,
  ST_Y(s.location::geometry) AS latitude,
  ST_X(s.location::geometry) AS longitude,
  s.logo_url, s.banner_url, s.registration_number, s.status,
  s.approved_by, s.approved_at, s.is_open,
  s.min_order_amount, s.free_delivery_above, s.max_delivery_distance_m,
  s.avg_prep_minutes, s.timezone, s.commission_rate, s.rating_avg,
  s.rating_count, NULL::varchar AS staff_role, s.created_at, s.updated_at,
  u.full_name AS owner_full_name, u.phone AS owner_phone,
  u.status AS owner_status,
  (SELECT count(*)::int FROM products p
    WHERE p.store_id = s.id AND p.deleted_at IS NULL) AS product_count,
  (SELECT count(*)::int FROM store_staff ss
    WHERE ss.store_id = s.id) AS staff_count,
  to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

const ADMIN_STORE_FROM = `FROM stores s
  JOIN users u ON u.id = s.owner_id`;

@Injectable()
export class AdminStoresRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of live stores, oldest first — the approval
   * queue is worked front to back, so `pending` stores surface in
   * application order. The cursor is the `(created_at, id)` row
   * comparison; `created_at_cursor` round-trips at microsecond
   * precision so same-millisecond stores cannot skip or repeat.
   */
  async list(
    status: StoreStatus | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<AdminStoreRow[]> {
    return this.db.query<AdminStoreRow>(
      `SELECT ${ADMIN_STORE_COLUMNS} ${ADMIN_STORE_FROM}
        WHERE s.deleted_at IS NULL
          AND ($1::store_status IS NULL OR s.status = $1)
          AND ($2::timestamptz IS NULL OR (s.created_at, s.id) > ($2::timestamptz, $3::uuid))
        ORDER BY s.created_at ASC, s.id ASC
        LIMIT $4`,
      [status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** One live store with owner/counts, or null. */
  async findById(storeId: string): Promise<AdminStoreRow | null> {
    return this.db.queryOne<AdminStoreRow>(
      `SELECT ${ADMIN_STORE_COLUMNS} ${ADMIN_STORE_FROM}
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId],
    );
  }

  /** One live store, locked for the transaction (decisions serialize on it). */
  async lockById(client: TxClient, storeId: string): Promise<AdminStoreRow | null> {
    const { rows } = await client.query<AdminStoreRow>(
      `SELECT ${ADMIN_STORE_COLUMNS} ${ADMIN_STORE_FROM}
        WHERE s.id = $1 AND s.deleted_at IS NULL
        FOR UPDATE OF s`,
      [storeId],
    );
    return rows[0] ?? null;
  }

  /**
   * Applies a status transition in ONE statement. Suspend/close set
   * `is_open = false` alongside the status, so the check constraint
   * is satisfied by the new row (roadmap: "forces is_open=false
   * first") and the audit trigger fires once, not once per column.
   * Approve stamps `approved_by`/`approved_at` and leaves `is_open`
   * alone — approval never opens the store.
   *
   * The `status = ANY($from)` predicate is the race backstop behind
   * the service's locked-row check: if the row moved anyway, zero
   * rows update and the service answers the conflict. Returns the
   * re-read row, or null when the predicate refused.
   */
  async transition(
    client: TxClient,
    storeId: string,
    action: 'approve' | 'suspend' | 'close',
    from: readonly StoreStatus[],
    adminId: string,
  ): Promise<AdminStoreRow | null> {
    const sets =
      action === 'approve'
        ? `status = 'approved', approved_by = $3, approved_at = now()`
        : action === 'suspend'
          ? `status = 'suspended', is_open = false`
          : `status = 'closed', is_open = false`;
    const params: unknown[] =
      action === 'approve' ? [storeId, [...from], adminId] : [storeId, [...from]];
    const { rows } = await client.query<{ id: string }>(
      `UPDATE stores SET ${sets}
        WHERE id = $1 AND deleted_at IS NULL AND status = ANY($2::store_status[])
        RETURNING id`,
      params,
    );
    if (rows.length === 0) return null;
    return this.lockById(client, storeId);
  }

  /**
   * Sets the commission rate. A changed rate is audited by the DB
   * trigger (`stores.update`, full row diff); an unchanged rate
   * updates the row to itself and the trigger's WHEN clause stays
   * silent — a no-op success with no audit row, by design.
   */
  async updateCommission(
    client: TxClient,
    storeId: string,
    commissionRate: string,
  ): Promise<AdminStoreRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE stores SET commission_rate = $2::numeric
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id`,
      [storeId, commissionRate],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, storeId);
  }
}
