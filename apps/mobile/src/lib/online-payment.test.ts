import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from './checkout';
import {
  PAYMENT_POLL_MAX_ATTEMPTS,
  enabledOnlineMethods,
  initiationAttemptFor,
  initiationScope,
  isOnlineMethod,
  esewaHandoffUrl,
  judgeMobileHandoff,
  judgePaymentPoll,
  onlineMethodEnabled,
  onlineMethodSelectable,
  placeEsewaCheckout,
  orderPaymentVerdict,
  parseInitiationAttempt,
  parsePendingPayment,
  parseReturnParams,
  paymentStatusVerdict,
  serializePendingPayment,
  topupCreditFound,
  type PendingOnlinePayment,
} from './online-payment';

/**
 * Online payment handoff decisions (T11.06): config flags gate the
 * methods (both off = the COD pilot, nothing offered), the
 * initiation redirect is judged as form-POST vs navigate vs
 * missing, the pending record survives the provider trip in
 * persistent-store shape, and the return landing polls for a verdict
 * instead of trusting its query parameters.
 */

const config: AppConfig = {
  codEnabled: true,
  emailVerificationEnabled: true,
  smsVerificationEnabled: false,
  whatsappVerificationEnabled: false,
  esewaEnabled: false,
  khaltiEnabled: false,
  defaultLanguage: 'en',
  maintenance: false,
  maintenanceMode: false,
  minAppVersion: { android: '1.0.0', ios: '1.0.0' },
  supportPhone: '',
};

describe('config flags', () => {
  it('offers nothing while both providers are disabled (COD pilot)', () => {
    expect(enabledOnlineMethods(config)).toEqual([]);
    expect(onlineMethodEnabled(config, 'esewa')).toBe(false);
    expect(onlineMethodEnabled(config, 'khalti')).toBe(false);
    expect(enabledOnlineMethods(null)).toEqual([]);
  });

  it('offers exactly the enabled providers', () => {
    expect(enabledOnlineMethods({ ...config, esewaEnabled: true })).toEqual(['esewa']);
    expect(enabledOnlineMethods({ ...config, khaltiEnabled: true })).toEqual(['khalti']);
    expect(enabledOnlineMethods({ ...config, esewaEnabled: true, khaltiEnabled: true })).toEqual([
      'esewa',
      'khalti',
    ]);
  });

  it('names the online methods', () => {
    expect(isOnlineMethod('esewa')).toBe(true);
    expect(isOnlineMethod('khalti')).toBe(true);
    expect(isOnlineMethod('cod')).toBe(false);
    expect(isOnlineMethod('wallet')).toBe(false);
  });
});

describe('eSewa selectable checkout', () => {
  it('eSewa is selectable like COD even when not configured; Khalti is not', () => {
    expect(onlineMethodSelectable(config, 'esewa')).toBe(true);
    expect(onlineMethodSelectable(null, 'esewa')).toBe(true);
    expect(onlineMethodSelectable({ ...config, esewaEnabled: true }, 'esewa')).toBe(true);
    expect(onlineMethodSelectable(config, 'khalti')).toBe(false);
    expect(onlineMethodSelectable({ ...config, khaltiEnabled: true }, 'khalti')).toBe(true);
  });

  it('not configured: places nothing and initiates nothing (cart kept)', async () => {
    const placeOrder = vi.fn(async () => ({ id: 'order-1' }));
    const initiatePayment = vi.fn(async () => ({ status: 'pending' }));
    const result = await placeEsewaCheckout({ config, placeOrder, initiatePayment });
    expect(result).toEqual({ kind: 'not-configured' });
    expect(placeOrder).not.toHaveBeenCalled();
    expect(initiatePayment).not.toHaveBeenCalled();
  });

  it('configured: places the eSewa order, then initiates, staying pending', async () => {
    const order = { id: 'order-1', paymentMethod: 'esewa', paymentStatus: 'pending' };
    const placeOrder = vi.fn(async () => order);
    const initiatePayment = vi.fn(async () => ({ status: 'pending' }));
    const result = await placeEsewaCheckout({
      config: { ...config, esewaEnabled: true },
      placeOrder,
      initiatePayment,
    });
    expect(placeOrder).toHaveBeenCalledTimes(1);
    expect(initiatePayment).toHaveBeenCalledTimes(1);
    expect(initiatePayment).toHaveBeenCalledWith(order);
    expect(placeOrder.mock.invocationCallOrder[0]).toBeLessThan(
      initiatePayment.mock.invocationCallOrder[0]!,
    );
    // Pending, never fake-paid: only provider verification decides.
    expect(result).toEqual({ kind: 'pending', order, paymentStatus: 'pending' });
  });

  it('initiation failure keeps the placed order unpaid for retry', async () => {
    const order = { id: 'order-1', paymentMethod: 'esewa', paymentStatus: 'pending' };
    const failure = new Error('handoff-missing');
    const result = await placeEsewaCheckout({
      config: { ...config, esewaEnabled: true },
      placeOrder: vi.fn(async () => order),
      initiatePayment: vi.fn(async () => {
        throw failure;
      }),
    });
    expect(result).toEqual({ kind: 'initiation-failed', order, error: failure });
  });

  it('placement failure propagates and never initiates', async () => {
    const initiatePayment = vi.fn(async () => ({ status: 'pending' }));
    await expect(
      placeEsewaCheckout({
        config: { ...config, esewaEnabled: true },
        placeOrder: vi.fn(async () => {
          throw new Error('OUT_OF_STOCK');
        }),
        initiatePayment,
      }),
    ).rejects.toThrow('OUT_OF_STOCK');
    expect(initiatePayment).not.toHaveBeenCalled();
  });
});

