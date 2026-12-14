import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../../auth/session.service.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { UsersRepository, UserRow } from '../users/users.repository.js';
import type {
  AdminUsersRepository,
  AdminUserDetailRow,
  AdminUserListRow,
} from './admin-users.repository.js';
import type { AnonymisationFacts } from './admin-users.rules.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Admin user decisions, against fakes: who may be targeted,
 * which statuses may move, that suspension/anonymisation revoke
 * inside the transaction while the deny-list lands after commit,
 * and that list/detail answers mask the phone and carry no
 * credential material (T2.15, T7.01).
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

const CLEAR_FACTS: AnonymisationFacts = {
  openCustomerOrders: 0,
  openStoreOrders: 0,
  activeDeliveries: 0,
  unpaidEarnings: 0,
  openPayouts: 0,
  codOutstanding: '0.00',
  unsettledSettlements: 0,
  walletBalance: '0.00',
  pendingRefunds: 0,
  openReturns: 0,
  pendingPayments: 0,
};

function listRow(overrides: Partial<AdminUserListRow> = {}): AdminUserListRow {
  return {
    id: TARGET_ID,
    role: 'rider',
    full_name: 'Target Rider',
    phone: '+9779812344567',
    status: 'active',
    preferred_language: 'ne',
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    last_login_at: null,
    created_at_cursor: '2026-12-01T00:00:00.000000Z',
    ...overrides,
  };
}

interface Fakes {
  service: AdminUsersService;
  updateStatus: ReturnType<typeof vi.fn>;
  revokeInTx: ReturnType<typeof vi.fn>;
  denySessions: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  adminList: ReturnType<typeof vi.fn>;
  scrubLinkages: ReturnType<typeof vi.fn>;
  order: string[];
  txActors: Array<string | null>;
}

function build(
  options: {
    target?: UserRow | null;
    facts?: AnonymisationFacts;
    detail?: AdminUserDetailRow | null;
  } = {},
): Fakes {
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
    scrubAddressesForDeletion: async () => {
      order.push('scrubAddresses');
      return 1;
    },
    deleteDeviceTokens: async () => {
      order.push('deleteDevices');
      return 2;
    },
  } as unknown as UsersRepository;

  const adminList = vi.fn(async () => [listRow()]);
  const scrubLinkages = vi.fn(async () => {
    order.push('scrubLinkages');
    return {
      storesClosed: 0,
      staffLinksRemoved: 0,
      offersDeactivated: 0,
      riderScrubbed: true,
      riderDocumentsRemoved: 2,
      assignmentsCancelled: 1,
      notificationsRemoved: 3,
      favoritesRemoved: 0,
      cartsAbandoned: 0,
      otpCodesRemoved: 1,
      mfaRemoved: false,
      recoveryCodesRemoved: 0,
    };
  });
  const adminRepo = {
    list: adminList,
    findDetail: async () =>
      options.detail === undefined
        ? {
            ...listRow(),
            email: 'rider@example.com',
            phone_verified_at: new Date('2026-12-01T00:00:00.000Z'),
            email_verified_at: null,
            wallet_balance: '0.00',
          }
        : options.detail,
    orderCounts: async () => [
      { capacity: 'customer', total: 2, open: 0, delivered: 2 },
      { capacity: 'store', total: 0, open: 0, delivered: 0 },
      { capacity: 'rider', total: 5, open: 0, delivered: 5 },
    ],
    ownedStores: async () => [],
    staffStores: async () => [],
    riderLink: async () => ({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      kyc_status: 'approved',
      status: 'offline',
      vehicle_type: 'motorcycle',
      total_deliveries: 5,
      rating_avg: '4.50',
    }),
    anonymisationFacts: async () => options.facts ?? CLEAR_FACTS,
    scrubLinkages,
    anonymiseUserRow: async () => {
      order.push('anonymiseUserRow');
      return true;
    },
  } as unknown as AdminUsersRepository;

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
    service: new AdminUsersService(db, repo, adminRepo, sessions, audit),
    updateStatus,
    revokeInTx,
    denySessions,
    auditRecord,
    adminList,
    scrubLinkages,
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

