import { Injectable } from '@nestjs/common';
import { TERMINAL_ORDER_STATUSES, type AccountStatus, type UserRole } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { RiderDeletionRequestRow } from '../users/users.repository.js';
import type { AdminUserSearch, AnonymisationFacts } from './admin-users.rules.js';

/**
 * The admin user statements (T7.01): the searchable list, the
 * detail aggregates, the anonymisation blocker facts, and the
 * scrub writes.
 *
 * No statement here selects `password_hash`, and nothing touches
 * `user_mfa` / `user_recovery_codes` directly — credential
 * removal goes through the `revoke_user_credentials()` definer
 * function (0017), because `app_backend` deliberately has no
 * DELETE on those tables. The phone column IS selected (the
 * service masks it to last-4 before anything crosses the wire);
 * it is never logged and never audited (0017 redacts it from
 * the trigger payloads too).
 *
 * Every read filters `deleted_at IS NULL`: an anonymised
 * account is absent from admin surfaces exactly like a missing
 * one, which is what makes the scrubbed row's retained facts
 * (role, timestamps) unreachable rather than merely unlisted.
 */

/** One account as the admin list renders it (phone masked upstream). */
export interface AdminUserListRow extends Row {
  id: string;
  role: string;
  full_name: string;
  phone: string;
  status: string;
  preferred_language: string;
  created_at: Date;
  last_login_at: Date | null;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

export interface AdminUserListFilters {
  role?: UserRole;
  status?: Exclude<AccountStatus, 'deleted'>;
  search?: AdminUserSearch;
}

/** The detail read's account row, before linkage aggregates. */
export interface AdminUserDetailRow extends Row {
  id: string;
  role: string;
  full_name: string;
  phone: string;
  email: string | null;
  status: string;
  preferred_language: string;
  phone_verified_at: Date | null;
  email_verified_at: Date | null;
  created_at: Date;
  last_login_at: Date | null;
  wallet_balance: string;
  temporary_deleted_at: Date | null;
  temporary_deleted_reason: string | null;
}

/** One rider in the Temporary Deleted section (phone masked upstream). */
export interface TemporaryDeletedRiderRow extends Row {
  id: string;
  full_name: string;
  phone: string;
  temporary_deleted_at: Date;
  temporary_deleted_by: string;
  temporary_deleted_reason: string;
}

/** One deletion request as the admin queue reads it (phone masked upstream). */
export interface AdminDeletionRequestRow extends RiderDeletionRequestRow {
  rider_name: string;
  rider_phone: string;
}

export interface OrderCountsRow extends Row {
  capacity: 'customer' | 'store' | 'rider';
  total: number;
  open: number;
  delivered: number;
}

export interface StoreLinkRow extends Row {
  id: string;
  name_en: string;
  name_ne: string;
  slug: string;
  status: string;
  is_open: boolean;
}

export interface StaffLinkRow extends Row {
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_status: string;
  role: string;
}

export interface RiderLinkRow extends Row {
  id: string;
  kyc_status: string;
  status: string;
  vehicle_type: string;
  total_deliveries: number;
  rating_avg: string;
}

/** What one anonymisation scrubbed, for the audit row's counts. */
export interface AnonymisationScrubCounts {
  storesClosed: number;
  staffLinksRemoved: number;
  offersDeactivated: number;
  riderScrubbed: boolean;
  riderDocumentsRemoved: number;
  assignmentsCancelled: number;
  notificationsRemoved: number;
  favoritesRemoved: number;
  cartsAbandoned: number;
  otpCodesRemoved: number;
  mfaRemoved: boolean;
  recoveryCodesRemoved: number;
}

/**
 * The sentinel phone an anonymised account (and its stores)
 * carries. Satisfies `chk_phone_format`; the partial unique
 * indexes only cover live rows, so every anonymised account can
 * share it, and auth lookups filter `deleted_at IS NULL`, so it
 * can never be signed into. Same sentinel idea as the deleted
 * address's (0, 0) pin (T2.15).
 */
export const ANONYMISED_PHONE = '+9770000000000';

const LIST_COLUMNS = `id, role, full_name, phone, status, preferred_language,
  created_at, last_login_at,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

@Injectable()
export class AdminUsersRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of live accounts, newest first. Filters are
   * allowlisted enums bound as parameters; the search is the
   * classified shape from the rules file — a phone suffix
   * compares against the stored number's digits (so `4567`,
   * `9812344567` and `+9779812344567` all find the same
   * account), text is an escaped ILIKE substring of name/email.
   * The cursor is the `(created_at, id)` row comparison at
   * microsecond precision, descending.
   */
  async list(
    filters: AdminUserListFilters,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<AdminUserListRow[]> {
    const search = filters.search;
    return this.db.query<AdminUserListRow>(
      `SELECT ${LIST_COLUMNS} FROM users
        WHERE deleted_at IS NULL
          AND temporary_deleted_at IS NULL
          AND ($1::user_role IS NULL OR role = $1)
          AND ($2::account_status IS NULL OR status = $2)
          AND ($3::text IS NULL
               OR right(regexp_replace(phone, '[^0-9]', '', 'g'), length($3)) = $3)
          AND ($4::text IS NULL
               OR full_name ILIKE $4 ESCAPE '\\'
               OR email::text ILIKE $4 ESCAPE '\\')
          AND ($5::timestamptz IS NULL OR (created_at, id) < ($5::timestamptz, $6::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT $7`,
      [
        filters.role ?? null,
        filters.status ?? null,
        search?.kind === 'phoneSuffix' ? search.digits : null,
        search?.kind === 'text' ? search.pattern : null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** One live account with its wallet balance, or null. */
  async findDetail(userId: string): Promise<AdminUserDetailRow | null> {
    return this.db.queryOne<AdminUserDetailRow>(
      `SELECT u.id, u.role, u.full_name, u.phone, u.email, u.status,
              u.preferred_language, u.phone_verified_at, u.email_verified_at,
              u.created_at, u.last_login_at,
              u.temporary_deleted_at, u.temporary_deleted_reason,
              COALESCE(w.balance, 0)::numeric(12,2)::text AS wallet_balance
         FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id
        WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [userId],
    );
  }