describe('judgeMobileHandoff', () => {
  const api = 'https://api.example.invalid';

  it("opens Khalti's fieldless payment URL as-is", () => {
    expect(
      judgeMobileHandoff({ url: 'https://pay.khalti.com/?pidx=abc', fields: null }, 'pay-1', api),
    ).toEqual({ kind: 'open', url: 'https://pay.khalti.com/?pidx=abc' });
    expect(
      judgeMobileHandoff({ url: 'https://pay.khalti.com/?pidx=abc', fields: {} }, 'pay-1', api),
    ).toEqual({ kind: 'open', url: 'https://pay.khalti.com/?pidx=abc' });
  });

  it("routes eSewa's signed form through the API handoff page", () => {
    const decision = judgeMobileHandoff(
      {
        url: 'https://epay.esewa.com.np/api/epay/main/v2/form',
        fields: { total_amount: '230.00', transaction_uuid: 'pay-1', signature: 'sig+/?==' },
      },
      'pay-1',
      api,
    );
    expect(decision.kind).toBe('open');
    if (decision.kind !== 'open') throw new Error('expected open');
    const url = new URL(decision.url);
    expect(url.origin).toBe(api);
    expect(url.pathname).toBe('/api/v1/webhooks/payments/esewa/handoff');
    expect(url.searchParams.get('paymentId')).toBe('pay-1');
    expect(url.searchParams.get('signature')).toBe('sig+/?==');
  });

  it('refuses a form whose signature belongs to another payment', () => {
    expect(
      esewaHandoffUrl(api, 'pay-1', { transaction_uuid: 'pay-2', signature: 'sig==' }),
    ).toBeNull();
    expect(esewaHandoffUrl(api, 'pay-1', { transaction_uuid: 'pay-1' })).toBeNull();
    expect(
      judgeMobileHandoff(
        { url: 'https://epay.esewa.com.np/form', fields: { transaction_uuid: 'pay-2' } },
        'pay-1',
        api,
      ),
    ).toEqual({ kind: 'missing' });
  });

  it('refuses a missing or unusable handoff instead of guessing', () => {
    expect(judgeMobileHandoff(null, 'pay-1', api)).toEqual({ kind: 'missing' });
    expect(judgeMobileHandoff(undefined, 'pay-1', api)).toEqual({ kind: 'missing' });
    expect(judgeMobileHandoff({ url: '', fields: null }, 'pay-1', api)).toEqual({
      kind: 'missing',
    });
    expect(judgeMobileHandoff({ url: 'javascript:alert(1)', fields: null }, 'pay-1', api)).toEqual({
      kind: 'missing',
    });
  });
});

describe('pending payment record', () => {
  const pending: PendingOnlinePayment = {
    kind: 'order',
    paymentId: 'pay-1',
    orderId: 'order-1',
    method: 'esewa',
    amount: '230.00',
    createdAtMs: 1_000_000,
  };

  it('round-trips through storage shape', () => {
    expect(parsePendingPayment(serializePendingPayment(pending), 1_060_000)).toEqual(pending);
    const topup = { ...pending, kind: 'topup' as const, orderId: null };
    expect(parsePendingPayment(serializePendingPayment(topup), 1_060_000)).toEqual(topup);
  });

  it('rejects malformed, stale and future records', () => {
    expect(parsePendingPayment(null, 0)).toBeNull();
    expect(parsePendingPayment('nope', 0)).toBeNull();
    expect(parsePendingPayment('{"kind":"order"}', 0)).toBeNull();
    expect(
      parsePendingPayment(serializePendingPayment(pending), 1_000_000 + 2 * 60 * 60_000 + 1),
    ).toBeNull();
    expect(parsePendingPayment(serializePendingPayment(pending), 999_999)).toBeNull();
    expect(
      parsePendingPayment(
        serializePendingPayment({ ...pending, method: 'cod' as never }),
        1_060_000,
      ),
    ).toBeNull();
  });
});

