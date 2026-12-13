import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../../auth/session.service.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { UsersRepository, UserRow } from '../users/users.repository.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Admin suspend/reactivate decisions, against fakes: who may be targeted,
 * which statuses may move, and that suspension revokes inside the
 * transaction while the deny-list lands after commit.
 */

const ADMIN: AuthenticatedUser = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'admin',
  sessionId: 'family-admin',
};
const TARGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function userRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: TARGET_ID,
    phone: '+9779812345678',
    email: null,
    full_name: 'Target User',
    role: 'customer',
    status: 'active',
    preferred_language: 'ne',
    phone_verified_at: null,
    ...overrides,
  };
}

interface Fakes {
  service: AdminUsersService;
  updateStatus: ReturnType<typeof vi.fn>;
  revokeInTx: ReturnType<typeof vi.fn>;
  denySessions: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  order: string[];
  txActors: Array<string | null>;
}

function build(options: { target?: UserRow | null } = {}): Fakes {
  const order: string[] = [];
  const txActors: Array<string | null> = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const target = options.target === undefined ? userRow() : options.target;

  const db = {
    withTx: async <T>(actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> => {
      txActors.push(actor);
      const result = await fn(stubClient);
      order.push('commit');
      return result;
    },
  } as unknown as DbService;

  const updateStatus = vi.fn(async (_c: TxClient, _id: string, status: string) => {
    order.push('updateStatus');
    return target === null ? null : userRow({ ...target, status });
  });
  const repo = {
    lockLiveById: async () => target,
    updateStatus,
  } as unknown as UsersRepository;

  const revokeInTx = vi.fn(async () => {
    order.push('revokeInTx');
    return { revokedTokens: 2, familyIds: ['family-1'] };
  });
  const denySessions = vi.fn(async () => {
    order.push('denySessions');
  });
  const sessions = {
    revokeAllForUserInTx: revokeInTx,
    denySessions,
  } as unknown as SessionService;

  const auditRecord = vi.fn(async () => {
    order.push('audit');
    return true;
  });
  const audit = { record: auditRecord } as unknown as AuditService;

  return {
    service: new AdminUsersService(db, repo, sessions, audit),
    updateStatus,
    revokeInTx,
    denySessions,
    auditRecord,
    order,
    txActors,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return (error as AppError).code;
  }
  throw new Error('expected the call to fail');
}

const SUSPEND = { status: 'suspended' as const, reason: 'Repeated abuse reports' };

describe('AdminUsersService.updateStatus', () => {
  it('suspends, revokes and audits in one tx, then deny-lists after commit', async () => {
    const fakes = build();
    const result = await fakes.service.updateStatus(ADMIN, TARGET_ID, SUSPEND, {
      ip: '203.0.113.9',
    });
    expect(result).toEqual({ id: TARGET_ID, role: 'customer', status: 'suspended' });
    expect(fakes.txActors).toEqual([ADMIN.id]);
    expect(fakes.order).toEqual(['updateStatus', 'revokeInTx', 'audit', 'commit', 'denySessions']);
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: ADMIN.id,
        action: 'user.status_change',
        entityType: 'user',
        entityId: TARGET_ID,
        oldData: { status: 'active' },
        data: {
          reason: 'Repeated abuse reports',
          previousStatus: 'active',
          status: 'suspended',
          revokedTokens: 2,
        },
      }),
    );
  });

  it('reactivates without revoking or deny-listing anything', async () => {
    const fakes = build({ target: userRow({ status: 'suspended' }) });
    const result = await fakes.service.updateStatus(
      ADMIN,
      TARGET_ID,
      { status: 'active', reason: 'Appeal accepted' },
      { ip: null },
    );
    expect(result.status).toBe('active');
    expect(fakes.revokeInTx).not.toHaveBeenCalled();
    expect(fakes.denySessions).toHaveBeenCalledWith([]);
  });

  it('refuses a non-admin caller', async () => {
    const fakes = build();
    await expect(
      codeOf(fakes.service.updateStatus({ ...ADMIN, role: 'customer' }, TARGET_ID, SUSPEND, {})),
    ).resolves.toBe('FORBIDDEN');
  });

  it('refuses self-targeting, even to reactivate', async () => {
    const fakes = build();
    await expect(codeOf(fakes.service.updateStatus(ADMIN, ADMIN.id, SUSPEND, {}))).resolves.toBe(
      'FORBIDDEN',
    );
    await expect(
      codeOf(fakes.service.updateStatus(ADMIN, ADMIN.id, { status: 'active', reason: 'x' }, {})),
    ).resolves.toBe('FORBIDDEN');
    expect(fakes.updateStatus).not.toHaveBeenCalled();
  });

  it('refuses to suspend another admin, but may reactivate one', async () => {
    const suspendedAdmin = build({ target: userRow({ role: 'admin', status: 'suspended' }) });
    await expect(
      codeOf(suspendedAdmin.service.updateStatus(ADMIN, TARGET_ID, SUSPEND, {})),
    ).resolves.toBe('FORBIDDEN');

    const reactivated = await suspendedAdmin.service.updateStatus(
      ADMIN,
      TARGET_ID,
      { status: 'active', reason: 'Restored by platform team' },
      {},
    );
    expect(reactivated).toEqual({ id: TARGET_ID, role: 'admin', status: 'active' });
  });

  it('answers 404 for a missing, deleted or malformed target', async () => {
    const fakes = build({ target: null });
    await expect(codeOf(fakes.service.updateStatus(ADMIN, TARGET_ID, SUSPEND, {}))).resolves.toBe(
      'NOT_FOUND',
    );
    await expect(
      codeOf(fakes.service.updateStatus(ADMIN, 'not-a-uuid', SUSPEND, {})),
    ).resolves.toBe('NOT_FOUND');
  });

  it('refuses to move a pending_verification account with a 409', async () => {
    const fakes = build({ target: userRow({ status: 'pending_verification' }) });
    await expect(
      codeOf(fakes.service.updateStatus(ADMIN, TARGET_ID, { status: 'active', reason: 'x' }, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
    expect(fakes.updateStatus).not.toHaveBeenCalled();
  });
});