  /**
   * Order counts in the three capacities, one statement: as the
   * customer, across every live store the account owns, and as
   * the linked rider. `open` is non-terminal — the shared
   * `TERMINAL_ORDER_STATUSES` bound as parameters, the same
   * definition deletion blocking uses.
   */
  async orderCounts(userId: string): Promise<OrderCountsRow[]> {
    return this.db.query<OrderCountsRow>(
      `SELECT 'customer' AS capacity,
              count(*)::int AS total,
              count(*) FILTER (WHERE status NOT IN ($2, $3, $4))::int AS open,
              count(*) FILTER (WHERE status = 'delivered')::int AS delivered
         FROM orders WHERE customer_id = $1
       UNION ALL
       SELECT 'store',
              count(*)::int,
              count(*) FILTER (WHERE o.status NOT IN ($2, $3, $4))::int,
              count(*) FILTER (WHERE o.status = 'delivered')::int
         FROM orders o
         JOIN stores s ON s.id = o.store_id
        WHERE s.owner_id = $1 AND s.deleted_at IS NULL
       UNION ALL
       SELECT 'rider',
              count(*)::int,
              count(*) FILTER (WHERE o.status NOT IN ($2, $3, $4))::int,
              count(*) FILTER (WHERE o.status = 'delivered')::int
         FROM orders o
         JOIN riders r ON r.id = o.rider_id
        WHERE r.user_id = $1`,
      [userId, ...TERMINAL_ORDER_STATUSES],
    );
  }

  /** Live stores the account owns, oldest first. */
  async ownedStores(userId: string): Promise<StoreLinkRow[]> {
    return this.db.query<StoreLinkRow>(
      `SELECT id, name_en, name_ne, slug, status, is_open
         FROM stores
        WHERE owner_id = $1 AND deleted_at IS NULL
        ORDER BY created_at ASC, id ASC`,
      [userId],
    );
  }

  /** Live stores the account staffs, oldest link first. */
  async staffStores(userId: string): Promise<StaffLinkRow[]> {
    return this.db.query<StaffLinkRow>(
      `SELECT s.id AS store_id, s.name_en AS store_name_en,
              s.name_ne AS store_name_ne, s.status AS store_status,
              ss.role
         FROM store_staff ss
         JOIN stores s ON s.id = ss.store_id
        WHERE ss.user_id = $1 AND s.deleted_at IS NULL
        ORDER BY ss.created_at ASC, ss.id ASC`,
      [userId],
    );
  }

