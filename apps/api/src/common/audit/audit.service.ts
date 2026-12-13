import { Injectable, Logger } from '@nestjs/common';
import type { TxClient } from '../../db/db.service.js';

/**
 * Auth events, written to `audit_logs`.
 *
 * ## Why this exists in T2.11 and not T2.18
 *
 * The rotation algorithm is required to record `auth.refresh_reuse` at the moment
 * it revokes a family, and T2.12 records `auth.login`. Writing the INSERT inline
 * in both places would mean two statements that must stay identical, and the
 * second one always drifts. This is the single seam T2.18 will widen into the full
 * catalog; it deliberately has no more surface than the two callers need.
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
 * while leaving the caller's transaction usable.
 *
 * ## Nothing here may carry a secret
 *
 * No token, no code, no password, no hash. `old_data`/`new_data` describe the
 * event (`family_id`, `reason`), never the credential that caused it. Audit rows
 * are readable by more roles and kept far longer than the session tables.
 */

/** An auth event. `entity_type` is always one of these two (spec §7.3). */
export type AuditEntityType = 'user' | 'session';

export interface AuditEvent {
  /** Who acted. Null only where there is genuinely no actor (a reuse attempt we cannot attribute). */
  actorUserId: string | null;
  /** Dotted action name, e.g. `auth.refresh_reuse`. Column limit is 60 characters. */
  action: string;
  entityType: AuditEntityType;
  entityId?: string | null;
  /** Describes the change. Never a credential. */
  data?: Record<string, unknown> | null;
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
      await client.query(
        `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, new_data, ip_address)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::inet)`,
        [
          event.actorUserId,
          event.action,
          event.entityType,
          event.entityId ?? null,
          event.data ? JSON.stringify(event.data) : null,
          event.ip ?? null,
        ],
      );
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
}
