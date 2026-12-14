import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { encodeCursor } from '../../common/pagination/pagination.js';
import type { DbService } from '../../db/db.service.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import type { AdminRefundRow, RefundsRepository } from './refunds.repository.js';
import { RefundsService } from './refunds.service.js';

/**
 * Refund decisions against fakes (T5.05): routing (wallet/COD/
 * store-credit never ask the provider; eSewa/Khalti ask before
 * the transition), the stub's refusal propagating so the
 * transaction rolls back with the refund still pending, a
 * provider-pending answer recording its reference without
 * deciding, repeat decisions conflicting, and fail storing
 * its reason. The e2e suite proves the same against real
 * PostgreSQL, including the wallet credit itself.
 */

const ADMIN: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  sessionId: 'family-1',
};
const REFUND_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PAYMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function refundRow(overrides: Partial<AdminRefundRow> = {}): AdminRefundRow {
  return {
    id: REFUND_ID,
    order_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    order_number: '1042',
    store_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    customer_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    customer_full_name: 'Test Customer',
    customer_phone: '+9779800000000',
    payment_id: PAYMENT_ID,
    return_request_id: null,
    method: 'wallet',
    provider_txn_id: null,
    resolution: null,
    amount: '50.00',
    status: 'pending',
    reason: 'weight adjustment',
    provider_ref: null,
    processed_by: null,
    created_at: '2026-12-14T00:00:00.000Z',
    processed_at: null,
    age_seconds: 3600,
    created_at_cursor: '2026-12-14T00:00:00.000000Z',
    ...overrides,
  };
}

function harness(row: AdminRefundRow = refundRow()) {
  const repo = {
    list: vi.fn(async (): Promise<AdminRefundRow[]> => [row]),
    findById: vi.fn(async (): Promise<AdminRefundRow | null> => row),
    lockById: vi.fn(async (): Promise<AdminRefundRow | null> => row),
    markProcessed: vi.fn(
      async (
        _client: unknown,
        _id: string,
        adminId: string,
        providerRef: string | null,
      ): Promise<AdminRefundRow | null> =>
        refundRow({
          ...row,
          status: 'processed',
          processed_by: adminId,
          processed_at: '2026-12-14T01:00:00.000Z',
          provider_ref: providerRef,
          age_seconds: 3600,
        }),
    ),
    recordProviderRef: vi.fn(
      async (
        _client: unknown,
        _id: string,
        providerRef: string | null,
      ): Promise<AdminRefundRow | null> => refundRow({ ...row, provider_ref: providerRef }),
    ),
    markFailed: vi.fn(
      async (
        _client: unknown,
        _id: string,
        adminId: string,
        reason: string,
      ): Promise<AdminRefundRow | null> =>
        refundRow({
          ...row,
          status: 'failed',
          processed_by: adminId,
          processed_at: '2026-12-14T01:00:00.000Z',
          reason,
        }),
    ),
  };
  const audit = { record: vi.fn(async () => true) };
  const provider: PaymentProviderPort = {
    isEnabled: vi.fn(() => true),
    initiate: vi.fn(async () => ({ redirect: null, providerRef: 'ref-1' })),
    verifyCallback: vi.fn(async () => {
      throw new AppError('NOT_IMPLEMENTED');
    }),
    refund: vi.fn(async () => ({ providerRefundId: 'prov-ref-1', status: 'processed' as const })),
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: object) => Promise<unknown>) => fn({})),
  };
  const service = new RefundsService(
    db as unknown as DbService,
    repo as unknown as RefundsRepository,
    audit as unknown as AuditService,
    provider,
    mockNotifications().service,
  );
  return { service, repo, audit, provider };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error('expected the call to throw');
}

