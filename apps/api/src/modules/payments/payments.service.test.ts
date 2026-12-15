import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService } from '../../db/db.service.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import type {
  LockedPayableOrderRow,
  PaymentRow,
  PaymentsRepository,
} from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

/**
 * Initiation decisions against fakes (T5.02): replay/conflict,
 * reuse vs supersede, the payable refusals, wallet debit and
 * insufficient rollback shape, the method switch and the audit
 * row. The e2e suite proves the same against real PostgreSQL,
 * including the weighed total and the ledger.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const OTHER_ORDER_ID = '99999999-9999-4999-8999-999999999998';
const PAYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEY = 'payment-key-0001';

function orderRow(overrides: Partial<LockedPayableOrderRow> = {}): LockedPayableOrderRow {
  return {
    id: ORDER_ID,
    order_number: '100001',
    store_id: '44444444-4444-4444-8444-444444444444',
    status: 'pending',
    payment_method: 'cod',
    payment_status: 'pending',
    total: '290.00',
    ...overrides,
  };
}

function paymentRow(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: PAYMENT_ID,
    order_id: ORDER_ID,
    purpose: 'order',
    method: 'esewa',
    status: 'pending',
    amount: '290.00',
    provider: 'esewa',
    provider_ref: null,
    provider_payload: null,
    created_at: '2026-12-14T00:00:00.000Z',
    paid_at: null,
    ...overrides,
  };
}

function harness() {
  const repo = {
    lockCustomer: vi.fn(async () => ({ status: 'active', deleted_at: null })),
    findByIdempotencyKey: vi.fn(async (): Promise<PaymentRow | null> => null),
    lockOwnedOrder: vi.fn(async (): Promise<LockedPayableOrderRow | null> => orderRow()),
    paidTotal: vi.fn(async () => '0.00'),
    pendingPayments: vi.fn(async (): Promise<PaymentRow[]> => []),
    supersedePending: vi.fn(async (): Promise<string[]> => []),
    walletBalance: vi.fn(async () => '1000.00'),
    debitWallet: vi.fn(async () => undefined),
    insertPayment: vi.fn(
      async (client: unknown, payment: { method: string; status: string; amount: string }) =>
        paymentRow({
          method: payment.method,
          status: payment.status,
          amount: payment.amount,
          provider: payment.method === 'wallet' ? null : payment.method,
          paid_at: payment.status === 'paid' ? '2026-12-14T00:00:01.000Z' : null,
        }),
    ),
    setOrderPaymentMethod: vi.fn(async () => undefined),
    attachProviderRef: vi.fn(async () => true),
    markAttemptFailed: vi.fn(async () => true),
    revertCodOrderAfterFailedAttempt: vi.fn(async () => true),
    ownsOrder: vi.fn(async () => true),
    listPayments: vi.fn(async (): Promise<PaymentRow[]> => [paymentRow()]),
  };
  const audit = { record: vi.fn(async () => true) };
  const provider: PaymentProviderPort = {
    isEnabled: vi.fn(() => true),
    initiate: vi.fn(async (input) => ({
      redirect: { url: 'https://provider.example.invalid/pay', fields: null },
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
  const service = new PaymentsService(
    db as unknown as DbService,
    repo as unknown as PaymentsRepository,
    audit as unknown as AuditService,
    provider,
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

describe('PaymentsService.initiate', () => {
  it('creates a pending provider payment for the order total and switches the method', async () => {
    const { service, repo, audit, provider } = harness();
    const result = await service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY);
    expect(result.created).toBe(true);
    expect(result.payment).toMatchObject({
      method: 'esewa',
      status: 'pending',
      amount: '290.00',
      provider: 'esewa',
      redirect: { url: 'https://provider.example.invalid/pay', fields: null },
      paidAt: null,
    });
    expect(repo.insertPayment).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: ORDER_ID,
        userId: CUSTOMER.id,
        method: 'esewa',
        amount: '290.00',
        status: 'pending',
        provider: 'esewa',
        idempotencyKey: KEY,
      }),
    );
    expect(provider.initiate).toHaveBeenCalledWith({
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      userId: CUSTOMER.id,
      purpose: 'order',
      method: 'esewa',
      amount: '290.00',
    });
    expect(repo.attachProviderRef).toHaveBeenCalledWith(
      expect.anything(),
      PAYMENT_ID,
      `ref-${PAYMENT_ID}`,
      expect.stringContaining('https://provider.example.invalid/pay'),
    );
    expect(repo.setOrderPaymentMethod).toHaveBeenCalledWith(expect.anything(), ORDER_ID, 'esewa');
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'payment.initiate',
        entityType: 'payment',
        entityId: PAYMENT_ID,
        data: expect.objectContaining({
          orderId: ORDER_ID,
          method: 'esewa',
          amount: '290.00',
          previousPaymentMethod: 'cod',
        }),
      }),
    );
    // The key never rides the audit row.
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(KEY);
  });

  it('replays the same payment for the same key, order and method', async () => {
    const { service, repo, audit } = harness();
    repo.findByIdempotencyKey.mockResolvedValue(paymentRow({ status: 'paid' }));
    // Even though the order has since been paid: replay is judged first.
    repo.lockOwnedOrder.mockResolvedValue(orderRow({ payment_status: 'paid' }));
    const result = await service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY);
    expect(result.created).toBe(false);
    expect(result.payment.id).toBe(PAYMENT_ID);
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('conflicts when the key names a different order, method or purpose', async () => {
    for (const existing of [
      paymentRow({ order_id: OTHER_ORDER_ID }),
      paymentRow({ method: 'khalti', provider: 'khalti' }),
      paymentRow({ purpose: 'wallet_topup', order_id: null }),
    ]) {
      const { service, repo } = harness();
      repo.findByIdempotencyKey.mockResolvedValue(existing);
      await expect(
        codeOf(service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY)),
      ).resolves.toBe('IDEMPOTENCY_CONFLICT');
      expect(repo.insertPayment).not.toHaveBeenCalled();
    }
  });

  it('reuses a live pending attempt for the same method at the current total', async () => {
    const { service, repo, audit } = harness();
    repo.pendingPayments.mockResolvedValue([paymentRow()]);
    const result = await service.initiate(
      CUSTOMER,
      ORDER_ID,
      { method: 'esewa' },
      'other-key-0002',
    );
    expect(result.created).toBe(false);
    expect(result.payment.id).toBe(PAYMENT_ID);
    expect(repo.supersedePending).not.toHaveBeenCalled();
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('reuse of an unbound attempt runs phase 2; provider failure fails the attempt', async () => {
    const { service, repo, provider } = harness();
    repo.pendingPayments.mockResolvedValue([paymentRow()]);
    vi.mocked(provider.initiate).mockRejectedValue(new AppError('PAYMENT_PROVIDER_UNAVAILABLE'));
    await expect(
      service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, 'other-key-0002'),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
    // The pending attempt was not superseded; it is marked failed
    // so a fresh initiation is the retry (two-phase, T11.05).
    expect(repo.supersedePending).not.toHaveBeenCalled();
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(repo.markAttemptFailed).toHaveBeenCalledWith(expect.anything(), PAYMENT_ID);
  });

  it('reuse of a bound Khalti attempt re-answers the stored payment URL', async () => {
    const { service, repo, provider } = harness();
    repo.pendingPayments.mockResolvedValue([
      paymentRow({
        method: 'khalti',
        provider: 'khalti',
        provider_ref: 'pidx-123',
        provider_payload: {
          initiation: {
            provider_ref: 'pidx-123',
            redirect_url: 'https://pay.khalti.example.invalid/?pidx=pidx-123',
          },
        },
      }),
    ]);
    const result = await service.initiate(
      CUSTOMER,
      ORDER_ID,
      { method: 'khalti' },
      'other-key-0003',
    );
    expect(result.created).toBe(false);
    expect(result.payment.redirect).toEqual({
      url: 'https://pay.khalti.example.invalid/?pidx=pidx-123',
      fields: null,
    });
    // No second live link is minted for one obligation.
    expect(provider.initiate).not.toHaveBeenCalled();
  });

  it('a disabled provider refuses 501 before writing anything', async () => {
    const { service, repo, audit, provider } = harness();
    vi.mocked(provider.isEnabled).mockReturnValue(false);
    await expect(
      codeOf(service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY)),
    ).resolves.toBe('NOT_IMPLEMENTED');
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(repo.supersedePending).not.toHaveBeenCalled();
    expect(repo.setOrderPaymentMethod).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(provider.initiate).not.toHaveBeenCalled();
  });

  it('supersedes a stale pending attempt when the total moved or the method changed', async () => {
    const { service, repo } = harness();
    repo.lockOwnedOrder.mockResolvedValue(orderRow({ total: '270.00' }));
    repo.pendingPayments.mockResolvedValue([paymentRow({ amount: '290.00' })]);
    repo.supersedePending.mockResolvedValue([PAYMENT_ID]);
    const result = await service.initiate(CUSTOMER, ORDER_ID, { method: 'khalti' }, KEY);
    expect(result.created).toBe(true);
    expect(result.payment.amount).toBe('270.00');
    expect(repo.supersedePending).toHaveBeenCalledWith(expect.anything(), ORDER_ID);
  });

  it('refuses cod with guidance and writes nothing', async () => {
    const { service, repo } = harness();
    const error = await service
      .initiate(CUSTOMER, ORDER_ID, { method: 'cod' }, KEY)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('ORDER_NOT_PAYABLE');
    expect((error as AppError).params).toMatchObject({
      reason: 'cod_needs_no_initiation',
      paymentMethod: 'cod',
    });
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(repo.setOrderPaymentMethod).not.toHaveBeenCalled();
  });

  it('refuses paid, terminal and foreign orders', async () => {
    const paid = harness();
    paid.repo.lockOwnedOrder.mockResolvedValue(orderRow({ payment_status: 'paid' }));
    await expect(
      codeOf(paid.service.initiate(CUSTOMER, ORDER_ID, { method: 'wallet' }, KEY)),
    ).resolves.toBe('ORDER_NOT_PAYABLE');

    const delivered = harness();
    delivered.repo.lockOwnedOrder.mockResolvedValue(
      orderRow({ status: 'delivered', payment_status: 'pending' }),
    );
    await expect(
      codeOf(delivered.service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY)),
    ).resolves.toBe('ORDER_NOT_PAYABLE');

    const foreign = harness();
    foreign.repo.lockOwnedOrder.mockResolvedValue(null);
    await expect(
      codeOf(foreign.service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY)),
    ).resolves.toBe('NOT_FOUND');
  });

  it('pays a pending COD order by wallet: debit, paid payment, method switch', async () => {
    const { service, repo } = harness();
    const result = await service.initiate(CUSTOMER, ORDER_ID, { method: 'wallet' }, KEY);
    expect(result.created).toBe(true);
    expect(result.payment).toMatchObject({ method: 'wallet', status: 'paid', provider: null });
    expect(result.payment.paidAt).not.toBeNull();
    expect(repo.debitWallet).toHaveBeenCalledWith(expect.anything(), {
      customerId: CUSTOMER.id,
      orderId: ORDER_ID,
      amount: '290.00',
    });
    expect(repo.setOrderPaymentMethod).toHaveBeenCalledWith(expect.anything(), ORDER_ID, 'wallet');
  });

  it('insufficient wallet refuses before any write, supersede included', async () => {
    const { service, repo } = harness();
    repo.walletBalance.mockResolvedValue('100.00');
    const error = await service
      .initiate(CUSTOMER, ORDER_ID, { method: 'wallet' }, KEY)
      .catch((caught: unknown) => caught);
    expect((error as AppError).code).toBe('INSUFFICIENT_WALLET_BALANCE');
    expect((error as AppError).params).toMatchObject({ total: '290.00', balance: '100.00' });
    expect(repo.supersedePending).not.toHaveBeenCalled();
    expect(repo.debitWallet).not.toHaveBeenCalled();
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(repo.setOrderPaymentMethod).not.toHaveBeenCalled();
  });

  it('a throwing provider port fails the attempt and propagates (two-phase)', async () => {
    const { service, repo, audit, provider } = harness();
    vi.mocked(provider.initiate).mockRejectedValue(new AppError('PAYMENT_PROVIDER_UNAVAILABLE'));
    await expect(
      codeOf(service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, KEY)),
    ).resolves.toBe('PAYMENT_PROVIDER_UNAVAILABLE');
    // Phase A committed (pending row + method switch); phase B
    // marks the attempt failed and audits the outcome.
    expect(repo.insertPayment).toHaveBeenCalled();
    expect(repo.markAttemptFailed).toHaveBeenCalledWith(expect.anything(), PAYMENT_ID);
    // The COD-origin order returns to cash-on-delivery instead of
    // stranding as unpaid non-COD with no cash path at the door.
    expect(repo.revertCodOrderAfterFailedAttempt).toHaveBeenCalledWith(
      expect.anything(),
      PAYMENT_ID,
      ORDER_ID,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'payment.initiate',
        data: expect.objectContaining({ outcome: 'provider_failed', revertedToCod: true }),
      }),
    );
  });

  it('requires the key and a customer caller', async () => {
    const { service } = harness();
    await expect(
      codeOf(service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, undefined)),
    ).resolves.toBe('VALIDATION_ERROR');
    await expect(
      codeOf(service.initiate(CUSTOMER, ORDER_ID, { method: 'esewa' }, 'short')),
    ).resolves.toBe('VALIDATION_ERROR');
    await expect(
      codeOf(service.initiate({ ...CUSTOMER, role: 'rider' }, ORDER_ID, { method: 'esewa' }, KEY)),
    ).resolves.toBe('FORBIDDEN');
    await expect(
      codeOf(service.initiate(CUSTOMER, 'not-a-uuid', { method: 'esewa' }, KEY)),
    ).resolves.toBe('NOT_FOUND');
  });
});

describe('PaymentsService.list', () => {
  it('lists the caller’s attempts and 404s a foreign order', async () => {
    const { service, repo } = harness();
    const result = await service.list(CUSTOMER, ORDER_ID);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ id: PAYMENT_ID, redirect: null });

    repo.ownsOrder.mockResolvedValue(false);
    await expect(codeOf(service.list(CUSTOMER, ORDER_ID))).resolves.toBe('NOT_FOUND');
  });
});
