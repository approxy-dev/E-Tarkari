import { Injectable } from '@nestjs/common';
import { sha256Hex } from '../crypto/hex.js';
import type { Row, TxClient } from '../db/db.service.js';

/**
 * Every SQL statement `refresh_tokens` needs.
 *
 * ## Every method takes a `TxClient`, and that is the point
 *
 * The rotation must lock a row, decide, insert a successor and revoke the old
 * row as one atomic step. `DbService.query` borrows a pooled connection for a
 * single statement, so a `SELECT … FOR UPDATE` issued through it takes a lock
 * that is released the moment the statement returns — the following `UPDATE`
 * would run outside the lock and a concurrent refresh could interleave. Every
 * method here therefore requires the caller's transaction client, and none of
 * them can be called without one. The alternative, an optional `client` that
 * defaults to the pool, is exactly how this bug gets reintroduced.
 *
 * ## The rotation chain
 *
 * A refresh token is a long-lived credential, so it is stored as a hash (a
 * database dump must not hand out sessions) and rotated on every use. Rotation
 * alone is not enough: if an attacker steals a token and uses it, the
 * legitimate client's next refresh presents a token that was already rotated,
 * and that is the signal available to act on. `family_id` groups every token
 * descended from one login, so the whole chain can be revoked at once — which is
 * what makes a detected theft a logout rather than a race the attacker wins
 * every 30 days.
 *
 * ## `sha256Hex`, not HMAC
 *
 * A refresh token is 256 bits of CSPRNG output, not a low-entropy secret. There
 * is nothing to brute force, so a keyed hash buys nothing over a plain one; the
 * OTP code is the opposite case and uses HMAC. The hash is what is stored and
 * what is indexed, so a leaked database yields no usable token.
 */

/** A stored refresh token, as the rotation logic needs it. */
export interface RefreshTokenRow extends Row {
  id: string;
  user_id: string;
  family_id: string;
  /** The surface the session was issued to (`mobile` or `web`). */
  client: string;
  expires_at: Date;
  revoked_at: Date | null;
}

/** The account facts a rotation must check before minting a successor. */
export interface AccountRow extends Row {
  id: string;
  role: string;
  status: string;
  deleted_at: Date | null;
  /** Stage-1 rider deletion marker (0035); optional for test fakes. */
  temporary_deleted_at?: Date | null;
}

/** What a new session records about where it came from. */
export interface SessionContext {
  client: 'mobile' | 'web';
  deviceInfo?: string | null;
  ip?: string | null;
}

/** An id row, for the statements that only report how many rows they touched. */
interface IdRow extends Row {
  id: string;
}

@Injectable()
export class SessionRepository {
  /**
   * Inserts a refresh token.
   *
   * The raw token is never passed here: the caller hashes it first, so the value
   * that reaches the database cannot be replayed by anyone reading the database.
   * `family_id` falls back to a fresh UUID, which is how a new login starts a new
   * family without the caller generating one.
   *
   * `expires_at` is computed by the database from `now()`, not by the API: a
   * rolling deploy with two app servers whose clocks differ must agree on when a
   * session ends, and the database clock is the only one both can consult.
   */
  async insert(
    client: TxClient,
    input: {
      userId: string;
      tokenHash: string;
      familyId?: string | null;
      context: SessionContext;
      ttlSeconds: number;
    },
  ): Promise<{ id: string; familyId: string }> {
    const { rows } = await client.query<{ id: string; family_id: string }>(
      `INSERT INTO refresh_tokens
              (user_id, token_hash, family_id, client, device_info, ip_address, expires_at)
       VALUES ($1, $2, COALESCE($3::uuid, gen_random_uuid()), $4, $5, $6::inet,
               now() + make_interval(secs => $7))
       RETURNING id, family_id`,
      [
        input.userId,
        input.tokenHash,
        input.familyId ?? null,
        input.context.client,
        input.context.deviceInfo ?? null,
        input.context.ip ?? null,
        input.ttlSeconds,
      ],
    );

    const row = rows[0];
    if (!row) throw new Error('INSERT into refresh_tokens returned no row');
    return { id: row.id, familyId: row.family_id };
  }

