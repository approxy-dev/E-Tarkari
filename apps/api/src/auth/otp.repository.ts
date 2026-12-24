import { Injectable } from '@nestjs/common';
import type { OtpPurpose } from '@etarkari/shared/constants';
import { DbService, type Row } from '../db/db.service.js';
import type { OtpChannel } from './otp-identifier.js';

/**
 * Every SQL statement `otp_codes` needs, in one place.
 *
 * ## Why a repository rather than SQL in the service
 *
 * Three of these statements are not ordinary CRUD; they are the concurrency
 * control for OTP verification, and each must be read as a whole to be judged.
 * Keeping them together means a reviewer sees the attempt increment, the
 * consume-with-guard and the invalidation in one screen, instead of each being
 * isolated inside a branch of business logic.
 *
 * ## Rules that hold for every statement here
 *
 *   1. **Bind parameters only.** No identifier or value is interpolated.
 *   2. **The database is the arbiter.** `attempts < $n` and
 *      `consumed_at IS NULL` are conditions in the `WHERE` clause, not checks
 *      performed after a read. A read-then-write would let two concurrent
 *      requests both observe a valid row and both increment past the limit.
 *   3. **`now()` is the database clock**, never the API's. A rolling deploy with
 *      two app servers whose clocks differ by a second must agree on whether a
 *      code has expired.
 */

export type { OtpPurpose };

export type { OtpChannel };

/**
 * A candidate row. `Row` is required: `DbService` constrains its generics to it.
 */
export interface OtpRow extends Row {
  id: string;
  code_hash: string;
}

/** The result of the consume update: whether this call was the one that won. */
export interface ConsumeResult extends Row {
  id: string;
}

/** The result of the count query. `count(*)` is a string in `pg`, by design. */
export interface CountRow extends Row {
  count: string;
}

