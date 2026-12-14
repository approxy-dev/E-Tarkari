import { Injectable } from '@nestjs/common';
import type { UserRole } from '@etarkari/shared/enums';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
import type { AuditEntry, AuditListQuery } from '../../openapi/schemas/audit.schema.js';
import { maskPhoneLast4 } from '../admin/admin-users.rules.js';
// Value imports for injected classes: decorator metadata (ADR 0002).
import { OwnershipService, ownershipFailure } from '../ownership/ownership.service.js';
import {
  AuditBrowsingRepository,
  type AuditCursor,
  type AuditLogRow,
} from './audit-browsing.repository.js';
import { redactAuditData } from './audit-browsing.rules.js';

/** Shape check only; a malformed id is a nonexistent store, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Audit browsing (T7.05): the read side of `audit_logs`.
 *
 * Two lists, one shape, newest first, keyset-paginated:
 *
 *   - `GET /admin/audit` — the whole trail, admin only;
 *   - `GET /stores/:id/audit` — one store's entities only
 *     (the repository's scope predicate), for the owner and
 *     managers. Plain staff answer 403: the trail carries
 *     settlement amounts, commission changes, staff decisions
 *     and admin reasons — the same financial sensitivity that
 *     makes settlement reads owner+manager (T6.09). A caller
 *     with no relationship to the store (another owner, a
 *     customer who reached the service) answers the
 *     hide-existence 404 via `assertStoreAccess`; an admin
 *     may read any store's trail, with existence still judged
 *     so a missing store is a 404, not an empty page.
 *
 * Read-only by construction: no write endpoint exists, the
 * repository holds no write statement, `app_backend` cannot
 * UPDATE/DELETE the table (0002), and the append-only trigger
 * refuses even the owner role. Browsing itself writes no
 * audit row — reads are not consequential writes (§3 rule 8),
 * and auditing the audit read would bury the trail in itself;
 * the rate bucket bounds how fast a stolen session can sweep.
 *
 * Payloads cross as stored, with read-side redaction of known
 * secret/PII keys (`audit-browsing.rules.ts`) as defence in
 * depth over the write-side redaction — historical pre-0017
 * trigger rows and whole-row trigger columns included.
 */
@Injectable()
export class AuditBrowsingService {
  constructor(
    private readonly repo: AuditBrowsingRepository,
    private readonly ownership: OwnershipService,
  ) {}

  /** `GET /admin/audit` — the whole trail, newest first. */
  async listAdmin(
    caller: AuthenticatedUser,
    query: AuditListQuery,
  ): Promise<CursorPage<AuditEntry>> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listAdmin(query, decodeAuditCursor(query.cursor), limit + 1);
    return toPage(rows, limit);
  }

  /** `GET /stores/:id/audit` — one store's trail, newest first. */
  async listStore(
    caller: AuthenticatedUser,
    storeId: string,
    query: AuditListQuery,
  ): Promise<CursorPage<AuditEntry>> {
    await this.assertStoreAuditAccess(caller, storeId);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listStore(
      storeId,
      query,
      decodeAuditCursor(query.cursor),
      limit + 1,
    );
    return toPage(rows, limit);
  }

  /**
   * Owner + manager visibility, the settlement pattern:
   * `assertStoreAccess` decides the cross-store/missing 404,
   * then plain staff (who legitimately know the store) answer
   * the clearer 403. Admins pass, with the store's existence
   * still judged.
   */
  private async assertStoreAuditAccess(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role === 'admin') {
      if (!UUID_SHAPE.test(storeId) || !(await this.repo.storeExists(storeId))) {
        throw Errors.notFound('store');
      }
      return;
    }
    if (caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    await this.ownership.assertStoreAccess(caller, storeId);
    const facts = await this.repo.storeAccessFacts(storeId, caller.id);
    if (facts === null) ownershipFailure();
    if (facts.owner_id === caller.id || facts.staff_role === 'manager') return;
    throw Errors.forbidden();
  }
}

/**
 * The cursor is the exact `(created_at, id)` keyset shape;
 * anything else — garbage, another endpoint's cursor, a
 * numeric id — is the shared 422 (`cursor_invalid`), never a
 * silent restart from the newest row.
 */
function decodeAuditCursor(raw: string | undefined): AuditCursor | null {
  if (raw === undefined) return null;
  return decodeCursor<{ c: string; id: string }>(raw, { c: 'string', id: 'string' });
}

function toPage(rows: AuditLogRow[], limit: number): CursorPage<AuditEntry> {
  return cursorPage(rows, limit, toEntry, (row) => ({
    c: row.created_at_cursor,
    id: row.id,
  }));
}

function toEntry(row: AuditLogRow): AuditEntry {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actor:
      row.actor_user_id === null || row.actor_role === null
        ? null
        : {
            id: row.actor_user_id,
            role: row.actor_role as UserRole,
            fullName: row.actor_name ?? '',
            phoneMasked: maskPhoneLast4(row.actor_phone),
          },
    oldData: redactAuditData(row.old_data),
    newData: redactAuditData(row.new_data),
    createdAt: row.created_at.toISOString(),
  };
}