describe('AdminUsersService.list/get (T7.01)', () => {
  it('masks the phone to last-4 in the list and passes the classified search down', async () => {
    const fakes = build();
    const page = await fakes.service.list(ADMIN, { query: '4567', role: 'rider' });
    expect(page.items).toEqual([
      expect.objectContaining({ phoneMasked: '+977******4567', role: 'rider' }),
    ]);
    expect(JSON.stringify(page)).not.toContain('9812344567');
    expect(fakes.adminList).toHaveBeenCalledWith(
      { role: 'rider', status: undefined, search: { kind: 'phoneSuffix', digits: '4567' } },
      null,
      21,
    );
  });

  it('refuses a phone suffix under four digits as a validation error', async () => {
    const fakes = build();
    await expect(codeOf(fakes.service.list(ADMIN, { query: '123' }))).resolves.toBe(
      'VALIDATION_ERROR',
    );
    expect(fakes.adminList).not.toHaveBeenCalled();
  });

  it('detail carries linkage and counts, masked phone, and no credential fields', async () => {
    const fakes = build();
    const detail = await fakes.service.get(ADMIN, TARGET_ID);
    expect(detail.phoneMasked).toBe('+977******4567');
    expect(detail.email).toBe('rider@example.com');
    expect(detail.orderCounts.asRider).toEqual({ total: 5, open: 0, delivered: 5 });
    expect(detail.rider).toMatchObject({ kycStatus: 'approved', totalDeliveries: 5 });
    const wire = JSON.stringify(detail);
    expect(wire).not.toContain('9812344567');
    expect(wire).not.toMatch(/password|mfa|totp|otp|secret|hash/i);
  });

  it('detail answers 404 for a missing or malformed id, 403 for a non-admin', async () => {
    const fakes = build({ detail: null });
    await expect(codeOf(fakes.service.get(ADMIN, TARGET_ID))).resolves.toBe('NOT_FOUND');
    await expect(codeOf(fakes.service.get(ADMIN, 'nope'))).resolves.toBe('NOT_FOUND');
    await expect(
      codeOf(fakes.service.get({ ...ADMIN, role: 'customer' }, TARGET_ID)),
    ).resolves.toBe('FORBIDDEN');
    await expect(codeOf(fakes.service.list({ ...ADMIN, role: 'rider' }, {}))).resolves.toBe(
      'FORBIDDEN',
    );
  });
});

describe('AdminUsersService.anonymise (T7.01)', () => {
  const BODY = { reason: 'Erasure request ER-1' };

  it('scrubs, revokes and audits in one tx, then deny-lists after commit', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    const result = await fakes.service.anonymise(ADMIN, TARGET_ID, BODY, { ip: '203.0.113.9' });
    expect(result).toEqual({ id: TARGET_ID, role: 'rider', status: 'deleted' });
    expect(fakes.txActors).toEqual([ADMIN.id]);
    expect(fakes.order).toEqual([
      'scrubLinkages',
      'scrubAddresses',
      'deleteDevices',
      'revokeInTx',
      'anonymiseUserRow',
      'audit',
      'commit',
      'denySessions',
    ]);
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: ADMIN.id,
        action: 'user.anonymise',
        entityType: 'user',
        entityId: TARGET_ID,
        data: expect.objectContaining({
          reason: 'Erasure request ER-1',
          role: 'rider',
          riderScrubbed: true,
          revokedTokens: 2,
        }),
      }),
    );
    // The audit payload must not carry the identity being erased.
    const auditArg = JSON.stringify(fakes.auditRecord.mock.calls[0]?.[1]);
    expect(auditArg).not.toContain('9812345678');
    expect(auditArg).not.toContain('Target User');
  });

  it('refuses with every blocker named at once and scrubs nothing', async () => {
    const fakes = build({
      target: userRow({ role: 'rider' }),
      facts: { ...CLEAR_FACTS, activeDeliveries: 1, unpaidEarnings: 2, codOutstanding: '300.00' },
    });
    const error = await fakes.service
      .anonymise(ADMIN, TARGET_ID, BODY, {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect(appError.statusCode).toBe(409);
    expect(appError.params?.blockers).toBe('active_delivery,unpaid_earnings,cod_outstanding');
    expect(fakes.scrubLinkages).not.toHaveBeenCalled();
    expect(fakes.auditRecord).not.toHaveBeenCalled();
  });

  it('refuses self-targeting and another admin, 404s a missing target', async () => {
    const fakes = build();
    await expect(codeOf(fakes.service.anonymise(ADMIN, ADMIN.id, BODY, {}))).resolves.toBe(
      'FORBIDDEN',
    );
    const adminTarget = build({ target: userRow({ role: 'admin' }) });
    await expect(codeOf(adminTarget.service.anonymise(ADMIN, TARGET_ID, BODY, {}))).resolves.toBe(
      'FORBIDDEN',
    );
    const missing = build({ target: null });
    await expect(codeOf(missing.service.anonymise(ADMIN, TARGET_ID, BODY, {}))).resolves.toBe(
      'NOT_FOUND',
    );
    await expect(
      codeOf(fakes.service.anonymise({ ...ADMIN, role: 'customer' }, TARGET_ID, BODY, {})),
    ).resolves.toBe('FORBIDDEN');
  });
});