describe('RefundsService.list/get', () => {
  it('pages oldest first and mints the cursor from the last returned row', async () => {
    const { service, repo } = harness();
    repo.list.mockResolvedValue([
      refundRow(),
      refundRow({ id: PAYMENT_ID, created_at_cursor: '2026-12-14T00:01:00.000000Z' }),
      refundRow({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }),
    ]);
    const page = await service.list(ADMIN, { status: 'pending', limit: 2 });
    expect(page.items.map((item) => item.id)).toEqual([REFUND_ID, PAYMENT_ID]);
    expect(page.items[0]).toMatchObject({
      method: 'wallet',
      destination: 'wallet',
      ageSeconds: 3600,
      customer: { fullName: 'Test Customer' },
    });
    expect(page.nextCursor).toBe(
      encodeCursor({ c: '2026-12-14T00:01:00.000000Z', id: PAYMENT_ID }),
    );
    expect(repo.list).toHaveBeenCalledWith('pending', null, 3);
  });

  it('refuses a forged cursor, a non-admin, and reads a malformed id as missing', async () => {
    const { service } = harness();
    expect(await codeOf(service.list(ADMIN, { cursor: encodeCursor({ c: 'x', id: 'y' }) }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await codeOf(service.list({ ...ADMIN, role: 'customer' }, {}))).toBe('FORBIDDEN');
    expect(await codeOf(service.get(ADMIN, 'not-a-uuid'))).toBe('NOT_FOUND');
    expect(await codeOf(service.process({ ...ADMIN, role: 'rider' }, REFUND_ID))).toBe('FORBIDDEN');
  });
});

describe('RefundsService.process routing', () => {
  it.each([
    ['wallet', null, 'wallet'],
    ['cod', null, 'wallet'],
    ['esewa', 'store_credit', 'store_credit'],
  ] as const)(
    '%s (resolution %s) processes without asking the provider',
    async (method, resolution, destination) => {
      const { service, repo, audit, provider } = harness(
        refundRow({ method, resolution, provider_txn_id: 'txn-1' }),
      );
      const refund = await service.process(ADMIN, REFUND_ID);
      expect(refund).toMatchObject({ status: 'processed', destination, processedBy: ADMIN.id });
      expect(provider.refund).not.toHaveBeenCalled();
      expect(repo.markProcessed).toHaveBeenCalledWith(expect.anything(), REFUND_ID, ADMIN.id, null);
      expect(audit.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          actorUserId: ADMIN.id,
          action: 'refund.process',
          entityType: 'refund',
          entityId: REFUND_ID,
          data: expect.objectContaining({ method, destination, outcome: 'processed' }),
        }),
      );
    },
  );

  it('asks the provider before transitioning and stores its reference', async () => {
    const { service, repo, audit, provider } = harness(
      refundRow({ method: 'esewa', provider_txn_id: 'txn-9', reason: 'order cancelled' }),
    );
    const refund = await service.process(ADMIN, REFUND_ID);
    expect(provider.refund).toHaveBeenCalledWith({
      provider: 'esewa',
      refundId: REFUND_ID,
      paymentId: PAYMENT_ID,
      providerTxnId: 'txn-9',
      amount: '50.00',
      reason: 'order cancelled',
    });
    expect(refund).toMatchObject({
      status: 'processed',
      destination: 'provider',
      providerRef: 'prov-ref-1',
      processedBy: ADMIN.id,
    });
    expect(repo.markProcessed).toHaveBeenCalledWith(
      expect.anything(),
      REFUND_ID,
      ADMIN.id,
      'prov-ref-1',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'refund.process',
        data: expect.objectContaining({ outcome: 'processed', providerRefundId: 'prov-ref-1' }),
      }),
    );
  });

  it('propagates the stub refusal with no transition and no audit', async () => {
    const { service, repo, audit, provider } = harness(
      refundRow({ method: 'khalti', provider_txn_id: 'txn-9' }),
    );
    vi.mocked(provider.refund).mockRejectedValue(new AppError('NOT_IMPLEMENTED'));
    expect(await codeOf(service.process(ADMIN, REFUND_ID))).toBe('NOT_IMPLEMENTED');
    // The adapter is asked before any write, so the rollback
    // leaves the refund pending exactly as it was.
    expect(repo.markProcessed).not.toHaveBeenCalled();
    expect(repo.recordProviderRef).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a provider-pending answer records the reference and stays pending', async () => {
    const { service, repo, audit, provider } = harness(
      refundRow({ method: 'esewa', provider_txn_id: 'txn-9' }),
    );
    vi.mocked(provider.refund).mockResolvedValue({
      providerRefundId: 'prov-ref-pending',
      status: 'pending',
    });
    const refund = await service.process(ADMIN, REFUND_ID);
    expect(refund).toMatchObject({
      status: 'pending',
      providerRef: 'prov-ref-pending',
      processedBy: null,
      processedAt: null,
    });
    expect(repo.markProcessed).not.toHaveBeenCalled();
    expect(repo.recordProviderRef).toHaveBeenCalledWith(
      expect.anything(),
      REFUND_ID,
      'prov-ref-pending',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'refund.process',
        data: expect.objectContaining({ outcome: 'provider_pending' }),
      }),
    );
  });

  it('refuses a provider refund with no transaction id, still pending', async () => {
    const { service, repo, provider } = harness(
      refundRow({ method: 'esewa', provider_txn_id: null }),
    );
    const error = await service.process(ADMIN, REFUND_ID).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('REFUND_STATUS_CONFLICT');
    expect((error as AppError).params).toMatchObject({ reason: 'provider_txn_missing' });
    expect(provider.refund).not.toHaveBeenCalled();
    expect(repo.markProcessed).not.toHaveBeenCalled();
  });
});