  /** The linked rider profile summary, or null. No identity columns. */
  async riderLink(userId: string): Promise<RiderLinkRow | null> {
    return this.db.queryOne<RiderLinkRow>(
      `SELECT id, kyc_status, status, vehicle_type, total_deliveries,
              rating_avg::text AS rating_avg
         FROM riders WHERE user_id = $1`,
      [userId],
    );
  }

  /**
   * Every anonymisation blocker fact for one account, gathered
   * inside the caller's transaction (the user row is already
   * locked, so a concurrent order placement / payout request
   * serialises against this judgement the same way it does
   * against customer self-delete).
   *
   * Money definitions follow the surfaces that own them:
   * unpaid earnings are `pending`/`approved` (the
   * `v_rider_balance` definition), COD outstanding is that
   * view's figure, a reserved package is a live (unexpired)
   * hold, `riderOnline` is `online`/`busy` (a working rider
   * cannot be deleted — suspend is the reversible tool),
   * unsettled settlement is open batches plus
   * delivered orders with no live payout item (the settlement
   * candidates definition, T6.09). Refunds/returns/payments
   * count in every capacity the account touches — its own
   * orders and its stores' orders — because either side
   * stranding a claim is the failure being prevented.
   */
  async anonymisationFacts(
    client: TxClient,
    userId: string,
    options: { lockRider?: boolean } = {},
  ): Promise<AnonymisationFacts> {
    // The rider row lock (the old rider self-delete pattern):
    // reserve/confirm, delivery execution and payout requests
    // lock that row before writing, so they serialise against
    // this judgement instead of landing a reservation, earning
    // or payout after the check — after the anonymisation
    // transaction commits they re-read an offline, KYC-expired
    // rider and refuse. Read-only callers (the admin deletion-
    // request list computing blockers) pass `lockRider: false`:
    // `FOR UPDATE` is refused inside a read-only transaction,
    // and a list is a snapshot, not a judgement to act on.
    if (options.lockRider ?? true) {
      await client.query(`SELECT id FROM riders WHERE user_id = $1 FOR UPDATE`, [userId]);
    }
    const { rows } = await client.query<
      Row & {
        open_customer_orders: number;
        open_store_orders: number;
        active_deliveries: number;
        reserved_packages: number;
        rider_online: boolean;
        unpaid_earnings: number;
        open_payouts: number;
        cod_outstanding: string;
        unsettled_settlements: number;
        wallet_balance: string;
        pending_refunds: number;
        open_returns: number;
        pending_payments: number;
      }
    >(
      `WITH owned AS (
         SELECT id FROM stores WHERE owner_id = $1 AND deleted_at IS NULL
       ),
       rider AS (SELECT id FROM riders WHERE user_id = $1)
       SELECT
         (SELECT count(*)::int FROM orders
           WHERE customer_id = $1 AND status NOT IN ($2, $3, $4))
           AS open_customer_orders,
         (SELECT count(*)::int FROM orders
           WHERE store_id IN (SELECT id FROM owned)
             AND status NOT IN ($2, $3, $4))
           AS open_store_orders,
         (SELECT count(*)::int FROM orders
           WHERE rider_id IN (SELECT id FROM rider)
             AND status NOT IN ($2, $3, $4))
           AS active_deliveries,
         (SELECT count(*)::int FROM package_reservations
           WHERE rider_id IN (SELECT id FROM rider)
             AND status = 'reserved' AND expires_at > now())
           AS reserved_packages,
         EXISTS (SELECT 1 FROM riders
                  WHERE user_id = $1 AND status IN ('online', 'busy'))
           AS rider_online,
         (SELECT count(*)::int FROM rider_earnings
           WHERE rider_id IN (SELECT id FROM rider)
             AND status IN ('pending', 'approved'))
           AS unpaid_earnings,
         (SELECT count(*)::int FROM rider_payouts
           WHERE rider_id IN (SELECT id FROM rider)
             AND status IN ('requested', 'processing'))
           AS open_payouts,
         COALESCE((SELECT cod_outstanding::numeric(12,2)::text FROM v_rider_balance
                    WHERE rider_id IN (SELECT id FROM rider)), '0.00')
           AS cod_outstanding,
         ((SELECT count(*)::int FROM store_payouts
            WHERE store_id IN (SELECT id FROM owned)
              AND status IN ('pending', 'processing'))
          + (SELECT count(*)::int FROM orders o
              WHERE o.store_id IN (SELECT id FROM owned)
                AND o.status = 'delivered'
                AND NOT EXISTS (
                  SELECT 1 FROM store_payout_items i
                   WHERE i.order_id = o.id AND i.released_at IS NULL)))
           AS unsettled_settlements,
         COALESCE((SELECT balance::numeric(12,2)::text FROM wallets WHERE user_id = $1), '0.00')
           AS wallet_balance,
         (SELECT count(*)::int FROM refunds r
           JOIN orders o ON o.id = r.order_id
           WHERE r.status = 'pending'
             AND (o.customer_id = $1 OR o.store_id IN (SELECT id FROM owned)))
           AS pending_refunds,
         (SELECT count(*)::int FROM return_requests rr
           JOIN orders o ON o.id = rr.order_id
           WHERE rr.status IN ('requested', 'approved', 'pickup_scheduled', 'received')
             AND (rr.customer_id = $1 OR o.store_id IN (SELECT id FROM owned)))
           AS open_returns,
         (SELECT count(*)::int FROM payments p
           LEFT JOIN orders o ON o.id = p.order_id
           WHERE p.status = 'pending'
             AND (p.user_id = $1 OR o.customer_id = $1
                  OR o.store_id IN (SELECT id FROM owned)))
           AS pending_payments`,
      [userId, ...TERMINAL_ORDER_STATUSES],
    );
    const row = rows[0] as NonNullable<(typeof rows)[0]>;
    return {
      openCustomerOrders: row.open_customer_orders,
      openStoreOrders: row.open_store_orders,
      activeDeliveries: row.active_deliveries,
      reservedPackages: row.reserved_packages,
      riderOnline: row.rider_online,
      unpaidEarnings: row.unpaid_earnings,
      openPayouts: row.open_payouts,
      codOutstanding: row.cod_outstanding,
      unsettledSettlements: row.unsettled_settlements,
      walletBalance: row.wallet_balance,
      pendingRefunds: row.pending_refunds,
      openReturns: row.open_returns,
      pendingPayments: row.pending_payments,
    };
  }

