import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { EncryptionService } from '../../crypto/crypto.module.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { MoneyRepository, RiderBalanceRow, RiderPayoutRow } from './money.repository.js';
import { MoneyService } from './money.service.js';

/**
 * Rider-money decisions against fakes (T6.08): the balance
 * shape, payout bundling with the COD-held refusal, rider-scoped
 * idempotent replay/conflict, account encryption + masking, and
 * the not-onboarded/foreign 404s. The e2e suite proves the same
 * against real PostgreSQL, including the DB guard, the bundle
 * linking and the concurrent-request race these fakes cannot.
 */

const RIDER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'rider',
  sessionId: 'family-1',
};
const CUSTOMER: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'customer',
  sessionId: 'family-2',
};
const RIDER_ID = '33333333-3333-4333-8333-333333333333';
const PAYOUT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-14T03:04:05.000Z');
const ACCOUNT_REF = '5551234567';

function balanceRow(overrides: Partial<RiderBalanceRow> = {}): RiderBalanceRow {
  return {
    rider_id: RIDER_ID,
    earnings_unpaid: '90.00',
    cod_collected: '150.00',
    cod_remitted: '150.00',
    cod_outstanding: '0.00',
    net_payable: '90.00',
    open_payout_amount: '0.00',
    paid_out_total: '0.00',
    bundle_amount: '90.00',
    ...overrides,
  };
}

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
    rider_user_id: null,
    rider_full_name: null,
    rider_phone: null,
    ...overrides,
  };
}

interface HarnessOptions {
  riderId?: string | null;
  balance?: RiderBalanceRow;
  existing?: RiderPayoutRow | null;
  ownPayout?: RiderPayoutRow | null;
}

