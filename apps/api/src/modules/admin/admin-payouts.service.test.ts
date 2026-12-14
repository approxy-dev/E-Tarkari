import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import type { EncryptionService } from '../../crypto/crypto.module.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type {
  MoneyRepository,
  RiderBalanceRow,
  RiderPayoutRow,
} from '../riders/money.repository.js';
import { AdminPayoutsService } from './admin-payouts.service.js';

/**
 * Admin payout decisions against fakes (T6.08): process/reject
 * state judging (double-process refused), reject releasing via
 * the repository write, remittance bounds, and audit payloads
 * without the account reference. The e2e suite proves the DB
 * guard, the earnings flip/release and the remittance bound
 * against real PostgreSQL.
 */

const ADMIN: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  sessionId: 'family-1',
};
const RIDER_USER: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'rider',
  sessionId: 'family-2',
};
const RIDER_ID = '33333333-3333-4333-8333-333333333333';
const PAYOUT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-14T03:04:05.000Z');
const ACCOUNT_REF = '5551234567';

function payoutRow(overrides: Partial<RiderPayoutRow> = {}): RiderPayoutRow {
  return {
    id: PAYOUT_ID,
    rider_id: RIDER_ID,
    amount: '90.00',
    method: 'esewa',
    account_ref: Buffer.from(`enc:${ACCOUNT_REF}`).toString('base64'),
    status: 'requested',
    note: null,
    reference: null,
    earnings_count: 2,
    requested_at: NOW,
    processed_at: null,
    requested_at_cursor: '2026-12-14T03:04:05.000000Z',
    rider_user_id: RIDER_USER.id,
    rider_full_name: 'Test Rider',
    rider_phone: '+9779811111111',
    ...overrides,
  };
}

function balanceRow(overrides: Partial<RiderBalanceRow> = {}): RiderBalanceRow {
  return {
    rider_id: RIDER_ID,
    earnings_unpaid: '90.00',
    cod_collected: '150.00',
    cod_remitted: '0.00',
    cod_outstanding: '150.00',
    net_payable: '-60.00',
    open_payout_amount: '0.00',
    paid_out_total: '0.00',
    bundle_amount: '90.00',
    ...overrides,
  };
}

interface HarnessOptions {
  current?: RiderPayoutRow | null;
  after?: RiderPayoutRow;
  riderExists?: boolean;
  balance?: RiderBalanceRow;
}

function harness(options: HarnessOptions = {}) {
  const auditEvents: Array<Record<string, unknown>> = [];
  const writes: Array<[string, ...unknown[]]> = [];
  const current = options.current === undefined ? payoutRow() : options.current;

  const repo = {
    payoutRiderId: vi.fn(async () => (current === null ? null : RIDER_ID)),
    lockRiderById: vi.fn(async () => options.riderExists ?? true),
    lockPayout: vi.fn(async () => current),
    processPayout: vi.fn(async (...args: unknown[]) => {
      writes.push(['process', ...args.slice(1)]);
    }),
    rejectPayout: vi.fn(async (...args: unknown[]) => {
      writes.push(['reject', ...args.slice(1)]);
    }),
    insertRemittance: vi.fn(async (_client: TxClient, remittance: unknown) => {
      writes.push(['remit', remittance]);
      return PAYOUT_ID;
    }),
    balance: vi.fn(async () => options.balance ?? balanceRow()),
    payoutInTx: vi.fn(
      async () =>
        options.after ?? payoutRow({ status: 'paid', reference: 'TXN-1', processed_at: NOW }),
    ),
    adminPayout: vi.fn(async () => current),
    payoutEarnings: vi.fn(async () => []),
    listAdminPayouts: vi.fn(async () => []),
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: TxClient) => Promise<unknown>) =>
      fn({} as TxClient),
    ),
  };
  const audit = {
    record: vi.fn(async (_client: TxClient, event: Record<string, unknown>) => {
      auditEvents.push(event);
      return true;
    }),
  };
  const encryption = {
    encrypt: vi.fn((_purpose: string, plaintext: string) => Buffer.from(`enc:${plaintext}`)),
    decrypt: vi.fn((_purpose: string, payload: Buffer) => {
      const text = payload.toString();
      if (!text.startsWith('enc:')) throw new Error('undecryptable');
      return text.slice(4);
    }),
  };
  const service = new AdminPayoutsService(
    db as unknown as DbService,
    repo as unknown as MoneyRepository,
    audit as unknown as AuditService,
    encryption as unknown as EncryptionService,
    mockNotifications().service,
  );
  return { service, repo, auditEvents, writes };
}

