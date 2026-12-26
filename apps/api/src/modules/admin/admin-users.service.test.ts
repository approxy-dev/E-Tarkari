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
const REQUEST_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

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
    temporary_deleted_at: null,
    temporary_deleted_by: null,
    temporary_deleted_reason: null,
    ...overrides,
  };
}

const CLEAR_FACTS: AnonymisationFacts = {
  openCustomerOrders: 0,
  openStoreOrders: 0,
  activeDeliveries: 0,
  reservedPackages: 0,
  riderOnline: false,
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
  forceRiderOffline: ReturnType<typeof vi.fn>;
  temporaryDeleteUser: ReturnType<typeof vi.fn>;
  restoreTemporaryDeletedUser: ReturnType<typeof vi.fn>;
  order: string[];
  txActors: Array<string | null>;
}

function build(
  options: {
    target?: UserRow | null;
    facts?: AnonymisationFacts;
    detail?: AdminUserDetailRow | null;
    deletionRequest?: object | null;
    deletionRequests?: object[];
    temporaryDeleted?: object[];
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
  const forceRiderOffline = vi.fn(async () => {
    order.push('forceRiderOffline');
    return { forcedOffline: true, assignmentsCancelled: 1 };
  });
  const temporaryDeleteUser = vi.fn(async () => {
    order.push('temporaryDeleteUser');
    return userRow({
      ...(target ?? {}),
      status: 'suspended',
      temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
      temporary_deleted_by: ADMIN.id,
      temporary_deleted_reason: 'Stage one',
    });
  });
  const restoreTemporaryDeletedUser = vi.fn(async () => {
    order.push('restoreTemporaryDeletedUser');
    return userRow({ ...(target ?? {}), status: 'active' });
  });
  const repo = {
    lockLiveById: async () => target,
    updateStatus,
    forceRiderOffline,
    temporaryDeleteUser,
    restoreTemporaryDeletedUser,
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
            temporary_deleted_at: null,
            temporary_deleted_reason: null,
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
    listDeletionRequests: async () => options.deletionRequests ?? [],
    lockDeletionRequest: async () =>
      options.deletionRequest === undefined
        ? {
            id: REQUEST_ID,
            rider_user_id: TARGET_ID,
            reason: 'Leaving',
            status: 'pending',
            reviewed_by: null,
            review_reason: null,
            reviewed_at: null,
            created_at: new Date('2026-12-25T00:00:00.000Z'),
            updated_at: new Date('2026-12-25T00:00:00.000Z'),
          }
        : options.deletionRequest,
    markDeletionRequestReviewed: async (
      _c: TxClient,
      _id: string,
      decision: string,
      reviewedBy: string,
      reviewReason: string | null,
    ) => {
      order.push('markDeletionRequestReviewed');
      return {
        id: REQUEST_ID,
        rider_user_id: TARGET_ID,
        reason: 'Leaving',
        status: decision,
        reviewed_by: reviewedBy,
        review_reason: reviewReason,
        reviewed_at: new Date('2026-12-26T03:00:00.000Z'),
        created_at: new Date('2026-12-25T00:00:00.000Z'),
        updated_at: new Date('2026-12-26T03:00:00.000Z'),
      };
    },
    listTemporaryDeletedRiders: async () => options.temporaryDeleted ?? [],
    approvePendingDeletionRequest: async () => {
      order.push('approvePendingDeletionRequest');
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
    forceRiderOffline,
    temporaryDeleteUser,
    restoreTemporaryDeletedUser,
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
    const fakes = build({
      target: userRow({
        role: 'rider',
        status: 'suspended',
        temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
        temporary_deleted_by: ADMIN.id,
        temporary_deleted_reason: 'Stage one',
      }),
    });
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
      target: userRow({
        role: 'rider',
        status: 'suspended',
        temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
        temporary_deleted_by: ADMIN.id,
        temporary_deleted_reason: 'Stage one',
      }),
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

describe('AdminUsersService two-stage rider deletion (0035)', () => {
  const REASON = { reason: 'Rider asked to leave' };
  const trashedRider = () =>
    userRow({
      role: 'rider',
      status: 'suspended',
      temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
      temporary_deleted_by: ADMIN.id,
      temporary_deleted_reason: 'Stage one',
    });

  it('temporary-delete: forces offline, marks trash, revokes, audits, deny after commit', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    const result = await fakes.service.temporaryDelete(ADMIN, TARGET_ID, REASON, {
      ip: '203.0.113.9',
    });
    expect(result).toEqual({
      id: TARGET_ID,
      role: 'rider',
      status: 'suspended',
      temporaryDeletedAt: '2026-12-26T02:00:00.000Z',
      temporaryDeletedReason: 'Stage one',
    });
    expect(fakes.order).toEqual([
      'forceRiderOffline',
      'temporaryDeleteUser',
      'revokeInTx',
      'audit',
      'commit',
      'denySessions',
    ]);
    expect(fakes.scrubLinkages).not.toHaveBeenCalled();
    expect(JSON.stringify(fakes.auditRecord.mock.calls[0]?.[1])).toContain(
      'rider.temporary_delete',
    );
  });

  it('temporary-delete allows remaining COD/unpaid/payout (stage 2 blockers only)', async () => {
    const fakes = build({
      target: userRow({ role: 'rider' }),
      facts: {
        ...CLEAR_FACTS,
        codOutstanding: '450.00',
        unpaidEarnings: 2,
        openPayouts: 1,
      },
    });
    await expect(
      fakes.service.temporaryDelete(ADMIN, TARGET_ID, REASON, {}),
    ).resolves.toMatchObject({ status: 'suspended' });
  });

  it('temporary-delete refuses a working rider naming only working blockers', async () => {
    const fakes = build({
      target: userRow({ role: 'rider' }),
      facts: {
        ...CLEAR_FACTS,
        riderOnline: true,
        activeDeliveries: 1,
        reservedPackages: 1,
        codOutstanding: '450.00',
      },
    });
    const error = await fakes.service
      .temporaryDelete(ADMIN, TARGET_ID, REASON, {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect((error as AppError).statusCode).toBe(409);
    expect((error as AppError).params?.blockers).toBe(
      'active_delivery,reserved_package,rider_online',
    );
    expect(fakes.temporaryDeleteUser).not.toHaveBeenCalled();
    expect(fakes.forceRiderOffline).not.toHaveBeenCalled();
  });

  it('temporary-delete refuses non-riders and already-trashed riders', async () => {
    const customer = build({ target: userRow({ role: 'customer' }) });
    await expect(
      codeOf(customer.service.temporaryDelete(ADMIN, TARGET_ID, REASON, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
    const trashed = build({ target: trashedRider() });
    await expect(
      codeOf(trashed.service.temporaryDelete(ADMIN, TARGET_ID, REASON, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
  });

  it('restore reactivates a trashed rider and refuses a non-trashed one', async () => {
    const fakes = build({ target: trashedRider() });
    await expect(
      fakes.service.restoreTemporaryDelete(ADMIN, TARGET_ID, REASON, {}),
    ).resolves.toEqual({ id: TARGET_ID, role: 'rider', status: 'active' });
    expect(fakes.restoreTemporaryDeletedUser).toHaveBeenCalled();
    expect(JSON.stringify(fakes.auditRecord.mock.calls[0]?.[1])).toContain(
      'rider.restore_temporary_delete',
    );

    const active = build({ target: userRow({ role: 'rider' }) });
    await expect(
      codeOf(active.service.restoreTemporaryDelete(ADMIN, TARGET_ID, REASON, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
  });

  it('permanent-delete refuses an active rider (temporary first) and non-riders', async () => {
    const active = build({ target: userRow({ role: 'rider' }) });
    await expect(
      codeOf(active.service.permanentDelete(ADMIN, TARGET_ID, REASON, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
    expect(active.scrubLinkages).not.toHaveBeenCalled();

    // A customer carrying a trash marker (impossible via the API)
    // is still refused: permanent-delete is rider-only.
    const customerFakes = build({
      target: { ...trashedRider(), role: 'customer' },
    });
    await expect(
      codeOf(customerFakes.service.permanentDelete(ADMIN, TARGET_ID, REASON, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
  });

  it('permanent-delete blocks on COD/unpaid/payout naming every blocker', async () => {
    const fakes = build({
      target: trashedRider(),
      facts: {
        ...CLEAR_FACTS,
        codOutstanding: '450.00',
        unpaidEarnings: 2,
        openPayouts: 1,
      },
    });
    const error = await fakes.service
      .permanentDelete(ADMIN, TARGET_ID, REASON, {})
      .catch((e: unknown) => e);
    expect((error as AppError).code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect((error as AppError).params?.blockers).toBe(
      'unpaid_earnings,open_payout,cod_outstanding',
    );
    expect(fakes.scrubLinkages).not.toHaveBeenCalled();
  });

  it('permanent-delete from trash scrubs, approves a pending request, audits both stages', async () => {
    const fakes = build({ target: trashedRider() });
    const result = await fakes.service.permanentDelete(ADMIN, TARGET_ID, REASON, {});
    expect(result).toEqual({ id: TARGET_ID, role: 'rider', status: 'deleted' });
    expect(fakes.order).toContain('approvePendingDeletionRequest');
    const audits = JSON.stringify(fakes.auditRecord.mock.calls.map((call) => call[1]));
    expect(audits).toContain('user.anonymise');
    expect(audits).toContain('rider.permanent_delete');
    expect(fakes.denySessions).toHaveBeenCalledWith(['family-1']);
  });

  it('anonymise refuses an active rider (no one-step erasure)', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    await expect(codeOf(fakes.service.anonymise(ADMIN, TARGET_ID, REASON, {}))).resolves.toBe(
      'ACCOUNT_STATUS_CONFLICT',
    );
    expect(fakes.scrubLinkages).not.toHaveBeenCalled();
  });

  it('listTemporaryDeleted masks the phone and computes permanent blockers', async () => {
    const fakes = build({
      facts: { ...CLEAR_FACTS, codOutstanding: '450.00' },
      temporaryDeleted: [
        {
          id: TARGET_ID,
          full_name: 'Target Rider',
          phone: '+9779812344567',
          temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
          temporary_deleted_by: ADMIN.id,
          temporary_deleted_reason: 'Stage one',
        },
      ],
    });
    const list = await fakes.service.listTemporaryDeleted(ADMIN);
    expect(list.items).toEqual([
      {
        id: TARGET_ID,
        riderName: 'Target Rider',
        phoneMasked: '+977******4567',
        temporaryDeletedAt: '2026-12-26T02:00:00.000Z',
        temporaryDeletedBy: ADMIN.id,
        temporaryDeletedReason: 'Stage one',
        reason: 'Stage one',
        blockers: ['cod_outstanding'],
      },
    ]);
    expect(JSON.stringify(list)).not.toContain('9812344567');
  });

  it('suspending a rider forces offline; status PATCH refuses a trashed rider', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    await fakes.service.updateStatus(ADMIN, TARGET_ID, SUSPEND, {});
    expect(fakes.forceRiderOffline).toHaveBeenCalledWith(expect.anything(), TARGET_ID);
    expect(fakes.order).toEqual([
      'updateStatus',
      'forceRiderOffline',
      'revokeInTx',
      'audit',
      'commit',
      'denySessions',
    ]);

    const trashed = build({ target: trashedRider() });
    await expect(
      codeOf(
        trashed.service.updateStatus(
          ADMIN,
          TARGET_ID,
          { status: 'active', reason: 'Sneak back' },
          {},
        ),
      ),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
    expect(trashed.updateStatus).not.toHaveBeenCalled();
  });
});

describe('AdminUsersService rider deletion requests (0035)', () => {
  it('approve moves the rider to temporary-deleted, not permanent', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    const result = await fakes.service.approveDeletionRequest(ADMIN, REQUEST_ID, {});
    expect(result).toEqual({
      id: REQUEST_ID,
      riderUserId: TARGET_ID,
      status: 'approved',
      reviewedAt: '2026-12-26T03:00:00.000Z',
      reviewReason: null,
      temporaryDeletedAt: '2026-12-26T02:00:00.000Z',
    });
    expect(fakes.temporaryDeleteUser).toHaveBeenCalled();
    expect(fakes.scrubLinkages).not.toHaveBeenCalled();
    const audits = JSON.stringify(fakes.auditRecord.mock.calls.map((call) => call[1]));
    expect(audits).toContain('rider.temporary_delete');
    expect(audits).toContain('rider.deletion_request_approve');
    expect(fakes.denySessions).toHaveBeenCalledWith(['family-1']);
  });

  it('approve allows COD remaining but refuses a working rider, request stays pending', async () => {
    const cod = build({
      target: userRow({ role: 'rider' }),
      facts: { ...CLEAR_FACTS, codOutstanding: '450.00', unpaidEarnings: 1 },
    });
    await expect(cod.service.approveDeletionRequest(ADMIN, REQUEST_ID, {})).resolves.toMatchObject({
      status: 'approved',
    });

    const working = build({
      target: userRow({ role: 'rider' }),
      facts: { ...CLEAR_FACTS, riderOnline: true },
    });
    const error = await working.service
      .approveDeletionRequest(ADMIN, REQUEST_ID, {})
      .catch((e: unknown) => e);
    expect((error as AppError).code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect((error as AppError).params?.blockers).toBe('rider_online');
    expect(working.temporaryDeleteUser).not.toHaveBeenCalled();
    expect(working.order).not.toContain('markDeletionRequestReviewed');
  });

  it('approve when already temporary-deleted only records the decision', async () => {
    const fakes = build({
      target: userRow({
        role: 'rider',
        status: 'suspended',
        temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
        temporary_deleted_by: ADMIN.id,
        temporary_deleted_reason: 'Stage one',
      }),
    });
    const result = await fakes.service.approveDeletionRequest(ADMIN, REQUEST_ID, {});
    expect(result.status).toBe('approved');
    expect(result.temporaryDeletedAt).toBe('2026-12-26T02:00:00.000Z');
    expect(fakes.temporaryDeleteUser).not.toHaveBeenCalled();
  });

  it('reject requires the decision path and records the reason; decided is 409, missing 404', async () => {
    const fakes = build({ target: userRow({ role: 'rider' }) });
    const result = await fakes.service.rejectDeletionRequest(
      ADMIN,
      REQUEST_ID,
      { reason: 'COD still outstanding' },
      {},
    );
    expect(result).toMatchObject({
      status: 'rejected',
      reviewReason: 'COD still outstanding',
      temporaryDeletedAt: null,
    });
    expect(fakes.temporaryDeleteUser).not.toHaveBeenCalled();

    const decided = build({
      deletionRequest: {
        id: REQUEST_ID,
        rider_user_id: TARGET_ID,
        reason: null,
        status: 'approved',
        reviewed_by: ADMIN.id,
        review_reason: null,
        reviewed_at: new Date(),
        created_at: new Date(),
        updated_at: new Date(),
      },
    });
    await expect(
      codeOf(decided.service.approveDeletionRequest(ADMIN, REQUEST_ID, {})),
    ).resolves.toBe('ACCOUNT_STATUS_CONFLICT');
    const missing = build({ deletionRequest: null });
    await expect(
      codeOf(missing.service.rejectDeletionRequest(ADMIN, REQUEST_ID, { reason: 'x' }, {})),
    ).resolves.toBe('NOT_FOUND');
  });

  it('list computes approval (working) and permanent blockers, masked phone', async () => {
    const fakes = build({
      facts: {
        ...CLEAR_FACTS,
        riderOnline: true,
        codOutstanding: '450.00',
        unpaidEarnings: 1,
      },
      deletionRequests: [
        {
          id: REQUEST_ID,
          rider_user_id: TARGET_ID,
          reason: 'Leaving',
          status: 'pending',
          reviewed_by: null,
          review_reason: null,
          reviewed_at: null,
          created_at: new Date('2026-12-25T00:00:00.000Z'),
          updated_at: new Date('2026-12-25T00:00:00.000Z'),
          rider_name: 'Target Rider',
          rider_phone: '+9779812344567',
        },
      ],
    });
    const list = await fakes.service.listDeletionRequests(ADMIN, { status: 'pending' });
    expect(list.items).toEqual([
      expect.objectContaining({
        id: REQUEST_ID,
        riderUserId: TARGET_ID,
        riderName: 'Target Rider',
        phoneMasked: '+977******4567',
        status: 'pending',
        blockers: ['rider_online'],
        permanentBlockers: ['rider_online', 'unpaid_earnings', 'cod_outstanding'],
      }),
    ]);
    expect(JSON.stringify(list)).not.toContain('9812344567');
  });
});