function harness(options: HarnessOptions = {}) {
  const auditEvents: Array<Record<string, unknown>> = [];
  const created: Array<Record<string, unknown>> = [];
  const riderId = options.riderId === undefined ? RIDER_ID : options.riderId;

  const repo = {
    riderIdByUserId: vi.fn(async () => riderId),
    riderIdByUserIdInTx: vi.fn(async () => riderId),
    lockRiderByUserId: vi.fn(async () => riderId),
    balance: vi.fn(async () => options.balance ?? balanceRow()),
    codDaily: vi.fn(async () => ({
      today: { day: '2026-12-14', orders: 1, cod_collected: '150.00' },
      recent: [{ day: '2026-12-14', orders: 1, cod_collected: '150.00' }],
    })),
    payoutByIdempotencyKey: vi.fn(async () => options.existing ?? null),
    createPayout: vi.fn(async (_client: TxClient, payout: Record<string, unknown>) => {
      created.push(payout);
      return PAYOUT_ID;
    }),
    payoutInTx: vi.fn(async () => payoutRow()),
    ownPayout: vi.fn(async () => options.ownPayout ?? null),
    payoutEarnings: vi.fn(async () => []),
    listEarnings: vi.fn(async () => []),
    listOwnPayouts: vi.fn(async () => []),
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
  const service = new MoneyService(
    db as unknown as DbService,
    repo as unknown as MoneyRepository,
    audit as unknown as AuditService,
    encryption as unknown as EncryptionService,
  );
  return { service, repo, auditEvents, created, encryption };
}

const BODY = { method: 'esewa' as const, accountRef: ACCOUNT_REF, idempotencyKey: 'key-12345678' };

describe('MoneyService.balance', () => {
  it('renders the position with available balance and COD days', async () => {
    const { service } = harness();
    const balance = await service.balance(RIDER);
    expect(balance).toMatchObject({
      riderId: RIDER_ID,
      earningsUnpaid: '90.00',
      codOutstanding: '0.00',
      netPayable: '90.00',
      availableBalance: '90.00',
      codToday: { date: '2026-12-14', orders: 1, codCollected: '150.00' },
    });
    expect(balance.codRecentDays).toHaveLength(1);
  });

  it('available balance goes negative while COD cash is held', async () => {
    const { service } = harness({
      balance: balanceRow({
        cod_remitted: '0.00',
        cod_outstanding: '150.00',
        net_payable: '-60.00',
      }),
    });
    const balance = await service.balance(RIDER);
    expect(balance.netPayable).toBe('-60.00');
    expect(balance.availableBalance).toBe('-60.00');
  });

  it('404s before onboarding and 403s other roles', async () => {
    const { service } = harness({ riderId: null });
    await expect(service.balance(RIDER)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.balance(CUSTOMER)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('MoneyService.requestPayout', () => {
  it('bundles, encrypts the account ref, masks it, and audits once', async () => {
    const { service, created, auditEvents } = harness();
    const result = await service.requestPayout(RIDER, BODY);
    expect(result.created).toBe(true);
    expect(result.payout).toMatchObject({
      id: PAYOUT_ID,
      amount: '90.00',
      method: 'esewa',
      accountRefMasked: '****4567',
      status: 'requested',
      earningsCount: 2,
    });
    expect(JSON.stringify(result.payout)).not.toContain(ACCOUNT_REF);
    // The repository received ciphertext, never the plaintext.
    expect(created[0]?.accountRefCipher).toBe(Buffer.from(`enc:${ACCOUNT_REF}`).toString('base64'));
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      action: 'payout.request',
      entityType: 'payout',
      entityId: PAYOUT_ID,
    });
    expect(JSON.stringify(auditEvents)).not.toContain(ACCOUNT_REF);
    expect(JSON.stringify(auditEvents)).not.toContain('key-12345678');
  });

  it('refuses while COD cash is held, naming the reason and amounts', async () => {
    const { service, created } = harness({
      balance: balanceRow({
        cod_remitted: '0.00',
        cod_outstanding: '150.00',
        net_payable: '-60.00',
      }),
    });
    const error = await service.requestPayout(RIDER, BODY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'PAYOUT_EXCEEDS_BALANCE',
      params: {
        reason: 'cod_cash_held',
        bundleAmount: '90.00',
        availableBalance: '-60.00',
        codOutstanding: '150.00',
      },
    });
    expect(created).toHaveLength(0);
  });

  it('refuses a second request with nothing left to bundle', async () => {
    const { service } = harness({
      balance: balanceRow({
        earnings_unpaid: '90.00',
        bundle_amount: '0.00',
        open_payout_amount: '90.00',
      }),
    });
    await expect(service.requestPayout(RIDER, BODY)).rejects.toMatchObject({
      code: 'PAYOUT_EXCEEDS_BALANCE',
      params: { reason: 'nothing_to_pay_out' },
    });
  });

  it('replays the same key and payload without bundling or auditing again', async () => {
    const { service, created, auditEvents } = harness({ existing: payoutRow() });
    const result = await service.requestPayout(RIDER, BODY);
    expect(result.created).toBe(false);
    expect(result.payout.id).toBe(PAYOUT_ID);
    expect(created).toHaveLength(0);
    expect(auditEvents).toHaveLength(0);
  });

  it('conflicts when the key is reused with a different payload', async () => {
    const { service } = harness({ existing: payoutRow() });
    await expect(
      service.requestPayout(RIDER, { ...BODY, accountRef: '9800000000' }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(
      service.requestPayout(RIDER, { method: 'cash', idempotencyKey: BODY.idempotencyKey }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('cash requests carry no account reference', async () => {
    const { service, created } = harness();
    await service.requestPayout(RIDER, { method: 'cash', idempotencyKey: 'key-cash-123' });
    expect(created[0]?.accountRefCipher).toBeNull();
  });
});

describe('MoneyService reads', () => {
  it('another rider’s payout is the missing-payout 404', async () => {
    const { service } = harness({ ownPayout: null });
    await expect(service.getPayout(RIDER, PAYOUT_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.getPayout(RIDER, 'not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('an undecryptable account reference answers masked null, not a 500', async () => {
    const { service } = harness({
      ownPayout: payoutRow({ account_ref: 'legacy-plaintext' }),
    });
    const detail = await service.getPayout(RIDER, PAYOUT_ID);
    expect(detail.accountRefMasked).toBeNull();
    expect(JSON.stringify(detail)).not.toContain('legacy-plaintext');
  });
});
