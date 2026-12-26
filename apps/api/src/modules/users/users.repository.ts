import { Injectable } from '@nestjs/common';
import { TERMINAL_ORDER_STATUSES } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `users` statements profile, account deletion and admin status need
 * (T2.15), plus the two tables deletion must clean up (`addresses`,
 * `device_tokens`), the order check that can block it, and the rider
 * deletion-request rows (0035): a rider cannot self-delete, only ask,
 * so the request lifecycle lives beside the account it concerns.
 *
 * Every lookup filters `deleted_at IS NULL`: phone and email are unique only
 * among live users (partial indexes in `0001`), and a deleted account must
 * answer exactly like a missing one. No statement here selects
 * `password_hash` — nothing in this module may ever see it.
 *
 * Writes take the caller's `TxClient` so the audit trigger sees the actor
 * `withTx` set. The mutating flows lock the user row `FOR UPDATE` first:
 * that one lock serialises profile update, deletion, admin status change
 * and every address mutation for the same user (the addresses repository
 * takes the same lock), which is what makes the address limit and the
 * one-default rule race-safe without an advisory lock or serializable
 * retries.
 */

/** A live user, as the profile and the status flows need it. */
export interface UserRow extends Row {
  id: string;
  phone: string;
  email: string | null;
  full_name: string;
  role: string;
  status: string;
  preferred_language: string;
  phone_verified_at: Date | null;
  /** Stage-1 deletion marker (0035); null unless temporary-deleted. */
  temporary_deleted_at: Date | null;
  temporary_deleted_by: string | null;
  temporary_deleted_reason: string | null;
}

const USER_COLUMNS =
  'id, phone, email, full_name, role, status, preferred_language, phone_verified_at, ' +
  'temporary_deleted_at, temporary_deleted_by, temporary_deleted_reason';