describe('AdminPayoutsService.process', () => {
  it('marks paid with the reference, masked account, one audit row', async () => {
    const { service, writes, auditEvents } = harness();
    const result = await service.process(ADMIN, PAYOUT_ID, { reference: 'TXN-1' });
    expect(result).toMatchObject({
      status: 'paid',
      reference: 'TXN-1',
      accountRefMasked: '****4567',
      rider: { id: RIDER_ID, fullName: 'Test Rider' },
    });
    expect(JSON.stringify(result)).not.toContain(ACCOUNT_REF);
    expect(writes).toEqual([['process', PAYOUT_ID, ADMIN.id, 'TXN-1']]);
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({ action: 'payout.process' });
    expect(JSON.stringify(auditEvents)).not.toContain(ACCOUNT_REF);
  });

  it('double-process is a status conflict, never a re-stamp', async () => {
    const { service, writes } = harness({
      current: payoutRow({ status: 'paid', processed_at: NOW }),
    });
    await expect(service.process(ADMIN, PAYOUT_ID, {})).rejects.toMatchObject({
      code: 'PAYOUT_STATUS_CONFLICT',
      params: { reason: 'already_decided', fromStatus: 'paid' },
    });
    expect(writes).toHaveLength(0);
  });

  it('a missing payout is 404 and a non-admin is 403', async () => {
    const { service } = harness({ current: null });
    await expect(service.process(ADMIN, PAYOUT_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.process(RIDER_USER, PAYOUT_ID, {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('AdminPayoutsService.reject', () => {
  it('rejects with the rider-visible reason and audits the release', async () => {
    const { service, writes, auditEvents } = harness({
      after: payoutRow({ status: 'rejected', note: 'account mismatch', processed_at: NOW }),
    });
    const result = await service.reject(ADMIN, PAYOUT_ID, { reason: 'account mismatch' });
    expect(result).toMatchObject({ status: 'rejected', note: 'account mismatch' });
    expect(writes).toEqual([['reject', PAYOUT_ID, ADMIN.id, 'account mismatch']]);
    expect(auditEvents[0]).toMatchObject({
      action: 'payout.reject',
      data: { reason: 'account mismatch', earningsReleased: 2 },
    });
  });

  it('rejecting a paid payout conflicts', async () => {
    const { service } = harness({ current: payoutRow({ status: 'paid' }) });
    await expect(service.reject(ADMIN, PAYOUT_ID, { reason: 'too late' })).rejects.toMatchObject({
      code: 'PAYOUT_STATUS_CONFLICT',
    });
  });
});

describe('AdminPayoutsService.remitCod', () => {
  it('records a negative paid row and audits the position left', async () => {
    const { service, writes, auditEvents } = harness({
      after: payoutRow({
        amount: '-150.00',
        method: 'cash',
        account_ref: null,
        status: 'paid',
        reference: 'RCPT-1',
        earnings_count: 0,
        processed_at: NOW,
      }),
    });
    const result = await service.remitCod(ADMIN, RIDER_ID, {
      amount: '150.00',
      reference: 'RCPT-1',
    });
    expect(result).toMatchObject({
      type: 'cod_remittance',
      amount: '-150.00',
      status: 'paid',
      reference: 'RCPT-1',
    });
    expect(writes[0]?.[0]).toBe('remit');
    expect(writes[0]?.[1]).toMatchObject({ amount: '-150.00', reference: 'RCPT-1' });
    expect(auditEvents[0]).toMatchObject({
      action: 'cod.remit',
      data: { amount: '150.00', codOutstandingAfter: '0.00' },
    });
  });

  it('refuses over-remittance with the outstanding amount', async () => {
    const { service, writes } = harness();
    await expect(
      service.remitCod(ADMIN, RIDER_ID, { amount: '150.01', reference: 'RCPT-2' }),
    ).rejects.toMatchObject({
      code: 'COD_REMITTANCE_EXCEEDS_OUTSTANDING',
      params: { amount: '150.01', codOutstanding: '150.00' },
    });
    expect(writes).toHaveLength(0);
  });

  it('a missing rider is 404', async () => {
    const { service } = harness({ riderExists: false });
    await expect(
      service.remitCod(ADMIN, RIDER_ID, { amount: '10.00', reference: 'RCPT-3' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
