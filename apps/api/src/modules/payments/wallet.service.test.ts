import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { encodeCursor } from '../../common/pagination/pagination.js';
import type { DbService } from '../../db/db.service.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import type { PaymentRow, PaymentsRepository } from './payments.repository.js';
import type { WalletLedgerRow, WalletRepository } from './wallet.repository.js';
import { WalletService } from './wallet.service.js';

/**
 * Wallet decisions against fakes (T5.04): the empty-wallet
 * read, ledger paging, top-up bounds, pending creation +
 * audit, replay (pending re-answers the bound redirect, decided
 * does not), the conflict matrix, two-phase provider failure,
 * and the disabled provider's 501 writing nothing. The e2e
 * suite proves the same against real PostgreSQL, including the
 * callback crediting once.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const PAYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEY = 'topup-key-0001';
const REDIRECT = { url: 'https://provider.example.invalid/pay', fields: null };

function topupRow(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: PAYMENT_ID,
    order_id: null,
    purpose: 'wallet_topup',
    method: 'esewa',
    status: 'pending',
    amount: '500.00',
    provider: 'esewa',
    provider_ref: null,
    provider_payload: null,
    created_at: '2026-12-14T00:00:00.000Z',
    paid_at: null,
    ...overrides,
  };
}

function ledgerRow(overrides: Partial<WalletLedgerRow> = {}): WalletLedgerRow {
  return {
    balance: '250.00',
    id: '42',
    reason: 'order_payment',
    amount: '-250.00',
    balance_after: '250.00',
    order_id: '99999999-9999-4999-8999-999999999999',
    payment_id: null,
    created_at: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function harness() {
  const repo = {
    balanceAndLedger: vi.fn(async (): Promise<WalletLedgerRow[]> => [
      {
        balance: '0.00',
        id: null,
        reason: null,
        amount: null,
        balance_after: null,
        order_id: null,
        payment_id: null,
        created_at: null,
      },
    ]),
    insertTopupPayment: vi.fn(async (_client: unknown, topup: { method: string; amount: string }) =>
      topupRow({ method: topup.method, provider: topup.method, amount: '500.00' }),
    ),
    creditTopup: vi.fn(async () => '43'),
  };
  const payments = {
    lockCustomer: vi.fn(async () => ({ status: 'active', deleted_at: null })),
    findByIdempotencyKey: vi.fn(async (): Promise<PaymentRow | null> => null),
    attachProviderRef: vi.fn(async () => true),
    markAttemptFailed: vi.fn(async () => true),
  };
  const audit = { record: vi.fn(async () => true) };
  const provider: PaymentProviderPort = {
    isEnabled: vi.fn(() => true),
    initiate: vi.fn(async (input) => ({
      redirect: REDIRECT,
      providerRef: `ref-${input.paymentId}`,
    })),
    verifyCallback: vi.fn(async () => {
      throw new AppError('NOT_IMPLEMENTED');
    }),
    refund: vi.fn(async () => {
      throw new AppError('NOT_IMPLEMENTED');
    }),
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: object) => Promise<unknown>) => fn({})),
  };
  const service = new WalletService(
    db as unknown as DbService,
    repo as unknown as WalletRepository,
    payments as unknown as PaymentsRepository,
    audit as unknown as AuditService,
    provider,
  );
  return { service, repo, payments, audit, provider };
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

describe('WalletService.get', () => {
  it('reads a never-transacted wallet as 0.00 with an empty ledger', async () => {
    const { service, repo } = harness();
    const wallet = await service.get(CUSTOMER, {});
    expect(wallet).toEqual({
      balance: '0.00',
      currency: 'NPR',
      ledger: { items: [], nextCursor: null },
    });
    expect(repo.balanceAndLedger).toHaveBeenCalledWith(CUSTOMER.id, null, 21);
  });

  it('pages newest first and mints the cursor from the last returned entry', async () => {
    const { service, repo } = harness();
    repo.balanceAndLedger.mockResolvedValue([
      ledgerRow(),
      ledgerRow({
        id: '41',
        reason: 'topup',
        amount: '500.00',
        balance_after: '500.00',
        order_id: null,
        payment_id: PAYMENT_ID,
      }),
      ledgerRow({ id: '40', reason: 'adjustment', amount: '1.00', balance_after: '1.00' }),
    ]);
    const wallet = await service.get(CUSTOMER, { limit: 2 });
    expect(wallet.balance).toBe('250.00');
    expect(wallet.ledger.items.map((item) => item.id)).toEqual(['42', '41']);
    expect(wallet.ledger.items[0]).toMatchObject({ amount: '-250.00', balanceAfter: '250.00' });
    expect(wallet.ledger.nextCursor).toBe(encodeCursor({ id: '41' }));

    await service.get(CUSTOMER, { cursor: wallet.ledger.nextCursor!, limit: 2 });
    expect(repo.balanceAndLedger).toHaveBeenLastCalledWith(CUSTOMER.id, '41', 3);
  });

  it('refuses a forged cursor and a non-customer', async () => {
    const { service } = harness();
    expect(await codeOf(service.get(CUSTOMER, { cursor: encodeCursor({ id: 'x' }) }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await codeOf(service.get(CUSTOMER, { cursor: 'not-a-cursor!!' }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await codeOf(service.get({ ...CUSTOMER, role: 'rider' }, {}))).toBe('FORBIDDEN');
  });
});

describe('WalletService.topup', () => {
  it('creates a pending top-up, asks the provider and audits without the key', async () => {
    const { service, repo, audit, provider } = harness();
    const result = await service.topup(CUSTOMER, { amount: '500', method: 'esewa' }, KEY);
    expect(result.created).toBe(true);
    expect(result.topup).toMatchObject({
      id: PAYMENT_ID,
      purpose: 'wallet_topup',
      method: 'esewa',
      status: 'pending',
      amount: '500.00',
      provider: 'esewa',
      redirect: REDIRECT,
      paidAt: null,
    });
    expect(repo.insertTopupPayment).toHaveBeenCalledWith(expect.anything(), {
      userId: CUSTOMER.id,
      method: 'esewa',
      amount: '500',
      idempotencyKey: KEY,
    });
    expect(provider.initiate).toHaveBeenCalledWith({
      paymentId: PAYMENT_ID,
      orderId: null,
      userId: CUSTOMER.id,
      purpose: 'wallet_topup',
      method: 'esewa',
      amount: '500.00',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: CUSTOMER.id,
        action: 'wallet.topup_initiate',
        entityType: 'payment',
        entityId: PAYMENT_ID,
        data: { method: 'esewa', amount: '500.00', status: 'pending' },
      }),
    );
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(KEY);
  });

  it('refuses amounts outside NPR 10–100,000 with the bound named, before any write', async () => {
    const { service, repo, payments } = harness();
    for (const [amount, rule] of [
      ['9.99', 'topup_amount_below_min'],
      ['0.00', 'topup_amount_below_min'],
      ['100000.01', 'topup_amount_above_max'],
    ] as const) {
      const error = await service
        .topup(CUSTOMER, { amount, method: 'esewa' }, KEY)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('VALIDATION_ERROR');
      expect((error as AppError).params).toEqual({ fields: [{ field: 'amount', rule }] });
    }
    expect(payments.lockCustomer).not.toHaveBeenCalled();
    expect(repo.insertTopupPayment).not.toHaveBeenCalled();
  });

  it('replays a pending top-up with a re-issued redirect; a paid one as-is', async () => {
    const pending = harness();
    pending.payments.findByIdempotencyKey.mockResolvedValue(topupRow());
    const replay = await pending.service.topup(
      CUSTOMER,
      { amount: '500.00', method: 'esewa' },
      KEY,
    );
    expect(replay.created).toBe(false);
    expect(replay.topup.redirect).toEqual(REDIRECT);
    expect(pending.repo.insertTopupPayment).not.toHaveBeenCalled();
    expect(pending.audit.record).not.toHaveBeenCalled();

    const paid = harness();
    paid.payments.findByIdempotencyKey.mockResolvedValue(
      topupRow({ status: 'paid', paid_at: '2026-12-14T00:01:00.000Z' }),
    );
    const decided = await paid.service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, KEY);
    expect(decided.created).toBe(false);
    expect(decided.topup).toMatchObject({ status: 'paid', redirect: null });
    expect(paid.provider.initiate).not.toHaveBeenCalled();
  });

  it('conflicts when the key names a different amount, method or purpose', async () => {
    for (const existing of [
      topupRow({ amount: '600.00' }),
      topupRow({ method: 'khalti', provider: 'khalti' }),
      topupRow({ purpose: 'order', order_id: '99999999-9999-4999-8999-999999999999' }),
    ]) {
      const { service, payments, repo } = harness();
      payments.findByIdempotencyKey.mockResolvedValue(existing);
      expect(
        await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, KEY)),
      ).toBe('IDEMPOTENCY_CONFLICT');
      expect(repo.insertTopupPayment).not.toHaveBeenCalled();
    }
  });

  it('a throwing provider port fails the attempt and propagates (two-phase)', async () => {
    const { service, provider, payments, audit } = harness();
    vi.mocked(provider.initiate).mockRejectedValue(new AppError('PAYMENT_PROVIDER_UNAVAILABLE'));
    expect(await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'khalti' }, KEY))).toBe(
      'PAYMENT_PROVIDER_UNAVAILABLE',
    );
    expect(payments.markAttemptFailed).toHaveBeenCalledWith(expect.anything(), PAYMENT_ID);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: expect.objectContaining({ outcome: 'provider_failed' }),
      }),
    );
  });

  it('a disabled provider refuses 501 before writing anything', async () => {
    const { service, provider, repo, audit } = harness();
    vi.mocked(provider.isEnabled).mockReturnValue(false);
    expect(await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, KEY))).toBe(
      'NOT_IMPLEMENTED',
    );
    expect(repo.insertTopupPayment).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(provider.initiate).not.toHaveBeenCalled();
  });

  it('judges role, key shape and account state before replay', async () => {
    const { service, payments } = harness();
    expect(
      await codeOf(
        service.topup({ ...CUSTOMER, role: 'admin' }, { amount: '500.00', method: 'esewa' }, KEY),
      ),
    ).toBe('FORBIDDEN');
    expect(
      await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, undefined)),
    ).toBe('VALIDATION_ERROR');
    expect(
      await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, 'short')),
    ).toBe('VALIDATION_ERROR');

    payments.lockCustomer.mockResolvedValue({ status: 'suspended', deleted_at: null });
    payments.findByIdempotencyKey.mockResolvedValue(topupRow());
    expect(await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, KEY))).toBe(
      'ACCOUNT_UNAVAILABLE',
    );
    payments.lockCustomer.mockResolvedValue(null);
    expect(await codeOf(service.topup(CUSTOMER, { amount: '500.00', method: 'esewa' }, KEY))).toBe(
      'UNAUTHORIZED',
    );
  });
});