  /**
   * Reads a token for rotation, locking it for the rest of the transaction.
   *
   * Returns the row even when it is revoked or expired: the caller distinguishes
   * those cases, and "revoked" is the reuse signal — filtering it out here would
   * turn a detected theft into an ordinary "invalid token". Returns null only
   * when no such token exists at all.
   *
   * Under `READ COMMITTED`, a second transaction waiting on this lock re-reads
   * the row after the first commits and therefore sees `revoked_at` set. That is
   * what makes two concurrent refreshes resolve to one rotation plus one reuse
   * instead of two live branches of the same family.
   */
  async lockByHash(client: TxClient, tokenHash: string): Promise<RefreshTokenRow | null> {
    const { rows } = await client.query<RefreshTokenRow>(
      `SELECT id, user_id, family_id, client, expires_at, revoked_at
         FROM refresh_tokens
        WHERE token_hash = $1
          FOR UPDATE`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /** The account a rotation is about to mint a session for. */
  async findAccount(client: TxClient, userId: string): Promise<AccountRow | null> {
    const { rows } = await client.query<AccountRow>(
      `SELECT id, role, status, deleted_at, temporary_deleted_at FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Marks a token rotated, and records which token replaced it.
   *
   * `WHERE revoked_at IS NULL` is a guard, not a formality: if a second request
   * somehow reaches this with the same row, it must not overwrite `replaced_by`
   * and create a second descendant. The returned boolean says whether this call
   * is the one that rotated it.
   */
  async markRotated(client: TxClient, input: { oldId: string; newId: string }): Promise<boolean> {
    const { rows } = await client.query<IdRow>(
      `UPDATE refresh_tokens
          SET revoked_at = now(),
              replaced_by = $2,
              last_used_at = now()
        WHERE id = $1
          AND revoked_at IS NULL
        RETURNING id`,
      [input.oldId, input.newId],
    );
    return rows.length === 1;
  }

  /**
   * Revokes every token in a family, including already-revoked ones.
   *
   * `COALESCE(revoked_at, now())` keeps the original revocation time where there
   * is one: overwriting it would lose when a token was actually retired, and the
   * audit trail is the only thing that answers "when was this session killed".
   *
   * Returns the number of rows touched, which the caller logs. A reuse detection
   * that revokes 0 rows means the family id was wrong, and silently continuing
   * would leave the attacker's session alive.
   */
  async revokeFamily(client: TxClient, familyId: string): Promise<number> {
    const { rows } = await client.query<IdRow>(
      `UPDATE refresh_tokens
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE family_id = $1
        RETURNING id`,
      [familyId],
    );
    return rows.length;
  }

  /**
   * Revokes every live token for a user, reporting the families it ended.
   *
   * The family ids matter to callers that revoke inside a larger transaction
   * (account deletion, admin suspend, T2.15): they deny-list each ended
   * family after commit rather than writing one `deny:user` entry, so a
   * later reactivation and fresh login are not blocked by a deny entry
   * written for sessions that are already dead — while every access token
   * minted before the revocation stays denied under its own family.
   */
  async revokeAllForUser(
    client: TxClient,
    userId: string,
  ): Promise<{ revokedTokens: number; familyIds: string[] }> {
    const { rows } = await client.query<{ family_id: string }>(
      `UPDATE refresh_tokens
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE user_id = $1
          AND revoked_at IS NULL
        RETURNING family_id`,
      [userId],
    );
    return {
      revokedTokens: rows.length,
      familyIds: [...new Set(rows.map((row) => row.family_id))],
    };
  }

  /**
   * The family a token belongs to, whatever its state.
   *
   * For logout: the caller holds the token, so it knows exactly which session to
   * end. Returns null for a token that was never issued, which is not an error —
   * logout answers the same either way, so presenting an unknown token reveals
   * nothing.
   */
  async findFamily(client: TxClient, tokenHash: string): Promise<string | null> {
    const { rows } = await client.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );
    return rows[0]?.family_id ?? null;
  }

  /**
   * The family a token belongs to, but only if it is this user's.
   *
   * Logout presents a refresh token alongside an authenticated access token.
   * Possession of the refresh token alone would already be a session, so
   * revoking across users would not be an escalation — but scoping the lookup
   * means a logout can never be aimed at another account, and the answer for
   * "someone else's token" is the same null as for "no such token".
   */
  async findFamilyForUser(
    client: TxClient,
    tokenHash: string,
    userId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE token_hash = $1 AND user_id = $2`,
      [tokenHash, userId],
    );
    return rows[0]?.family_id ?? null;
  }

  /**
   * Revokes one family of one user.
   *
   * The `user_id` predicate is the same scoping as `findFamilyForUser`: the
   * family id in an access token's `sid` claim was minted for that user, and
   * the predicate keeps that true at the database even if a caller passes a
   * family id from somewhere else.
   */
  async revokeFamilyForUser(client: TxClient, familyId: string, userId: string): Promise<number> {
    const { rows } = await client.query<IdRow>(
      `UPDATE refresh_tokens
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE family_id = $1
          AND user_id = $2
        RETURNING id`,
      [familyId, userId],
    );
    return rows.length;
  }

  /**
   * Revokes every live token of a user except one family's, and reports the
   * families it ended.
   *
   * For a password change: the session making the change survives (the user
   * just proved the current password from it), every other session ends.
   * The family ids are returned because the deny-list is keyed by family —
   * `deny:user:{id}` would kill the surviving session's access token too,
   * which is exactly what this operation must not do.
   */
  async revokeAllExceptFamily(
    client: TxClient,
    userId: string,
    keepFamilyId: string,
  ): Promise<{ revokedTokens: number; familyIds: string[] }> {
    const { rows } = await client.query<{ family_id: string }>(
      `UPDATE refresh_tokens
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE user_id = $1
          AND family_id <> $2
          AND revoked_at IS NULL
        RETURNING family_id`,
      [userId, keepFamilyId],
    );
    return {
      revokedTokens: rows.length,
      familyIds: [...new Set(rows.map((row) => row.family_id))],
    };
  }

  /** Hash a raw token for storage or lookup. The only correct way to compare one. */
  hash(token: string): string {
    return sha256Hex(token);
  }
}