  /**
   * The scrub itself, minus the user row / addresses / device
   * tokens / sessions (the service composes those from the
   * shared users repository + session service, the customer
   * self-delete composition). Runs in the caller's transaction
   * under the user-row lock; `phone` is the number being erased,
   * needed to clear its unconsumed OTP rows before the user row
   * stops carrying it.
   *
   * Order matters only where constraints demand it: the rider
   * goes offline in the same UPDATE that expires KYC
   * (`chk_online_requires_kyc`), stores close with `is_open`
   * false (`chk_store_open_only_when_approved`).
   */
  async scrubLinkages(
    client: TxClient,
    userId: string,
    phone: string,
  ): Promise<AnonymisationScrubCounts> {
    const count = async (sql: string, params: unknown[]): Promise<number> => {
      const { rows } = await client.query<{ id: string }>(sql, params);
      return rows.length;
    };

    // Owned stores close and lose their contact identifiers.
    // Names/slug/address stay: business record, order history,
    // and the slug stays squatted so nobody re-registers as the
    // erased store (ADR 0023). deleted_at is NOT set — orders,
    // settlements and reviews keep their foreign keys honest.
    const storesClosed = await count(
      `UPDATE stores
          SET status = 'closed',
              is_open = false,
              phone = $2,
              email = NULL,
              registration_number = NULL
        WHERE owner_id = $1 AND deleted_at IS NULL
        RETURNING id`,
      [userId, ANONYMISED_PHONE],
    );

    // Staff links go both ways: the account staffs nothing, and
    // its closed stores keep no console access for anyone.
    const staffLinksRemoved = await count(
      `DELETE FROM store_staff
        WHERE user_id = $1
           OR store_id IN (SELECT id FROM stores WHERE owner_id = $1)
        RETURNING id`,
      [userId],
    );

    const offersDeactivated = await count(
      `UPDATE offers SET is_active = false
        WHERE is_active
          AND store_id IN (SELECT id FROM stores WHERE owner_id = $1)
        RETURNING id`,
      [userId],
    );

    // The rider profile: offline, KYC expired, pins and address
    // sentinel-scrubbed, identity enc/hash overwritten with
    // fresh random bytes (sha256 of a new UUID — core Postgres,
    // no pgcrypto dependency) so the same citizenship/license
    // can onboard again under a new account, plate replaced
    // with a unique tombstone. Earnings/payouts/deliveries rows
    // are untouched financial history.
    const riderRows = await count(
      `UPDATE riders
          SET status = 'offline',
              kyc_status = 'expired',
              kyc_rejection_reason = NULL,
              current_location = NULL,
              location_updated_at = NULL,
              address_text = 'Deleted address',
              home_location = ST_SetSRID(ST_MakePoint(0, 0), 4326)::geography,
              citizenship_no_enc = sha256(gen_random_uuid()::text::bytea),
              citizenship_no_hash = sha256(gen_random_uuid()::text::bytea),
              license_no_enc = sha256(gen_random_uuid()::text::bytea),
              license_no_hash = sha256(gen_random_uuid()::text::bytea),
              vehicle_number = 'DELETED-' || left(id::text, 8)
        WHERE user_id = $1
        RETURNING id`,
      [userId],
    );

    // Document rows go, so no signed URL can be minted for them
    // again; the stored files themselves are an ops sweep
    // (phase7-notes §1) — there is no storage-delete port yet.
    const riderDocumentsRemoved = await count(
      `DELETE FROM rider_documents
        WHERE rider_id IN (SELECT id FROM riders WHERE user_id = $1)
        RETURNING rider_id AS id`,
      [userId],
    );

    // Open dispatch offers are cancelled, not blocking: an
    // unaccepted offer is no commitment, and leaving it live
    // would offer work to an erased rider until it expires.
    const assignmentsCancelled = await count(
      `UPDATE rider_assignments
          SET status = 'cancelled', responded_at = now()
        WHERE status = 'offered'
          AND rider_id IN (SELECT id FROM riders WHERE user_id = $1)
        RETURNING id`,
      [userId],
    );

    const notificationsRemoved = await count(
      `DELETE FROM notifications WHERE user_id = $1 RETURNING id`,
      [userId],
    );
    const favoritesRemoved = await count(
      `DELETE FROM favorites WHERE customer_id = $1 RETURNING customer_id AS id`,
      [userId],
    );
    const cartsAbandoned = await count(
      `UPDATE carts SET status = 'abandoned'
        WHERE customer_id = $1 AND status = 'active'
        RETURNING id`,
      [userId],
    );
    const otpCodesRemoved = await count(
      `DELETE FROM otp_codes
        WHERE phone = $1 AND consumed_at IS NULL
        RETURNING id`,
      [phone],
    );

    // Credential material, through the definer function (0017):
    // app_backend has no DELETE on user_mfa/user_recovery_codes.
    const { rows: credentialRows } = await client.query<{
      result: { mfaRemoved: boolean; recoveryCodesRemoved: number };
    }>(`SELECT revoke_user_credentials($1) AS result`, [userId]);
    const credentials = credentialRows[0]?.result ?? {
      mfaRemoved: false,
      recoveryCodesRemoved: 0,
    };

    return {
      storesClosed,
      staffLinksRemoved,
      offersDeactivated,
      riderScrubbed: riderRows > 0,
      riderDocumentsRemoved,
      assignmentsCancelled,
      notificationsRemoved,
      favoritesRemoved,
      cartsAbandoned,
      otpCodesRemoved,
      mfaRemoved: credentials.mfaRemoved,
      recoveryCodesRemoved: credentials.recoveryCodesRemoved,
    };
  }

