import { Injectable } from '@nestjs/common';
import { DbService, type Row } from '../../db/db.service.js';

/**
 * The audit-browsing statements (T7.05): two read-only keyset
 * lists over `audit_logs`, newest first.
 *
 * `app_backend` holds SELECT (and INSERT, for the writers) on
 * `audit_logs`; UPDATE/DELETE are revoked (0002) and the
 * append-only trigger refuses them anyway — there is no write
 * statement in this file and none may be added. The actor join
 * selects only the summary columns (role, name, phone for
 * masking upstream); no credential column is ever selected.
 * `ip_address` is deliberately not selected: who acted and
 * what changed is the browsing surface, the forensic IP stays
 * in the table for ops.
 *
 * Ordering is `(created_at, id)` descending — `id` is the
 * BIGSERIAL tiebreaker, carried in the cursor as a string so
 * it round-trips exactly past JS number precision. The
 * indexes behind the filters: `idx_audit_entity` and
 * `idx_audit_actor` (0001) for entity/actor pages, and 0018's
 * `idx_audit_created` / `idx_audit_action_created` for the
 * unfiltered, date-bounded and action-filtered walks, which
 * previously had no index but the primary key.
 */

/** One audit row as stored, plus its actor summary columns. */
export interface AuditLogRow extends Row {
  /** BIGSERIAL as text: exact past JS number precision. */
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_data: unknown;
  new_data: unknown;
  created_at: Date;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
  actor_user_id: string | null;
  actor_role: string | null;
  actor_name: string | null;
  actor_phone: string | null;
}

/** The allowlisted filters; absent means unfiltered on that axis. */
export interface AuditListFilters {
  entityType?: string;
  entityId?: string;
  actorId?: string;
  action?: string;
  /** Inclusive lower bound on `created_at` (ISO instant). */
  from?: string;
  /** Exclusive upper bound on `created_at` (ISO instant). */
  to?: string;
}

export interface AuditCursor {
  c: string;
  id: string;
}

/** The caller's relationship to a live store (the settlement pattern). */
export interface StoreAccessFactsRow extends Row {
  owner_id: string;
  staff_role: 'manager' | 'staff' | null;
}

const AUDIT_SELECT = `
  SELECT a.id::text AS id, a.action, a.entity_type, a.entity_id,
         a.old_data, a.new_data, a.created_at,
         to_char(a.created_at AT TIME ZONE 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor,
         a.actor_user_id,
         u.role AS actor_role, u.full_name AS actor_name,
         u.phone AS actor_phone
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_user_id`;

/**
 * The filter predicates, shared by both lists. Every value is
 * a bound parameter; the allowlists that produced them live
 * in the query schema (`audit-browsing.rules.ts`), never in
 * string-built SQL. `$1`–`$8` are the filters and cursor; the
 * store list binds its store id at `$9` and the limit at
 * `$10`, the admin list the limit at `$9`.
 */
const FILTER_WHERE = `
   WHERE ($1::text IS NULL OR a.entity_type = $1)
     AND ($2::uuid IS NULL OR a.entity_id = $2)
     AND ($3::uuid IS NULL OR a.actor_user_id = $3)
     AND ($4::text IS NULL OR a.action = $4)
     AND ($5::timestamptz IS NULL OR a.created_at >= $5)
     AND ($6::timestamptz IS NULL OR a.created_at < $6)
     AND ($7::timestamptz IS NULL
          OR (a.created_at, a.id) < ($7::timestamptz, $8::bigint))`;

/**
 * Which audit rows belong to a store (T7.05), judged by the
 * entity row's current ownership — one EXISTS per store-owned
 * entity type, mirroring `STORE_AUDIT_ENTITY_TYPES` in the
 * rules file. Coverage: the store itself (API `store` and
 * trigger `stores`, staff events included — they are written
 * against the store entity), its products, variants (both
 * spellings), inventory thresholds (entity id is the
 * product), stock batches, offers (both spellings; platform
 * offers have a null `store_id` and belong to no store),
 * orders, and everything hanging off an order (payments,
 * refunds, returns, reviews, assignments), and settlements
 * (both spellings).
 *
 * Judged by current rows, not payload copies: a product,
 * variant, offer or batch is soft-deleted/deactivated/discarded
 * rather than row-deleted, and orders, refunds, returns and
 * settlements are never deleted, so every entity that ever
 * belonged to the store still resolves. The one loss is an
 * entity row removed out of band (ops SQL) — its audit rows
 * leave the store scope but remain in the admin list, which
 * is the safe direction for a scope predicate to fail.
 */
