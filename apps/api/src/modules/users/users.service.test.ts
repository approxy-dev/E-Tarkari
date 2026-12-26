import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../../auth/session.service.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import { UsersService } from './users.service.js';
import type { UsersRepository, UserRow } from './users.repository.js';

/**
 * Profile and account-deletion decisions, against fakes. The e2e suite
 * proves the SQL; this file proves the ordering and the refusals a
 * database run cannot isolate: email verification is cleared only on a
 * real change, an active order blocks deletion before anything is
 * scrubbed, and the deny-list is written only after the transaction —
 * never when it rolls back.
 */

const CALLER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};

function userRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: CALLER.id,
    phone: '+9779812345678',
    email: 'customer@example.com',
    full_name: 'Test Customer',
    role: 'customer',
    status: 'active',
    preferred_language: 'ne',
    phone_verified_at: new Date('2026-01-01T00:00:00Z'),
    temporary_deleted_at: null,
    temporary_deleted_by: null,
    temporary_deleted_reason: null,
    ...overrides,
  };
}

interface Fakes {
  service: UsersService;
  updateProfile: ReturnType<typeof vi.fn>;
  anonymise: ReturnType<typeof vi.fn>;
  insertDeletionRequest: ReturnType<typeof vi.fn>;
  cancelPendingDeletionRequest: ReturnType<typeof vi.fn>;
  scrubAddresses: ReturnType<typeof vi.fn>;
  deleteDeviceTokens: ReturnType<typeof vi.fn>;
  deleteNotifications: ReturnType<typeof vi.fn>;
  deleteFavorites: ReturnType<typeof vi.fn>;
  revokeInTx: ReturnType<typeof vi.fn>;
  denySessions: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  txActors: Array<string | null>;
  order: string[];
}

