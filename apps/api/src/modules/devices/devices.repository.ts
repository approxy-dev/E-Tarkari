import { Injectable } from '@nestjs/common';
import type { Row, TxClient } from '../../db/db.service.js';
import type { DevicePlatform } from '../../openapi/schemas/devices.schema.js';

/**
 * The `device_tokens` statements device registration needs (T2.16).
 *
 * `push_token` is globally unique (migration `0001`): a token names one
 * device installation, not one user, so registration is an upsert on the
 * token and a shared phone moving to its next user reassigns the row rather
 * than duplicating it. Deletion is the opposite shape — scoped by
 * `user_id` as well as the token, exactly as mobile logout does (T2.12) —
 * so nobody can unregister a device that is no longer theirs.
 *
 * Mutations take the caller's `TxClient` and first lock the user row
 * (`lockLiveUser`), the same serialisation point the address book uses
 * (§20.1): it makes the per-user device cap decidable against a stable set
 * and serialises registration against account deletion, which deletes these
 * rows under the same lock. The token itself is a bind parameter in every
 * statement and is never selected back out — no query here returns it.
 */

/** A registered device, without the token. */
export interface DeviceRow extends Row {
  id: string;
  platform: DevicePlatform;
  last_seen_at: Date;
}

@Injectable()
export class DevicesRepository {
  /**
   * Locks the caller's user row for the transaction, if the account is
   * still live. Returns false when it was deleted after the token was
   * issued — the caller answers 401, as `/me` does, because the session is
   * what is invalid. Any role may register a device, so unlike the address
   * book's lock this one does not filter on role.
   */
  async lockLiveUser(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [userId],
    );
    return rows.length === 1;
  }

  /**
   * Registers a token to the caller, or refreshes/reassigns the existing
   * row (spec T2.16, verbatim). `ON CONFLICT (push_token)` is the unique
   * index from `0001`; two users registering the same token concurrently
   * serialise on that row and the last writer wins, which is the shared-
   * phone semantics the spec asks for. The token is not in the `RETURNING`
   * list: nothing downstream needs it, and a value never selected is a
   * value that cannot be logged or echoed by accident.
   */
  async upsert(
    client: TxClient,
    userId: string,
    pushToken: string,
    platform: DevicePlatform,
  ): Promise<DeviceRow> {
    const { rows } = await client.query<DeviceRow>(
      `INSERT INTO device_tokens (user_id, push_token, platform)
       VALUES ($1, $2, $3)
       ON CONFLICT (push_token) DO UPDATE
          SET user_id = EXCLUDED.user_id,
              platform = EXCLUDED.platform,
              last_seen_at = now()
       RETURNING id, platform, last_seen_at`,
      [userId, pushToken, platform],
    );
    const row = rows[0];
    if (!row) throw new Error('Upsert into device_tokens returned no row');
    return row;
  }

  /**
   * Deletes the caller's oldest devices beyond the cap, keeping the
   * `keepOthers` most recently seen plus the device that just registered.
   *
   * The just-registered row is excluded by id rather than trusted to sort
   * first: `now()` is the transaction timestamp and `last_seen_at` has no
   * `created_at` beside it, so a burst of registrations can tie, and a tie
   * broken by id could prune the device the caller is holding. Ties among
   * the *other* rows are broken by id too — arbitrary, but deterministic,
   * and every tied row is equally stale by the only clock the table has.
   *
   * Returns how many rows were pruned. The caller holds the user-row lock,
   * so the set being counted cannot change underneath the statement.
   */
  async pruneBeyondCap(
    client: TxClient,
    userId: string,
    keepDeviceId: string,
    keepOthers: number,
  ): Promise<number> {
    const { rows } = await client.query<{ id: string }>(
      `DELETE FROM device_tokens
        WHERE user_id = $1
          AND id <> $2
          AND id IN (SELECT id
                       FROM device_tokens
                      WHERE user_id = $1 AND id <> $2
                      ORDER BY last_seen_at DESC, id DESC
                      OFFSET $3)
       RETURNING id`,
      [userId, keepDeviceId, keepOthers],
    );
    return rows.length;
  }

  /**
   * Unregisters one token for one user. Scoped by `user_id` so a token
   * re-registered to the next user on a shared device cannot be removed by
   * its previous owner. Returns how many rows went (0 or 1); 0 is not an
   * error and is answered identically, so existence is never revealed.
   */
  async deleteForUser(client: TxClient, userId: string, pushToken: string): Promise<number> {
    const { rows } = await client.query<{ id: string }>(
      `DELETE FROM device_tokens
        WHERE user_id = $1
          AND push_token = $2
       RETURNING id`,
      [userId, pushToken],
    );
    return rows.length;
  }
}
