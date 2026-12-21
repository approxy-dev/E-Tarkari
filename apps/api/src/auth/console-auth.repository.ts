import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../db/db.service.js';

/**
 * The `users`, `user_mfa` and `user_recovery_codes` statements console auth
 * needs.
 *
 * Privilege facts this file is shaped by (migration `0003`):
 *
 *   - `app_backend` cannot `DELETE` from `user_mfa`, so enrollment is an
 *     upsert that replaces the secret in place, never a delete-and-insert.
 *   - `app_backend` cannot `UPDATE` or `DELETE` `user_recovery_codes`, so a
 *     code is consumed only through the `consume_recovery_code()` SECURITY
 *     DEFINER function, which makes single-use atomic in the database, and
 *     a previous enrollment's codes are invalidated only through
 *     `revoke_recovery_codes()` (migration `0004`, T3.01) — still not a
 *     wider grant.
 *
 * Every lookup filters `deleted_at IS NULL` (phone/email are unique only
 * among live users) and, where the console is the audience, the console role
 * set — a customer row must be indistinguishable from no row at all.
 */

/** Roles that sign in through the console. */
export const CONSOLE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
export type ConsoleRole = (typeof CONSOLE_ROLES)[number];

/** A live console user, including the credential columns login judges. */
export interface ConsoleUserRow extends Row {
  id: string;
  phone: string;
  email: string | null;
  full_name: string;
  role: string;
  status: string;
  preferred_language: string;
  password_hash: string | null;
  failed_login_count: number;
  locked_until: Date | null;
}

const USER_COLUMNS =
  'id, phone, email, full_name, role, status, preferred_language, ' +
  'password_hash, failed_login_count, locked_until';

/** A `user_mfa` row. `secret_enc` is ciphertext; it never leaves the service. */
export interface MfaRow extends Row {
  user_id: string;
  secret_enc: Buffer;
  enabled_at: Date | null;
  last_used_step: string;
  /** Rotation secret awaiting confirmation (0024); null when none. */
  pending_secret_enc: Buffer | null;
  pending_created_at: Date | null;
}

@Injectable()
export class ConsoleAuthRepository {
  constructor(private readonly db: DbService) {}

  /** The live console account for a normalized phone, or null. */
  async findByPhone(phone: string): Promise<ConsoleUserRow | null> {
    return this.db.queryOne<ConsoleUserRow>(
      `SELECT ${USER_COLUMNS}
         FROM users
        WHERE phone = $1
          AND deleted_at IS NULL
          AND role = ANY($2::user_role[])`,
      [phone, [...CONSOLE_ROLES]],
    );
  }

  /**
   * The live console account for an email, or null.
   *
   * `email` is `citext`, so the comparison is case-insensitive in the
   * database; the caller lowercases only for the rate-limit key, never as a
   * substitute for the column type.
   */
  async findByEmail(email: string): Promise<ConsoleUserRow | null> {
    return this.db.queryOne<ConsoleUserRow>(
      `SELECT ${USER_COLUMNS}
         FROM users
        WHERE email = $1::citext
          AND deleted_at IS NULL
          AND role = ANY($2::user_role[])`,
      [email, [...CONSOLE_ROLES]],
    );
  }

  /** The live user by id, any role — the caller checks the role it needs. */
  async findById(userId: string): Promise<ConsoleUserRow | null> {
    return this.db.queryOne<ConsoleUserRow>(
      `SELECT ${USER_COLUMNS}
         FROM users
        WHERE id = $1
          AND deleted_at IS NULL`,
      [userId],
    );
  }

  /** The live account for a phone, any role. For password reset's role check. */
  async findAnyByPhone(phone: string): Promise<ConsoleUserRow | null> {
    return this.db.queryOne<ConsoleUserRow>(
      `SELECT ${USER_COLUMNS}
         FROM users
        WHERE phone = $1
          AND deleted_at IS NULL`,
      [phone],
    );
  }