function build(
  options: {
    current?: UserRow | null;
    activeOrders?: boolean;
    moneyBlockers?: { pendingRefunds: number; openReturns: number };
    pendingRequest?: object | null;
    latestRequest?: object | null;
    txFails?: boolean;
  } = {},
): Fakes {
  const order: string[] = [];
  const txActors: Array<string | null> = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const current = options.current === undefined ? userRow() : options.current;

  const db = {
    withTx: async <T>(actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> => {
      txActors.push(actor);
      const result = await fn(stubClient);
      if (options.txFails) throw new Error('commit failed');
      order.push('commit');
      return result;
    },
  } as unknown as DbService;

  const updateProfile = vi.fn(async (_client: TxClient, _id: string, patch: object) => {
    order.push('updateProfile');
    return userRow({
      full_name: (patch as { fullName?: string }).fullName ?? 'Test Customer',
      email:
        (patch as { email?: string | null }).email === undefined
          ? (current?.email ?? null)
          : ((patch as { email?: string | null }).email ?? null),
    });
  });
  const anonymise = vi.fn(async () => {
    order.push('anonymise');
    return true;
  });
  const requestRow = {
    id: '22222222-2222-4222-8222-222222222222',
    rider_user_id: CALLER.id,
    reason: 'Leaving',
    status: 'pending',
    reviewed_by: null,
    review_reason: null,
    reviewed_at: null,
    created_at: new Date('2026-12-26T00:00:00.000Z'),
    updated_at: new Date('2026-12-26T00:00:00.000Z'),
  };
  const insertDeletionRequest = vi.fn(async () => {
    order.push('insertDeletionRequest');
    return requestRow;
  });
  const cancelPendingDeletionRequest = vi.fn(async () =>
    options.pendingRequest === null ? null : { ...requestRow, status: 'cancelled' },
  );
  const scrubAddresses = vi.fn(async () => {
    order.push('scrubAddresses');
    return 2;
  });
  const deleteDeviceTokens = vi.fn(async () => {
    order.push('deleteDeviceTokens');
    return 1;
  });
  const deleteNotifications = vi.fn(async () => {
    order.push('deleteNotifications');
    return 5;
  });
  const deleteFavorites = vi.fn(async () => {
    order.push('deleteFavorites');
    return 2;
  });
  const repo = {
    findLiveById: async () => current,
    lockLiveById: async () => current,
    updateProfile,
    hasActiveOrders: async () => options.activeOrders ?? false,
    deletionMoneyBlockers: async () =>
      options.moneyBlockers ?? { pendingRefunds: 0, openReturns: 0 },
    findPendingDeletionRequest: async () => options.pendingRequest ?? null,
    findLatestDeletionRequest: async () => options.latestRequest ?? null,
    insertDeletionRequest,
    cancelPendingDeletionRequest,
    anonymiseForDeletion: anonymise,
    scrubAddressesForDeletion: scrubAddresses,
    deleteDeviceTokens,
    deleteNotifications,
    deleteFavorites,
  } as unknown as UsersRepository;

  const revokeInTx = vi.fn(async () => {
    order.push('revokeInTx');
    return { revokedTokens: 3, familyIds: ['family-1', 'family-2'] };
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
    service: new UsersService(db, repo, sessions, audit),
    updateProfile,
    anonymise,
    insertDeletionRequest,
    cancelPendingDeletionRequest,
    scrubAddresses,
    deleteDeviceTokens,
    deleteNotifications,
    deleteFavorites,
    revokeInTx,
    denySessions,
    auditRecord,
    txActors,
    order,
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

describe('UsersService.getProfile', () => {
  it('returns the full own phone and the verified flag', async () => {
    const { service } = build();
    await expect(service.getProfile(CALLER)).resolves.toEqual({
      id: CALLER.id,
      role: 'customer',
      fullName: 'Test Customer',
      phone: '+9779812345678',
      email: 'customer@example.com',
      preferredLanguage: 'ne',
      status: 'active',
      phoneVerified: true,
    });
  });

  it('answers 401 when the account behind the token is gone', async () => {
    const { service } = build({ current: null });
    await expect(codeOf(service.getProfile(CALLER))).resolves.toBe('UNAUTHORIZED');
  });
});

describe('UsersService.updateProfile', () => {
  it('does not clear verification when the same email is sent back in another case', async () => {
    const fakes = build();
    await fakes.service.updateProfile(CALLER, { email: 'customer@example.com' });
    // `email: undefined` is the repository signal for "leave the column and
    // its verification alone".
    expect(fakes.updateProfile).toHaveBeenCalledWith(expect.anything(), CALLER.id, {
      fullName: undefined,
      preferredLanguage: undefined,
      email: undefined,
    });
    expect(fakes.txActors).toEqual([CALLER.id]);
  });

  it('passes a genuinely new email through, so verification is cleared', async () => {
    const fakes = build();
    const profile = await fakes.service.updateProfile(CALLER, { email: 'new@example.com' });
    expect(fakes.updateProfile).toHaveBeenCalledWith(
      expect.anything(),
      CALLER.id,
      expect.objectContaining({ email: 'new@example.com' }),
    );
    expect(profile.email).toBe('new@example.com');
  });

  it('passes an explicit null through to clear the email', async () => {
    const fakes = build();
    await fakes.service.updateProfile(CALLER, { email: null });
    expect(fakes.updateProfile).toHaveBeenCalledWith(
      expect.anything(),
      CALLER.id,
      expect.objectContaining({ email: null }),
    );
  });
});

describe('UsersService.deleteAccount', () => {
  it('refuses rider/owner/staff/admin before touching the database', async () => {
    for (const role of ['rider', 'store_owner', 'store_staff', 'admin'] as const) {
      const fakes = build();
      await expect(
        codeOf(fakes.service.deleteAccount({ ...CALLER, role }, { ip: null })),
      ).resolves.toBe('FORBIDDEN');
      expect(fakes.txActors).toEqual([]);
    }
  });

  it('blocks on a non-terminal order and scrubs nothing', async () => {
    const fakes = build({ activeOrders: true });
    await expect(codeOf(fakes.service.deleteAccount(CALLER, { ip: null }))).resolves.toBe(
      'ACCOUNT_HAS_ACTIVE_ORDERS',
    );
    expect(fakes.anonymise).not.toHaveBeenCalled();
    expect(fakes.scrubAddresses).not.toHaveBeenCalled();
    expect(fakes.denySessions).not.toHaveBeenCalled();
  });

  it('blocks on a pending refund / open return and scrubs nothing (T11.09)', async () => {
    const fakes = build({ moneyBlockers: { pendingRefunds: 1, openReturns: 2 } });
    const error = await fakes.service.deleteAccount(CALLER, { ip: null }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect((error as AppError).params?.blockers).toBe('pending_refund,open_return');
    expect(fakes.anonymise).not.toHaveBeenCalled();
    expect(fakes.deleteNotifications).not.toHaveBeenCalled();
    expect(fakes.denySessions).not.toHaveBeenCalled();
  });

  it('anonymises, scrubs, revokes and audits in one tx, then deny-lists after commit', async () => {
    const fakes = build();
    await fakes.service.deleteAccount(CALLER, { ip: '203.0.113.9' });

    expect(fakes.txActors).toEqual([CALLER.id]);
    expect(fakes.order).toEqual([
      'anonymise',
      'scrubAddresses',
      'deleteDeviceTokens',
      'deleteNotifications',
      'deleteFavorites',
      'revokeInTx',
      'audit',
      'commit',
      'denySessions',
    ]);
    expect(fakes.denySessions).toHaveBeenCalledWith(['family-1', 'family-2']);
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: CALLER.id,
        action: 'user.delete_account',
        entityType: 'user',
        entityId: CALLER.id,
        data: {
          role: 'customer',
          deletedAddresses: 2,
          deletedDeviceTokens: 1,
          deletedNotifications: 5,
          deletedFavorites: 2,
          revokedTokens: 3,
        },
        ip: '203.0.113.9',
      }),
    );
  });

  it('refuses a rider even when the token claims customer but the row is rider', async () => {
    const fakes = build({ current: userRow({ role: 'rider' }) });
    await expect(codeOf(fakes.service.deleteAccount(CALLER, { ip: null }))).resolves.toBe(
      'FORBIDDEN',
    );
    expect(fakes.anonymise).not.toHaveBeenCalled();
    expect(fakes.denySessions).not.toHaveBeenCalled();
  });

  it('never deny-lists when the transaction fails', async () => {
    const fakes = build({ txFails: true });
    await expect(fakes.service.deleteAccount(CALLER, { ip: null })).rejects.toThrow(
      'commit failed',
    );
    expect(fakes.denySessions).not.toHaveBeenCalled();
  });
});

describe('UsersService rider deletion requests (0035)', () => {
  const RIDER = { ...CALLER, role: 'rider' as const };

  it('creates a pending request and audits without the free-text reason', async () => {
    const fakes = build({ current: userRow({ role: 'rider' }) });
    const created = await fakes.service.createDeletionRequest(
      RIDER,
      { reason: 'Leaving' },
      { ip: '203.0.113.9' },
    );
    expect(created).toEqual({
      id: '22222222-2222-4222-8222-222222222222',
      status: 'pending',
      reason: 'Leaving',
      createdAt: '2026-12-26T00:00:00.000Z',
    });
    expect(fakes.insertDeletionRequest).toHaveBeenCalledWith(
      expect.anything(),
      CALLER.id,
      'Leaving',
    );
    const auditArg = JSON.stringify(fakes.auditRecord.mock.calls[0]?.[1]);
    expect(auditArg).toContain('rider.deletion_request');
    expect(auditArg).not.toContain('Leaving');
  });

  it('is idempotent: a repeat ask returns the existing pending request, writes nothing', async () => {
    const existing = {
      id: '33333333-3333-4333-8333-333333333333',
      rider_user_id: CALLER.id,
      reason: 'First reason',
      status: 'pending',
      reviewed_by: null,
      review_reason: null,
      reviewed_at: null,
      created_at: new Date('2026-12-25T00:00:00.000Z'),
      updated_at: new Date('2026-12-25T00:00:00.000Z'),
    };
    const fakes = build({ current: userRow({ role: 'rider' }), pendingRequest: existing });
    const created = await fakes.service.createDeletionRequest(
      RIDER,
      { reason: 'Second reason' },
      { ip: null },
    );
    expect(created).toEqual({
      id: existing.id,
      status: 'pending',
      reason: 'First reason',
      createdAt: '2026-12-25T00:00:00.000Z',
    });
    expect(fakes.insertDeletionRequest).not.toHaveBeenCalled();
    expect(fakes.auditRecord).not.toHaveBeenCalled();
  });

  it('refuses non-riders on every request operation', async () => {
    const fakes = build();
    await expect(
      codeOf(fakes.service.createDeletionRequest(CALLER, {}, { ip: null })),
    ).resolves.toBe('FORBIDDEN');
    await expect(codeOf(fakes.service.getDeletionRequest(CALLER))).resolves.toBe('FORBIDDEN');
    await expect(codeOf(fakes.service.cancelDeletionRequest(CALLER, { ip: null }))).resolves.toBe(
      'FORBIDDEN',
    );
    expect(fakes.txActors).toEqual([]);
  });

  it('returns the latest request or null', async () => {
    const none = build({ current: userRow({ role: 'rider' }) });
    await expect(none.service.getDeletionRequest(RIDER)).resolves.toEqual({ request: null });

    const rejected = {
      id: '44444444-4444-4444-8444-444444444444',
      rider_user_id: CALLER.id,
      reason: null,
      status: 'rejected',
      reviewed_by: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      review_reason: 'COD still outstanding',
      reviewed_at: new Date('2026-12-26T01:00:00.000Z'),
      created_at: new Date('2026-12-25T00:00:00.000Z'),
      updated_at: new Date('2026-12-26T01:00:00.000Z'),
    };
    const fakes = build({ current: userRow({ role: 'rider' }), latestRequest: rejected });
    await expect(fakes.service.getDeletionRequest(RIDER)).resolves.toEqual({
      request: {
        id: rejected.id,
        status: 'rejected',
        reason: null,
        createdAt: '2026-12-25T00:00:00.000Z',
        reviewedAt: '2026-12-26T01:00:00.000Z',
        reviewReason: 'COD still outstanding',
      },
    });
  });

  it('cancels a pending request, and 404s when none is pending', async () => {
    const fakes = build({ current: userRow({ role: 'rider' }) });
    await fakes.service.cancelDeletionRequest(RIDER, { ip: null });
    expect(fakes.cancelPendingDeletionRequest).toHaveBeenCalledWith(expect.anything(), CALLER.id);
    expect(JSON.stringify(fakes.auditRecord.mock.calls[0]?.[1])).toContain(
      'rider.deletion_request_cancel',
    );

    const none = build({ current: userRow({ role: 'rider' }), pendingRequest: null });
    // pendingRequest null also drives the cancel fake to null.
    await expect(codeOf(none.service.cancelDeletionRequest(RIDER, { ip: null }))).resolves.toBe(
      'NOT_FOUND',
    );
  });
});