/** One rider deletion request (0035), as stored. */
export interface RiderDeletionRequestRow extends Row {
  id: string;
  rider_user_id: string;
  reason: string | null;
  status: string;
  reviewed_by: string | null;
  review_reason: string | null;
  reviewed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const DELETION_REQUEST_COLUMNS =
  'id, rider_user_id, reason, status, reviewed_by, review_reason, reviewed_at, created_at, updated_at';

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DbService) {}

  /** The caller's own live row, or null when the account is gone. */
  async findLiveById(userId: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
  }

  /**
   * The live row, locked for the rest of the caller's transaction.
   *
   * `FOR UPDATE` outside a transaction locks nothing (T2.11 §16.2), which is
   * why this takes a `TxClient` and has no pool-backed twin. A concurrent
   * mutation of the same user waits here and then re-reads the committed
   * row under READ COMMITTED, so check-then-act sequences built on this
   * lock (active-order check, address count, default switch) cannot
   * interleave.
   */
  async lockLiveById(client: TxClient, userId: string): Promise<UserRow | null> {
    const { rows } = await client.query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Applies a profile patch and returns the updated row.
   *
   * `email` is tri-state, resolved by the service before this call:
   * `undefined` leaves the column (and its verification) alone; a string or
   * null replaces it and clears `email_verified_at`, because the new value
   * has proved nothing about the mailbox. A duplicate live email raises the
   * `uq_users_email` unique violation, which `DbService` maps to
   * `EMAIL_TAKEN`.
   */
  async updateProfile(
    client: TxClient,
    userId: string,
    patch: {
      fullName?: string;
      preferredLanguage?: 'en' | 'ne';
      email?: string | null;
    },
  ): Promise<UserRow | null> {
    const { rows } = await client.query<UserRow>(
      `UPDATE users
          SET full_name = COALESCE($2, full_name),
              preferred_language = COALESCE($3, preferred_language),
              email = CASE WHEN $4 THEN $5 ELSE email END,
              email_verified_at = CASE WHEN $4 THEN NULL ELSE email_verified_at END
        WHERE id = $1
          AND deleted_at IS NULL
        RETURNING ${USER_COLUMNS}`,
      [
        userId,
        patch.fullName ?? null,
        patch.preferredLanguage ?? null,
        patch.email !== undefined,
        patch.email ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether the customer has an order that is not finished.
   *
   * Terminal is exactly `delivered`, `cancelled`, `rejected` — the shared
   * `TERMINAL_ORDER_STATUSES`, verified against the `order_status` enum
   * (spec §2.4) — passed as bind parameters so the list has one home.
   * Everything else (`pending` … `picked_up`) blocks account deletion: the
   * store or rider still has work owed to this account.
   */
  async hasActiveOrders(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found
         FROM orders
        WHERE customer_id = $1
          AND status NOT IN ($2, $3, $4)
        LIMIT 1`,
      [userId, ...TERMINAL_ORDER_STATUSES],
    );
    return rows.length > 0;
  }

  /**
   * Money still in motion for this customer (T11.09): a pending
   * refund or an open return on a finished order. The order itself
   * is terminal, so `hasActiveOrders` passes — but deleting now
   * would strand the refund in a wallet nobody can sign into
   * (COD refunds land as wallet credit), the same blockers the
   * admin anonymisation path refuses on (ADR 0023). Judged in the
   * deletion transaction under the user-row lock.
   */
  async deletionMoneyBlockers(
    client: TxClient,
    userId: string,
  ): Promise<{ pendingRefunds: number; openReturns: number }> {
    const { rows } = await client.query<{ pending_refunds: number; open_returns: number }>(
      `SELECT
         (SELECT count(*)::int FROM refunds r
           JOIN orders o ON o.id = r.order_id
           WHERE r.status = 'pending' AND o.customer_id = $1)
           AS pending_refunds,
         (SELECT count(*)::int FROM return_requests rr
           WHERE rr.status IN ('requested', 'approved', 'pickup_scheduled', 'received')
             AND rr.customer_id = $1)
           AS open_returns`,
      [userId],
    );
    const row = rows[0] as NonNullable<(typeof rows)[0]>;
    return { pendingRefunds: row.pending_refunds, openReturns: row.open_returns };
  }

  /**
   * Anonymises the account row itself (account deletion, T2.15).
   *
   * The row survives — order history references it and accounting needs the
   * foreign key — but nothing identifying does: name replaced, email and
   * password hash removed, lockout state cleared. The phone stays: it is
   * the order-history contact of record, and the partial unique index
   * (`WHERE deleted_at IS NULL`) already lets the same number register a
   * fresh account. `status` and `deleted_at` are both set, because
   * "deleted" is a status value as well as a timestamp (spec §2.4).
   */
  async anonymiseForDeletion(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users
          SET status = 'deleted',
              deleted_at = now(),
              full_name = 'Deleted user',
              email = NULL,
              password_hash = NULL,
              email_verified_at = NULL,
              failed_login_count = 0,
              locked_until = NULL
        WHERE id = $1
          AND deleted_at IS NULL
        RETURNING id`,
      [userId],
    );
    return rows.length === 1;
  }

  /**
   * Soft-deletes and scrubs every saved address of the user.
   *
   * `address_text` and `location` are `NOT NULL`, so they cannot be cleared
   * to null; they are overwritten instead — `'Deleted address'` and the
   * (0, 0) point, a sentinel outside Nepal that no real pin can equal
   * because the API only accepts pins inside the Nepal bounding box.
   * Keeping the real text or pin on a deleted account would retain exactly
   * the home-location data deletion exists to remove. Order rows keep their
   * own delivery snapshot, untouched, for accounting.
   */
  async scrubAddressesForDeletion(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE addresses
          SET deleted_at = now(),
              is_default = false,
              label = NULL,
              recipient_name = NULL,
              recipient_phone = NULL,
              address_text = 'Deleted address',
              landmark = NULL,
              district = NULL,
              municipality = NULL,
              ward_no = NULL,
              tole = NULL,
              location = ST_SetSRID(ST_MakePoint(0, 0), 4326)::geography
        WHERE user_id = $1
          AND deleted_at IS NULL
        RETURNING id`,
      [userId],
    );
    return rows.length;
  }

  /** Removes every push token, so a deleted account receives nothing. */
  async deleteDeviceTokens(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ id: string }>(
      `DELETE FROM device_tokens WHERE user_id = $1 RETURNING id`,
      [userId],
    );
    return rows.length;
  }

  /**
   * Deletes the inbox outright (T11.09): notification params carry
   * store names and amounts, and erasure must not wait for the
   * retention purge's 180/365-day lines. The admin anonymisation
   * path already deletes these rows (ADR 0023); self-delete now
   * matches it.
   */
  async deleteNotifications(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ id: string }>(
      `DELETE FROM notifications WHERE user_id = $1 RETURNING id`,
      [userId],
    );
    return rows.length;
  }

  /** Deletes favourites: preference data with no accounting value. */
  async deleteFavorites(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ customer_id: string }>(
      `DELETE FROM favorites WHERE customer_id = $1 RETURNING customer_id`,
      [userId],
    );
    return rows.length;
  }

  /**
   * The rider's pending deletion request, if any, inside the
   * caller's transaction (the user row is already locked, so a
   * concurrent create/cancel for the same rider serialises here;
   * the partial unique index is the backstop).
   */
  async findPendingDeletionRequest(
    client: TxClient,
    userId: string,
  ): Promise<RiderDeletionRequestRow | null> {
    const { rows } = await client.query<RiderDeletionRequestRow>(
      `SELECT ${DELETION_REQUEST_COLUMNS} FROM rider_deletion_requests
        WHERE rider_user_id = $1 AND status = 'pending'`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /** The rider's latest deletion request, any status, or null. */
  async findLatestDeletionRequest(userId: string): Promise<RiderDeletionRequestRow | null> {
    return this.db.queryOne<RiderDeletionRequestRow>(
      `SELECT ${DELETION_REQUEST_COLUMNS} FROM rider_deletion_requests
        WHERE rider_user_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [userId],
    );
  }

  /** Inserts a pending deletion request and returns it. */
  async insertDeletionRequest(
    client: TxClient,
    userId: string,
    reason: string | null,
  ): Promise<RiderDeletionRequestRow> {
    const { rows } = await client.query<RiderDeletionRequestRow>(
      `INSERT INTO rider_deletion_requests (rider_user_id, reason)
       VALUES ($1, $2)
       RETURNING ${DELETION_REQUEST_COLUMNS}`,
      [userId, reason],
    );
    return rows[0] as RiderDeletionRequestRow;
  }

  /**
   * Withdraws the rider's pending request (stamped, no reviewer —
   * the 0035 constraint shape). Null when none is pending: the
   * service answers 404, so a double-cancel is visible, not a
   * silent success.
   */
  async cancelPendingDeletionRequest(
    client: TxClient,
    userId: string,
  ): Promise<RiderDeletionRequestRow | null> {
    const { rows } = await client.query<RiderDeletionRequestRow>(
      `UPDATE rider_deletion_requests
          SET status = 'cancelled', reviewed_at = now()
        WHERE rider_user_id = $1 AND status = 'pending'
        RETURNING ${DELETION_REQUEST_COLUMNS}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Forces a rider offline (admin suspend — the temporary,
   * reversible deactivation). Mirrors the rider's own go-offline:
   * status flip plus cancelling unaccepted dispatch offers, so
   * dispatch stops waiting on a rider who cannot sign in. An
   * active delivery or a live package reservation is NOT touched:
   * suspending is reversible, and that work/money is exactly what
   * blocks permanent deletion until it settles. Reactivation does
   * not flip the rider back online — they go online themselves.
   */
  async forceRiderOffline(
    client: TxClient,
    userId: string,
  ): Promise<{ forcedOffline: boolean; assignmentsCancelled: number }> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE riders SET status = 'offline'
        WHERE user_id = $1 AND status <> 'offline'
        RETURNING id`,
      [userId],
    );
    const { rows: cancelled } = await client.query<{ id: string }>(
      `UPDATE rider_assignments
          SET status = 'cancelled', responded_at = now()
        WHERE status = 'offered'
          AND rider_id IN (SELECT id FROM riders WHERE user_id = $1)
        RETURNING id`,
      [userId],
    );
    return { forcedOffline: rows.length > 0, assignmentsCancelled: cancelled.length };
  }

  /**
   * Moves a rider to temporary-deleted (stage 1, 0035): account
   * `suspended` (every auth gate already refuses suspended) plus
   * the marker stamps. The guards are the database-side twins of
   * the service checks — live, not already trashed, and in a
   * status that may be trashed (`active`/`suspended`, never
   * `pending_verification`). Nothing is erased; restore reverses
   * exactly this update.
   */
  async temporaryDeleteUser(
    client: TxClient,
    userId: string,
    adminId: string,
    reason: string,
  ): Promise<UserRow | null> {
    const { rows } = await client.query<UserRow>(
      `UPDATE users
          SET status = 'suspended',
              temporary_deleted_at = now(),
              temporary_deleted_by = $2,
              temporary_deleted_reason = $3
        WHERE id = $1
          AND deleted_at IS NULL
          AND temporary_deleted_at IS NULL
          AND status IN ('active', 'suspended')
        RETURNING ${USER_COLUMNS}`,
      [userId, adminId, reason],
    );
    return rows[0] ?? null;
  }

  /**
   * Restores a temporary-deleted rider: active again, marker
   * cleared, login lockout cleared (the reactivation rule). The
   * rider profile stays offline and old sessions stay revoked —
   * restore is an account state, not a session resurrection.
   */
  async restoreTemporaryDeletedUser(client: TxClient, userId: string): Promise<UserRow | null> {
    const { rows } = await client.query<UserRow>(
      `UPDATE users
          SET status = 'active',
              temporary_deleted_at = NULL,
              temporary_deleted_by = NULL,
              temporary_deleted_reason = NULL,
              failed_login_count = 0,
              locked_until = NULL
        WHERE id = $1
          AND deleted_at IS NULL
          AND temporary_deleted_at IS NOT NULL
        RETURNING ${USER_COLUMNS}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Moves an account between `active` and `suspended` (admin, T2.15).
   *
   * Reactivation also clears the login lockout: an account suspended while
   * locked, then reactivated, must be able to sign in — leaving
   * `locked_until` set would make the admin's "active" a lie for the rest
   * of the lock window. The `status IN ('active', 'suspended')` guard is
   * the database-side twin of the service check: a `pending_verification`
   * account can never be activated (or suspended) through here, even by a
   * caller that skipped the service.
   */
  async updateStatus(
    client: TxClient,
    userId: string,
    status: 'active' | 'suspended',
  ): Promise<UserRow | null> {
    const { rows } = await client.query<UserRow>(
      `UPDATE users
          SET status = $2,
              failed_login_count = CASE WHEN $3 THEN 0 ELSE failed_login_count END,
              locked_until = CASE WHEN $3 THEN NULL ELSE locked_until END
        WHERE id = $1
          AND deleted_at IS NULL
          AND temporary_deleted_at IS NULL
          AND status IN ('active', 'suspended')
        RETURNING ${USER_COLUMNS}`,
      [userId, status, status === 'active'],
    );
    return rows[0] ?? null;
  }
}