  async findAnyByEmail(email: string): Promise<ConsoleUserRow | null> {
    return this.db.queryOne<ConsoleUserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE email = $1 AND deleted_at IS NULL`,
      [email],
    );
  }

  /**
   * Inserts a self-registered store owner.
   *
   * The id is caller-generated and doubles as the `withTx` actor, as in
   * mobile signup. `phone_verified_at` is set because the signup OTP proved
   * possession; `email_verified_at` is not — nothing has proved the email,
   * and claiming otherwise would let a later "verified email" check trust a
   * value the registrant merely typed. A duplicate phone or email raises
   * the mapped `PHONE_TAKEN`/`EMAIL_TAKEN`.
   */
  async insertStoreOwner(
    client: TxClient,
    input: {
      id: string;
      phone: string;
      email: string;
      verifiedChannel?: 'email' | 'sms';
      fullName: string;
      passwordHash: string;
    },
  ): Promise<ConsoleUserRow> {
    const { rows } = await client.query<ConsoleUserRow>(
      `INSERT INTO users
              (id, phone, email, password_hash, full_name, role, status,
               preferred_language, phone_verified_at, email_verified_at,
               last_login_at, failed_login_count)
       VALUES ($1, $2, $3, $4, $5, 'store_owner', 'active', 'ne',
               CASE WHEN $6 = 'sms' THEN now() END,
               CASE WHEN $6 = 'email' THEN now() END,
               now(), 0)
       RETURNING ${USER_COLUMNS}`,
      [
        input.id,
        input.phone,
        input.email,
        input.passwordHash,
        input.fullName,
        input.verifiedChannel ?? 'email',
      ],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into users returned no row');
    return row;
  }

  /**
   * Records one failed password attempt, locking at the threshold.
   *
   * A single atomic `UPDATE`, for the same reason the OTP attempt counter is
   * one statement: a read-then-write would let concurrent guesses share an
   * increment and the five-attempt lock would never engage under parallel
   * attack. At the threshold the counter resets to zero and `locked_until`
   * is set, so the account starts clean when the lock expires instead of
   * re-locking on the next single mistake.
   */
  async recordFailedLogin(
    client: TxClient,
    userId: string,
    threshold: number,
    lockMinutes: number,
  ): Promise<{ failedLoginCount: number; lockedUntil: Date | null }> {
    const { rows } = await client.query<{
      failed_login_count: number;
      locked_until: Date | null;
    }>(
      `UPDATE users
          SET failed_login_count = CASE
                WHEN failed_login_count + 1 >= $2 THEN 0
                ELSE failed_login_count + 1
              END,
              locked_until = CASE
                WHEN failed_login_count + 1 >= $2
                  THEN now() + make_interval(mins => $3)
                ELSE locked_until
              END
        WHERE id = $1
          AND deleted_at IS NULL
        RETURNING failed_login_count, locked_until`,
      [userId, threshold, lockMinutes],
    );
    const row = rows[0];
    if (!row) throw new Error('failed-login update matched no live user');
    return { failedLoginCount: row.failed_login_count, lockedUntil: row.locked_until };
  }

  /**
   * Clears the failure counter after a correct password.
   *
   * Separate from `touchLogin`: when a second factor is still owed, the
   * password was proved (so the counter resets) but no login has completed
   * (so `last_login_at` does not move).
   */
  async resetFailedLogins(client: TxClient, userId: string): Promise<void> {
    await client.query(
      `UPDATE users
          SET failed_login_count = 0,
              locked_until = NULL
        WHERE id = $1
          AND deleted_at IS NULL`,
      [userId],
    );
  }

  /** Records a completed login. False when the account vanished mid-flow. */
  async touchLogin(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users
          SET last_login_at = now(),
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
   * Sets a new password hash, clearing any lockout.
   *
   * Used by both reset (OTP-proved) and change (current-password-proved);
   * the proof differs, the write does not. Clearing the lock is part of the
   * reset contract — a user who reset because they were locked out must be
   * able to sign in with the new password immediately.
   */
  async setPasswordHash(client: TxClient, userId: string, passwordHash: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users
          SET password_hash = $2,
              failed_login_count = 0,
              locked_until = NULL
        WHERE id = $1
          AND deleted_at IS NULL
        RETURNING id`,
      [userId, passwordHash],
    );
    return rows.length === 1;
  }

  /** The MFA row for a user, or null when they never started enrollment. */
  async findMfa(userId: string): Promise<MfaRow | null> {
    return this.db.queryOne<MfaRow>(
      `SELECT user_id, secret_enc, enabled_at, last_used_step::text AS last_used_step,
              pending_secret_enc, pending_created_at
         FROM user_mfa
        WHERE user_id = $1`,
      [userId],
    );
  }

  /**
   * Creates or replaces the unconfirmed MFA secret (first enrollment).
   *
   * Only called when no enabled factor exists: rotating an enabled
   * factor goes through `setPendingRotationMfa`, which leaves the
   * working secret untouched until confirm. The pending-rotation
   * columns are cleared here so a stale rotation secret can never
   * outlive a fresh first-time enrollment.
   */
  async upsertPendingMfa(client: TxClient, userId: string, secretEnc: Buffer): Promise<void> {
    await client.query(
      `INSERT INTO user_mfa (user_id, secret_enc, enabled_at, last_used_step)
       VALUES ($1, $2, NULL, 0)
       ON CONFLICT (user_id) DO UPDATE
          SET secret_enc = EXCLUDED.secret_enc,
              enabled_at = NULL,
              last_used_step = 0,
              pending_secret_enc = NULL,
              pending_created_at = NULL`,
      [userId, secretEnc],
    );
  }

  /**
   * Stores a rotation secret beside the enabled factor (0024).
   *
   * Guarded on `enabled_at IS NOT NULL`: this statement must never be
   * the way a first enrollment is created, and the enabled secret,
   * `enabled_at` and `last_used_step` are deliberately not touched —
   * the current authenticator keeps working until confirm swaps the
   * pending secret in. Starting rotation again replaces the pending
   * secret (the service re-proves password + current factor first).
   * Returns whether a row matched.
   */
  async setPendingRotationMfa(
    client: TxClient,
    userId: string,
    pendingSecretEnc: Buffer,
  ): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE user_mfa
          SET pending_secret_enc = $2,
              pending_created_at = now()
        WHERE user_id = $1
          AND enabled_at IS NOT NULL
        RETURNING user_id`,
      [userId, pendingSecretEnc],
    );
    return rows.length === 1;
  }

  /**
   * Confirms enrollment: sets `enabled_at` and records the confirming step.
   *
   * Guarded on `enabled_at IS NULL` and on the exact ciphertext the caller
   * verified against, so two concurrent confirms — or a confirm racing a
   * fresh enrollment start — resolve to exactly one winner. The confirming
   * step becomes `last_used_step`, so the code that confirmed enrollment
   * cannot be replayed as the first login code. Returns whether this call
   * was the winner.
   */
  async confirmMfa(
    client: TxClient,
    input: { userId: string; secretEnc: Buffer; step: number },
  ): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE user_mfa
          SET enabled_at = now(),
              last_used_step = $3,
              pending_secret_enc = NULL,
              pending_created_at = NULL
        WHERE user_id = $1
          AND secret_enc = $2
          AND enabled_at IS NULL
        RETURNING user_id`,
      [input.userId, input.secretEnc, input.step],
    );
    return rows.length === 1;
  }

  /**
   * Confirms a rotation: the pending secret becomes the enabled one.
   *
   * One guarded update swaps `secret_enc`, restamps `enabled_at`,
   * records the confirming step as `last_used_step` (so the confirming
   * code cannot be replayed at login) and clears the pending pair.
   * Guarded on the exact pending ciphertext the caller verified
   * against and on a factor still being enabled, so two concurrent
   * confirms — or a confirm racing a fresh rotation start — resolve
   * to exactly one winner. Returns whether this call won.
   */
  async confirmRotationMfa(
    client: TxClient,
    input: { userId: string; pendingSecretEnc: Buffer; step: number },
  ): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE user_mfa
          SET secret_enc = pending_secret_enc,
              enabled_at = now(),
              last_used_step = $3,
              pending_secret_enc = NULL,
              pending_created_at = NULL
        WHERE user_id = $1
          AND pending_secret_enc = $2
          AND enabled_at IS NOT NULL
        RETURNING user_id`,
      [input.userId, input.pendingSecretEnc, input.step],
    );
    return rows.length === 1;
  }

  /**
   * Advances `last_used_step` for a login code, refusing a replay atomically.
   *
   * The `last_used_step < $2` guard is the replay check, in the database:
   * two concurrent submissions of the same code both match the step in
   * application code, but only the first update succeeds. Checking in
   * application code alone would let both through.
   */
  async advanceMfaStep(client: TxClient, userId: string, step: number): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE user_mfa
          SET last_used_step = $2
        WHERE user_id = $1
          AND enabled_at IS NOT NULL
          AND last_used_step < $2
        RETURNING user_id`,
      [userId, step],
    );
    return rows.length === 1;
  }

  /**
   * Revokes every unused recovery code the user holds, returning the count.
   *
   * Through the `revoke_recovery_codes()` SECURITY DEFINER function (0004):
   * `app_backend` has no DELETE on the table. The function also refuses
   * when the transaction actor (`app.user_id`, set by `withTx`) is somebody
   * else, so a wrong user id here fails loudly instead of revoking a
   * stranger's codes. Spent codes are kept by the function as evidence.
   */
  async revokeRecoveryCodes(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ revoked: number }>(
      `SELECT revoke_recovery_codes($1) AS revoked`,
      [userId],
    );
    return rows[0]?.revoked ?? 0;
  }

  /** Stores the HMAC hashes of freshly generated recovery codes. */
  async insertRecoveryCodes(client: TxClient, userId: string, codeHashes: string[]): Promise<void> {
    for (const codeHash of codeHashes) {
      await client.query(`INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`, [
        userId,
        codeHash,
      ]);
    }
  }

  /**
   * Consumes one recovery code through the SECURITY DEFINER function.
   *
   * True only for the caller that flips `used_at` from NULL; a wrong code, a
   * spent code and a code belonging to another user are all the same false.
   */
  async consumeRecoveryCode(client: TxClient, userId: string, codeHash: string): Promise<boolean> {
    const { rows } = await client.query<{ consumed: boolean }>(
      `SELECT consume_recovery_code($1, $2) AS consumed`,
      [userId, codeHash],
    );
    return rows[0]?.consumed === true;
  }
}

/** Whether a role signs in through the console. */
export function isConsoleRole(role: string): role is ConsoleRole {
  return (CONSOLE_ROLES as readonly string[]).includes(role);
}