const STORE_SCOPE = `
     AND (
       (a.entity_type IN ('store', 'stores') AND a.entity_id = $9)
       OR (a.entity_type = 'product' AND EXISTS (
             SELECT 1 FROM products p
              WHERE p.id = a.entity_id AND p.store_id = $9))
       OR (a.entity_type IN ('variant', 'product_variants') AND EXISTS (
             SELECT 1 FROM product_variants v
               JOIN products p ON p.id = v.product_id
              WHERE v.id = a.entity_id AND p.store_id = $9))
       OR (a.entity_type = 'inventory' AND EXISTS (
             SELECT 1 FROM products p
              WHERE p.id = a.entity_id AND p.store_id = $9))
       OR (a.entity_type = 'batch' AND EXISTS (
             SELECT 1 FROM stock_batches b
               JOIN products p ON p.id = b.product_id
              WHERE b.id = a.entity_id AND p.store_id = $9))
       OR (a.entity_type IN ('offer', 'offers') AND EXISTS (
             SELECT 1 FROM offers o
              WHERE o.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'order' AND EXISTS (
             SELECT 1 FROM orders o
              WHERE o.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'payment' AND EXISTS (
             SELECT 1 FROM payments pay
               JOIN orders o ON o.id = pay.order_id
              WHERE pay.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'refund' AND EXISTS (
             SELECT 1 FROM refunds r
               JOIN orders o ON o.id = r.order_id
              WHERE r.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'return' AND EXISTS (
             SELECT 1 FROM return_requests rr
               JOIN orders o ON o.id = rr.order_id
              WHERE rr.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'review' AND EXISTS (
             SELECT 1 FROM reviews rv
               JOIN orders o ON o.id = rv.order_id
              WHERE rv.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type = 'assignment' AND EXISTS (
             SELECT 1 FROM rider_assignments ra
               JOIN orders o ON o.id = ra.order_id
              WHERE ra.id = a.entity_id AND o.store_id = $9))
       OR (a.entity_type IN ('settlement', 'store_payouts') AND EXISTS (
             SELECT 1 FROM store_payouts sp
              WHERE sp.id = a.entity_id AND sp.store_id = $9))
     )`;

function filterParams(filters: AuditListFilters, cursor: AuditCursor | null): unknown[] {
  return [
    filters.entityType ?? null,
    filters.entityId ?? null,
    filters.actorId ?? null,
    filters.action ?? null,
    filters.from ?? null,
    filters.to ?? null,
    cursor?.c ?? null,
    cursor?.id ?? null,
  ];
}

@Injectable()
export class AuditBrowsingRepository {
  constructor(private readonly db: DbService) {}

  /** One keyset page of the whole trail, newest first (admin). */
  async listAdmin(
    filters: AuditListFilters,
    cursor: AuditCursor | null,
    fetchLimit: number,
  ): Promise<AuditLogRow[]> {
    return this.db.query<AuditLogRow>(
      `${AUDIT_SELECT} ${FILTER_WHERE}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $9`,
      [...filterParams(filters, cursor), fetchLimit],
    );
  }

  /** One keyset page of one store's trail, newest first. */
  async listStore(
    storeId: string,
    filters: AuditListFilters,
    cursor: AuditCursor | null,
    fetchLimit: number,
  ): Promise<AuditLogRow[]> {
    return this.db.query<AuditLogRow>(
      `${AUDIT_SELECT} ${FILTER_WHERE} ${STORE_SCOPE}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $10`,
      [...filterParams(filters, cursor), storeId, fetchLimit],
    );
  }

  /**
   * The caller's relationship to a live store: owner id and
   * staff role in one read, null when the store does not
   * exist (or is deleted). The service pairs it with
   * `assertStoreAccess`, which decides the 404 shape; this
   * decides owner/manager vs plain staff.
   */
  async storeAccessFacts(storeId: string, userId: string): Promise<StoreAccessFactsRow | null> {
    return this.db.queryOne<StoreAccessFactsRow>(
      `SELECT s.owner_id, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, userId],
    );
  }

  /** Whether a live store exists (the admin existence judgement). */
  async storeExists(storeId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ found: number }>(
      'SELECT 1 AS found FROM stores WHERE id = $1 AND deleted_at IS NULL',
      [storeId],
    );
    return row !== null;
  }
}