  /**
   * The admin deletion-request queue (0035): newest first,
   * optionally one status, capped — a support queue worked by
   * hand, not an export. The rider's name/phone ride along (the
   * service masks the phone); after an approval the user row is
   * anonymised, so an approved row reads "Deleted user" with the
   * sentinel phone — the request history survives the erasure
   * without retaining the identity.
   */
  async listDeletionRequests(
    status: string | undefined,
    limit: number,
  ): Promise<AdminDeletionRequestRow[]> {
    return this.db.query<AdminDeletionRequestRow>(
      `SELECT r.id, r.rider_user_id, r.reason, r.status, r.reviewed_by,
              r.review_reason, r.reviewed_at, r.created_at, r.updated_at,
              u.full_name AS rider_name, u.phone AS rider_phone
         FROM rider_deletion_requests r
         JOIN users u ON u.id = r.rider_user_id
        WHERE ($1::text IS NULL OR r.status = $1)
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $2`,
      [status ?? null, limit],
    );
  }

  /**
   * One deletion request, locked for the caller's transaction —
   * approve/reject serialise against each other and against the
   * rider cancelling, so a request is decided exactly once.
   */
  async lockDeletionRequest(
    client: TxClient,
    requestId: string,
  ): Promise<RiderDeletionRequestRow | null> {
    const { rows } = await client.query<RiderDeletionRequestRow>(
      `SELECT id, rider_user_id, reason, status, reviewed_by, review_reason,
              reviewed_at, created_at, updated_at
         FROM rider_deletion_requests
        WHERE id = $1
        FOR UPDATE`,
      [requestId],
    );
    return rows[0] ?? null;
  }