describe('RefundsService terminal decisions', () => {
  it('repeat process and fail-after-process conflict with from/to params', async () => {
    const { service, provider } = harness(refundRow({ status: 'processed' }));
    const error = await service.process(ADMIN, REFUND_ID).catch((caught: unknown) => caught);
    expect((error as AppError).code).toBe('REFUND_STATUS_CONFLICT');
    expect((error as AppError).params).toEqual({
      fromStatus: 'processed',
      toStatus: 'processed',
    });
    expect(provider.refund).not.toHaveBeenCalled();
    expect(await codeOf(service.fail(ADMIN, REFUND_ID, { reason: 'too late' }))).toBe(
      'REFUND_STATUS_CONFLICT',
    );
  });

  it('fail stores the reason, audits the queued reason it replaced, and is terminal', async () => {
    const { service, repo, audit } = harness();
    const refund = await service.fail(ADMIN, REFUND_ID, { reason: 'duplicate refund' });
    expect(refund).toMatchObject({
      status: 'failed',
      reason: 'duplicate refund',
      processedBy: ADMIN.id,
    });
    expect(repo.markFailed).toHaveBeenCalledWith(
      expect.anything(),
      REFUND_ID,
      ADMIN.id,
      'duplicate refund',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'refund.fail',
        entityType: 'refund',
        oldData: { status: 'pending', reason: 'weight adjustment' },
        data: expect.objectContaining({ reason: 'duplicate refund', destination: 'wallet' }),
      }),
    );

    const failed = harness(refundRow({ status: 'failed', reason: 'duplicate refund' }));
    expect(await codeOf(failed.service.process(ADMIN, REFUND_ID))).toBe('REFUND_STATUS_CONFLICT');
    expect(failed.repo.markProcessed).not.toHaveBeenCalled();
  });

  it('a missing refund is the plain 404 for process and fail', async () => {
    const { service, repo } = harness();
    repo.lockById.mockResolvedValue(null);
    expect(await codeOf(service.process(ADMIN, REFUND_ID))).toBe('NOT_FOUND');
    expect(await codeOf(service.fail(ADMIN, REFUND_ID, { reason: 'x' }))).toBe('NOT_FOUND');
    expect(await codeOf(service.process(ADMIN, 'nope'))).toBe('NOT_FOUND');
  });
});