describe('initiation idempotency', () => {
  it('reuses the stored key for the same scope, mints for a new one', () => {
    const scope = initiationScope({
      kind: 'order',
      orderId: 'order-1',
      method: 'khalti',
      amount: '230.00',
    });
    expect(scope).toBe('order:order-1:khalti');
    expect(
      initiationScope({ kind: 'topup', orderId: null, method: 'esewa', amount: '500.00' }),
    ).toBe('topup:esewa:500.00');

    const stored = { scope, key: 'web-key-1' };
    expect(initiationAttemptFor(stored, scope, () => 'web-key-2')).toEqual(stored);
    expect(initiationAttemptFor(stored, 'order:order-2:khalti', () => 'web-key-2')).toEqual({
      scope: 'order:order-2:khalti',
      key: 'web-key-2',
    });
    expect(initiationAttemptFor(null, scope, () => 'web-key-3')).toEqual({
      scope,
      key: 'web-key-3',
    });
  });

  it('parses only well-formed stored attempts', () => {
    expect(parseInitiationAttempt('{"scope":"topup:esewa:500.00","key":"k"}')).toEqual({
      scope: 'topup:esewa:500.00',
      key: 'k',
    });
    expect(parseInitiationAttempt(null)).toBeNull();
    expect(parseInitiationAttempt('{}')).toBeNull();
    expect(parseInitiationAttempt('nope')).toBeNull();
  });
});

describe('return landing + polling', () => {
  it('parses the landing hint without trusting unknown values', () => {
    expect(parseReturnParams({ outcome: 'paid', paymentId: 'pay-1' })).toEqual({
      outcome: 'paid',
      paymentId: 'pay-1',
    });
    expect(parseReturnParams({ outcome: 'failed' })).toEqual({
      outcome: 'failed',
      paymentId: null,
    });
    expect(parseReturnParams({ outcome: 'duplicate', paymentId: '' })).toEqual({
      outcome: 'duplicate',
      paymentId: null,
    });
    expect(parseReturnParams({ outcome: 'yes-please', paymentId: 'pay-1' })).toEqual({
      outcome: null,
      paymentId: 'pay-1',
    });
    expect(parseReturnParams({})).toEqual({ outcome: null, paymentId: null });
  });

  it('maps payment statuses to verdicts', () => {
    expect(paymentStatusVerdict('paid')).toBe('paid');
    expect(paymentStatusVerdict('refunded')).toBe('paid');
    expect(paymentStatusVerdict('partially_refunded')).toBe('paid');
    expect(paymentStatusVerdict('failed')).toBe('failed');
    expect(paymentStatusVerdict('pending')).toBe('pending');
  });

  it('finds the attempt verdict in an order payments list', () => {
    const payments = [
      { id: 'pay-0', status: 'failed' },
      { id: 'pay-1', status: 'paid' },
    ];
    expect(orderPaymentVerdict(payments, 'pay-1')).toBe('paid');
    expect(orderPaymentVerdict(payments, 'pay-0')).toBe('failed');
    expect(orderPaymentVerdict(payments, 'pay-x')).toBeNull();
  });

  it('recognises the top-up credit in the wallet ledger', () => {
    const entries = [
      { reason: 'order_payment', paymentId: 'pay-1' },
      { reason: 'topup', paymentId: 'pay-2' },
      { reason: 'topup', paymentId: null },
    ];
    expect(topupCreditFound(entries, 'pay-2')).toBe(true);
    expect(topupCreditFound(entries, 'pay-1')).toBe(false);
    expect(topupCreditFound(entries, 'pay-x')).toBe(false);
  });

  it('polls until decided or the budget runs out', () => {
    expect(judgePaymentPoll({ verdict: 'paid', attempts: 1 })).toBe('paid');
    expect(judgePaymentPoll({ verdict: 'failed', attempts: 3 })).toBe('failed');
    expect(judgePaymentPoll({ verdict: 'pending', attempts: 1 })).toBe('pending');
    expect(judgePaymentPoll({ verdict: null, attempts: 1 })).toBe('pending');
    expect(judgePaymentPoll({ verdict: 'pending', attempts: PAYMENT_POLL_MAX_ATTEMPTS })).toBe(
      'timeout',
    );
    expect(judgePaymentPoll({ verdict: null, attempts: PAYMENT_POLL_MAX_ATTEMPTS + 5 })).toBe(
      'timeout',
    );
    // A decided verdict on the last attempt still wins over timeout.
    expect(judgePaymentPoll({ verdict: 'paid', attempts: PAYMENT_POLL_MAX_ATTEMPTS })).toBe('paid');
  });
});