@Injectable()
export class OtpRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Inserts a code and invalidates every earlier unconsumed one for the same
   * phone and purpose, in **one transaction**.
   *
   * Doing this in a transaction matters: between `UPDATE` and `INSERT` there is
   * a window where the user has no valid code at all. If the insert failed
   * outside a transaction, the previous code would already be dead and the user
   * would be locked out with no way to tell why. Inside it, a failure rolls both
   * back and the old code still works.
   *
   * The `UPDATE` is not `DELETE` because `otp_codes` is the record of "how many
   * codes did we send this phone"; consuming is the right state, and a deleted
   * row cannot answer that later.
   *
   * `actorUserId` is null: the requester may not have an account yet (signup),
   * and the row is not attributed to a user even when one exists, because the
   * `otp_codes` table has no actor column. Passing null here is honest.
   */
  async replaceActive(input: {
    phone?: string;
    email?: string;
    channel?: OtpChannel;
    purpose: OtpPurpose;
    codeHash: string;
    ttlSeconds: number;
  }): Promise<{ id: string }> {
    const channel = input.channel ?? 'sms';
    return this.db.withTx(null, async (client) => {
      await client.query(
        `UPDATE otp_codes
            SET consumed_at = now()
          WHERE channel = $1
            AND purpose = $2
            AND consumed_at IS NULL
            AND (($1 IN ('sms', 'whatsapp') AND phone = $3) OR ($1 = 'email' AND email = $4))`,
        [channel, input.purpose, input.phone ?? null, input.email ?? null],
      );

      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO otp_codes (phone, email, channel, purpose, code_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
         RETURNING id`,
        [
          input.phone ?? null,
          input.email ?? null,
          channel,
          input.purpose,
          input.codeHash,
          input.ttlSeconds,
        ],
      );

      const row = rows[0];
      if (!row) throw new Error('INSERT into otp_codes returned no row');
      return { id: row.id };
    });
  }

  /**
   * Takes one attempt and returns the newest usable code, or null.
   *
   * ## Why this is a single `UPDATE`
   *
   * The spec's algorithm, and the reason for it: the attempt must be spent
   * whether or not the code matches, and it must be spent **atomically with the
   * selection**. Two concurrent requests with a wrong code must consume two
   * attempts, not both read `attempts = 0`, both decide there is room, and both
   * write `attempts = 1`.
   *
   * `attempts < $3` is in the `WHERE` clause, so a row that has exhausted its
   * attempts is not selected at all — meaning an exhausted code and a
   * non-existent one produce the same null, which is exactly the anti-oracle
   * behaviour `verify` needs.
   *
   * The statement is deliberately **not** wrapped in a transaction by the
   * caller: it must commit on its own so a later hash mismatch cannot roll the
   * attempt back.
   */
  async takeAttempt(input: {
    phone?: string;
    email?: string;
    channel?: OtpChannel;
    purpose: OtpPurpose;
    maxAttempts: number;
  }): Promise<OtpRow | null> {
    const channel = input.channel ?? 'sms';
    const rows = await this.db.query<OtpRow>(
      `UPDATE otp_codes
          SET attempts = attempts + 1
        WHERE id = (SELECT id
                      FROM otp_codes
                     WHERE channel = $1
                       AND purpose = $2
                       AND consumed_at IS NULL
                       AND expires_at > now()
                       AND attempts < $3
                       AND (($1 IN ('sms', 'whatsapp') AND phone = $4) OR ($1 = 'email' AND email = $5))
                     ORDER BY created_at DESC
                     LIMIT 1)
        RETURNING id, code_hash`,
      [channel, input.purpose, input.maxAttempts, input.phone ?? null, input.email ?? null],
    );

    return rows[0] ?? null;
  }

  /**
   * Consumes a code by id, but only if it is still unconsumed.
   *
   * The returned row count is the guard against a double submit: two requests
   * can both pass the hash comparison for the same code, and only one of them
   * can win this update. The loser must be treated as a failed verification,
   * not a success, or one code would mint two sessions.
   *
   * Returns true when this call is the one that consumed it.
   */
  async consume(id: string): Promise<boolean> {
    const rows = await this.db.query<ConsumeResult>(
      `UPDATE otp_codes
          SET consumed_at = now()
        WHERE id = $1
          AND consumed_at IS NULL
        RETURNING id`,
      [id],
    );
    return rows.length === 1;
  }

  /**
   * Marks a code dead without consuming it.
   *
   * Used when the SMS provider failed: the row must not stay usable, because a
   * code the user never received cannot be typed by them but could be guessed
   * by someone who triggers a send and reads nothing. `consumed_at` rather than
   * a delete, for the same audit reason as above.
   */
  async invalidate(id: string): Promise<void> {
    await this.db.query(
      `UPDATE otp_codes
          SET consumed_at = now()
        WHERE id = $1
          AND consumed_at IS NULL`,
      [id],
    );
  }

  /**
   * How many codes have been issued to one phone since a given instant.
   *
   * This is the authoritative daily cap behind the cache-based limiter, which
   * fails open when the cache is unreachable. The rows are the record of what
   * was actually sent, so a distributed attempt cannot get around them the way
   * it gets around a per-process counter.
   *
   * The boundary is passed in as a timestamp rather than computed with
   * `current_date`, because `current_date` depends on the session timezone and
   * the session is UTC while the budget day is Kathmandu.
   *
   * There is deliberately no equivalent for the per-IP cap. `otp_codes` has no
   * IP column, and counting through `audit_logs` would mean inventing an action
   * name nothing else writes plus a join that silently returns 0 if it ever
   * drifts. The per-IP cap uses the `CacheStore` limiter, as the spec says; the
   * per-phone cap gets a database backstop because a phone number is the thing
   * an attacker targets.
   */
  async countSince(
    identifier: string,
    since: Date,
    purpose?: OtpPurpose,
    channel: OtpChannel = 'sms',
  ): Promise<number> {
    const rows = await this.db.query<CountRow>(
      `SELECT count(*)::text AS count
         FROM otp_codes
        WHERE channel = $4
          AND (($4 IN ('sms', 'whatsapp') AND phone = $1) OR ($4 = 'email' AND email = $1))
          AND created_at >= $2
          AND ($3::text IS NULL OR (purpose = $3 AND consumed_at IS NULL))`,
      [identifier, since, purpose ?? null, channel],
    );
    return Number(rows[0]?.count ?? '0');
  }
}
