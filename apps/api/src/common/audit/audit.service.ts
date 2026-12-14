import { Injectable, Logger } from '@nestjs/common';
import type { TxClient } from '../../db/db.service.js';
import type { AuditAction, AuditEntityType } from './audit-catalog.js';

export {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  type AuditAction,
  type AuditEntityType,
} from './audit-catalog.js';

/**
 * Auth and account events, written to `audit_logs` (spec T2.18, §7.3).
 *
 * ## The catalog is a type, not a convention
 *
 * `AUDIT_ACTIONS` is the whole vocabulary: the eleven actions the spec
 * lists, plus `auth.logout` and `auth.admin_created`, which earlier tasks
 * already write and which are adopted into the catalog rather than renamed
 * (renaming would split the trail for the same event across two spellings).
 * `AuditEvent.action` is typed as the union of the catalog's values, so a
 * typo'd or invented action is a compile error at the call site instead of
 * a row nobody can query for later. Adding an action means adding it to the catalog
 * (`audit-catalog.ts`) first — deliberately, in the same change as its first writer.
 *
 * ## Why the INSERT normally lives inside the caller's transaction
 *
 * The audit row must commit with the thing it describes. A `refresh_reuse` row
 * written in a separate connection can survive a rollback of the revocation, or
 * vanish after it — either way the trail and the state disagree.
 *
 * ## ...and why a savepoint wraps it
 *
 * The spec requires that an audit failure must not break the request. Catching
 * the error is not enough inside a transaction: in PostgreSQL the first failed
 * statement aborts the whole transaction, so every statement after it fails with
 * "current transaction is aborted" and the caller's remaining work is lost.
 * Wrapping the INSERT in a savepoint makes "the audit row failed" recoverable
 * while leaving the caller's transaction usable. The failure is logged at
 * `error` — silently dropping audit rows would be worse than the failure.
 *
 * ## Nothing here may carry a secret
 *
 * No token, no code, no password, no hash. `old_data`/`new_data` describe the
 * event (`familyId`, `reason`, previous/new status), never the credential that
 * caused it. Audit rows are readable by more roles and kept far longer than
 * the session tables.
 *
 * ## Why the INSERT is allowed at all
 *
 * Migration `0002` revokes only `UPDATE, DELETE` on `audit_logs`, so
 * `app_backend` deliberately keeps `INSERT` — the trail is append-only, not
 * write-only. Do not "tighten" it to `SELECT`-only; that breaks every write
 * in this file.
 */

export interface AuditEvent {
  /** Who acted. Null only where there is genuinely no actor (a reuse attempt we cannot attribute). */
  actorUserId: string | null;
  /** A catalog action — see `AUDIT_ACTIONS`. */
  action: AuditAction;
  entityType: AuditEntityType;
  /** The user id, or the session/family id for session events, where known. */
  entityId?: string | null;
  /** State before the event, where there is one (e.g. previous account status). Never a credential. */
  oldData?: Record<string, unknown> | null;
  /** Describes the change. Never a credential. */
  data?: Record<string, unknown> | null;
  /** Stored in the `inet` column; an unparseable value fails the audit write, not the request. */
  ip?: string | null;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  /**
   * Writes one audit row inside `client`'s transaction.
   *
   * Returns whether the row was written, so a caller can log it — but never
   * throws for a failed write, because the event itself already happened.
   */
  async record(client: TxClient, event: AuditEvent): Promise<boolean> {
    await client.query('SAVEPOINT audit_log');
    try {
      await this.insert(client, event);
      await client.query('RELEASE SAVEPOINT audit_log');
      return true;
    } catch (error) {
      // The savepoint rollback is what keeps the caller's transaction alive; if
      // even that fails the connection is beyond saving, and the original error
      // below is the one worth reporting.
      await client.query('ROLLBACK TO SAVEPOINT audit_log').catch(() => undefined);
      this.logger.error(
        `Could not record ${event.action} (entity ${event.entityType} ` +
          `${event.entityId ?? 'n/a'}): ${(error as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Writes one audit row and returns its id, THROWING on failure
   * (T7.09). For the rare event where the audit row is not a
   * record beside the work but the work's only durable form —
   * a support report has no ticket table, so a swallowed audit
   * failure would hand the customer a reference to nothing and
   * lose the report while answering success. The failure rolls
   * the caller's transaction back whole, notification included,
   * and the customer retries: the notification-enqueue
   * atomicity decision (T7.06) applied to the trail. No
   * savepoint: there is nothing to recover into.
   */
  async recordOrThrow(
    client: TxClient,
    event: AuditEvent,
  ): Promise<{ id: string; createdAt: string }> {
    return this.insert(client, event);
  }

  /** The one INSERT both writers share; answers the BIGSERIAL id as a string. */
  private async insert(
    client: TxClient,
    event: AuditEvent,
  ): Promise<{ id: string; createdAt: string }> {
    const { rows } = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO audit_logs
         (actor_user_id, action, entity_type, entity_id, old_data, new_data, ip_address)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::inet)
       RETURNING id::text AS id,
                 to_char(created_at AT TIME ZONE 'UTC',
                         'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at`,
      [
        event.actorUserId,
        event.action,
        event.entityType,
        event.entityId ?? null,
        event.oldData ? JSON.stringify(event.oldData) : null,
        event.data ? JSON.stringify(event.data) : null,
        event.ip ?? null,
      ],
    );
    const row = rows[0] as { id: string; created_at: string };
    return { id: row.id, createdAt: row.created_at };
  }
}