  /**
   * Records the admin decision on a pending request. The
   * `status = 'pending'` guard is the database-side twin of the
   * service check; null means it was already decided/cancelled.
   */
  async markDeletionRequestReviewed(
    client: TxClient,
    requestId: string,
    decision: 'approved' | 'rejected',
    reviewedBy: string,
    reviewReason: string | null,
  ): Promise<RiderDeletionRequestRow | null> {
    const { rows } = await client.query<RiderDeletionRequestRow>(
      `UPDATE rider_deletion_requests
          SET status = $2, reviewed_by = $3, review_reason = $4,
              reviewed_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING id, rider_user_id, reason, status, reviewed_by,
                  review_reason, reviewed_at, created_at, updated_at`,
      [requestId, decision, reviewedBy, reviewReason],
    );
    return rows[0] ?? null;
  }

  /**
   * The Temporary Deleted section (0035): trashed riders,
   * newest first, capped like the deletion-request queue. The
   * phone rides along for masking upstream; permanent blockers
   * are computed by the service from `anonymisationFacts`.
   */
  async listTemporaryDeletedRiders(limit: number): Promise<TemporaryDeletedRiderRow[]> {
    return this.db.query<TemporaryDeletedRiderRow>(
      `SELECT id, full_name, phone, temporary_deleted_at,
              temporary_deleted_by, temporary_deleted_reason
         FROM users
        WHERE role = 'rider'
          AND deleted_at IS NULL
          AND temporary_deleted_at IS NOT NULL
        ORDER BY temporary_deleted_at DESC, id DESC
        LIMIT $1`,
      [limit],
    );
  }

  /**
   * Approves a still-pending deletion request as a side effect
   * of permanent delete: the rider asked, the admin finished
   * both stages — the request history must not stay pending
   * against an anonymised account. Returns whether one flipped.
   */
  async approvePendingDeletionRequest(
    client: TxClient,
    riderUserId: string,
    reviewedBy: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE rider_deletion_requests
          SET status = 'approved', reviewed_by = $2, reviewed_at = now()
        WHERE rider_user_id = $1 AND status = 'pending'
        RETURNING id`,
      [riderUserId, reviewedBy],
    );
    return rows.length > 0;
  }

  /**
   * Anonymises the account row itself — the admin-mediated
   * counterpart of `UsersRepository.anonymiseForDeletion`, one
   * step stronger: the phone is sentinel-scrubbed too (customer
   * self-delete keeps it as contact of record; an admin erasure
   * is the platform removing the identifier, ADR 0023), and
   * verification/login stamps go with it. Role, language and
   * timestamps stay — they are the anonymised row's remaining
   * accounting shape, and role is immutable by trigger anyway.
   */
  async anonymiseUserRow(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users
          SET status = 'deleted',
              deleted_at = now(),
              full_name = 'Deleted user',
              phone = $2,
              email = NULL,
              password_hash = NULL,
              phone_verified_at = NULL,
              email_verified_at = NULL,
              failed_login_count = 0,
              locked_until = NULL,
              last_login_at = NULL,
              temporary_deleted_at = NULL,
              temporary_deleted_by = NULL,
              temporary_deleted_reason = NULL
        WHERE id = $1
          AND deleted_at IS NULL
        RETURNING id`,
      [userId, ANONYMISED_PHONE],
    );
    return rows.length === 1;
  }
}
