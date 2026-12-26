import { Injectable } from '@nestjs/common';
import { TERMINAL_ORDER_STATUSES } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `users` statements profile, account deletion and admin status need
 * (T2.15), plus the two tables deletion must clean up (`addresses`,
 * `device_tokens`) and the order check that can block it.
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
}

const USER_COLUMNS =
  'id, phone, email, full_name, role, status, preferred_language, phone_verified_at';

/** Open work/money facts that block rider self-deletion. */
export interface RiderDeletionBlockers {
  /** Non-terminal orders assigned to the rider. */
  activeDeliveries: number;
  /** Live (unexpired) package reservations held by the rider. */
  reservedPackages: number;
  /** Rider earnings still `pending`/`approved` (not yet paid out). */
  unpaidEarnings: number;
  /** Rider payouts `requested`/`processing`. */
  openPayouts: number;
  /** COD cash the rider still holds, decimal string; "0.00" when none. */
  codOutstanding: string;
}

/** What one rider scrub removed, for the audit row's counts. */
export interface RiderScrubCounts {
  riderScrubbed: boolean;
  riderDocumentsRemoved: number;
  assignmentsCancelled: number;
  otpCodesRemoved: number;
  mfaRemoved: boolean;
  recoveryCodesRemoved: number;
}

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
   * Open work/money facts that block rider self-deletion, judged
   * in the deletion transaction under the user-row lock. Money
   * definitions are the admin anonymisation ones (ADR 0023):
   * unpaid earnings are `pending`/`approved`, COD outstanding is
   * the `v_rider_balance` figure, an open payout is
   * `requested`/`processing`. A live package reservation blocks
   * too — deleting would strand the package behind a hold nobody
   * can confirm or release; an expired reservation is history
   * and does not. A rider with no `riders` row yet (registered,
   * KYC not submitted) reads all-zero and may delete.
   *
   * The `riders` row is locked first: reserve/confirm, delivery
   * execution and payout requests all lock that row before
   * writing, so they serialise against this judgement instead of
   * landing a reservation, earning or payout after the check —
   * after this transaction commits they re-read an offline,
   * KYC-expired rider and refuse.
   */
  async riderDeletionBlockers(client: TxClient, userId: string): Promise<RiderDeletionBlockers> {
    await client.query(`SELECT id FROM riders WHERE user_id = $1 FOR UPDATE`, [userId]);
    const { rows } = await client.query<{
      active_deliveries: number;
      reserved_packages: number;
      unpaid_earnings: number;
      open_payouts: number;
      cod_outstanding: string;
    }>(
      `WITH rider AS (SELECT id FROM riders WHERE user_id = $1)
       SELECT
         (SELECT count(*)::int FROM orders
           WHERE rider_id IN (SELECT id FROM rider)
             AND status NOT IN ($2, $3, $4))
           AS active_deliveries,
         (SELECT count(*)::int FROM package_reservations
           WHERE rider_id IN (SELECT id FROM rider)
             AND status = 'reserved' AND expires_at > now())
           AS reserved_packages,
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
           AS cod_outstanding`,
      [userId, ...TERMINAL_ORDER_STATUSES],
    );
    const row = rows[0] as NonNullable<(typeof rows)[0]>;
    return {
      activeDeliveries: row.active_deliveries,
      reservedPackages: row.reserved_packages,
      unpaidEarnings: row.unpaid_earnings,
      openPayouts: row.open_payouts,
      codOutstanding: row.cod_outstanding,
    };
  }

  /**
   * Scrubs the rider profile and its identity material, exactly
   * as the admin anonymisation path does (ADR 0023,
   * `AdminUsersRepository.scrubLinkages` rider part): offline,
   * KYC expired, pins/address sentinel-scrubbed, citizenship and
   * licence enc/hash overwritten with fresh random bytes so the
   * same identity can onboard again under a new account, plate
   * replaced with a unique tombstone, document rows deleted so
   * no signed URL can be minted for them again (the stored files
   * are the same ops sweep the admin path leaves), and open
   * dispatch offers cancelled — an unaccepted offer is no
   * commitment, and leaving it live would offer work to an
   * erased rider until it expires. Earnings/payouts/deliveries
   * rows are untouched financial history; the blockers above
   * already proved none of them is still open. Unconsumed OTP
   * rows for the phone and credential material (through the
   * `revoke_user_credentials()` definer, 0017) go too, so
   * nothing sign-in-shaped survives the deletion.
   */
  async scrubRiderForDeletion(
    client: TxClient,
    userId: string,
    phone: string,
  ): Promise<RiderScrubCounts> {
    const count = async (sql: string, params: unknown[]): Promise<number> => {
      const { rows } = await client.query<{ id: string }>(sql, params);
      return rows.length;
    };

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

    const riderDocumentsRemoved = await count(
      `DELETE FROM rider_documents
        WHERE rider_id IN (SELECT id FROM riders WHERE user_id = $1)
        RETURNING rider_id AS id`,
      [userId],
    );

    const assignmentsCancelled = await count(
      `UPDATE rider_assignments
          SET status = 'cancelled', responded_at = now()
        WHERE status = 'offered'
          AND rider_id IN (SELECT id FROM riders WHERE user_id = $1)
        RETURNING id`,
      [userId],
    );

    const otpCodesRemoved = await count(
      `DELETE FROM otp_codes
        WHERE phone = $1 AND consumed_at IS NULL
        RETURNING id`,
      [phone],
    );

    const { rows: credentialRows } = await client.query<{
      result: { mfaRemoved: boolean; recoveryCodesRemoved: number };
    }>(`SELECT revoke_user_credentials($1) AS result`, [userId]);
    const credentials = credentialRows[0]?.result ?? {
      mfaRemoved: false,
      recoveryCodesRemoved: 0,
    };

    return {
      riderScrubbed: riderRows > 0,
      riderDocumentsRemoved,
      assignmentsCancelled,
      otpCodesRemoved,
      mfaRemoved: credentials.mfaRemoved,
      recoveryCodesRemoved: credentials.recoveryCodesRemoved,
    };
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
          AND status IN ('active', 'suspended')
        RETURNING ${USER_COLUMNS}`,
      [userId, status, status === 'active'],
    );
    return rows[0] ?? null;
  }
}
