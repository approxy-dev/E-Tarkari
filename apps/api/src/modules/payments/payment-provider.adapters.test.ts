import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../config/config.module.js';
import { AppError } from '../../common/errors/app-error.js';
import {
  ESEWA_REQUIREMENTS,
  EsewaPaymentProvider,
  KHALTI_REQUIREMENTS,
  KhaltiPaymentProvider,
  PaymentProviders,
} from './payment-provider.adapters.js';
import { redactPayload } from './payment-webhook.service.js';

/**
 * The stub contract (T5.03): every operation of both adapters
 * throws `NOT_IMPLEMENTED` naming what a human must supply —
 * merchant id, secret, endpoints, signature scheme, callback
 * URLs — and invents none of it. Disabled and enabled-with-
 * credentials refuse identically in shape; only the state line
 * differs.
 */

function config(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ESEWA_ENABLED: false, KHALTI_ENABLED: false, ...overrides } as AppConfig;
}

const INITIATE = {
  paymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  orderId: '99999999-9999-4999-8999-999999999999',
  userId: '11111111-1111-4111-8111-111111111111',
  purpose: 'order' as const,
  amount: '290.00',
};

async function refusal(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to throw');
}

describe('payment provider stubs', () => {
  it.each([
    ['esewa', () => new EsewaPaymentProvider(config()), ESEWA_REQUIREMENTS],
    ['khalti', () => new KhaltiPaymentProvider(config()), KHALTI_REQUIREMENTS],
  ] as const)(
    '%s initiate/verifyCallback/refund all throw NOT_IMPLEMENTED',
    async (name, make, requirements) => {
      const adapter = make();
      const errors = await Promise.all([
        refusal(adapter.initiate({ ...INITIATE, method: name })),
        refusal(
          adapter.verifyCallback({
            provider: name,
            rawBody: Buffer.from('{}'),
            body: {},
            headers: {},
          }),
        ),
        refusal(
          adapter.refund({
            provider: name,
            refundId: 'refund-1',
            paymentId: INITIATE.paymentId,
            providerTxnId: 'txn-1',
            amount: '290.00',
          }),
        ),
      ]);
      for (const error of errors) {
        expect(error.code).toBe('NOT_IMPLEMENTED');
        expect(error.statusCode).toBe(501);
        // The requirements list rides the message, whole.
        for (const line of requirements) expect(error.message).toContain(line);
        expect(error.message).toContain('not enabled');
        // Nothing guessed: no endpoint URL is invented anywhere.
        expect(error.message).not.toMatch(/https?:\/\//);
      }
    },
  );

  it('requirements name merchant id, secret, endpoints, signature scheme, callback URLs', () => {
    for (const requirements of [ESEWA_REQUIREMENTS, KHALTI_REQUIREMENTS]) {
      const text = requirements.join('\n').toLowerCase();
      expect(text).toContain('merchant');
      expect(text).toContain('secret');
      expect(text).toContain('endpoint');
      expect(text).toContain('signature scheme');
      expect(text).toContain('callback');
    }
  });

  it('enabled with credentials still refuses, saying so', async () => {
    const adapter = new EsewaPaymentProvider(config({ ESEWA_ENABLED: true }));
    const error = await refusal(adapter.initiate({ ...INITIATE, method: 'esewa' }));
    expect(error.code).toBe('NOT_IMPLEMENTED');
    expect(error.message).toContain('enabled and configured, but the adapter is not implemented');
  });

  it('the registry dispatches by provider name', async () => {
    const registry = new PaymentProviders(
      new EsewaPaymentProvider(config()),
      new KhaltiPaymentProvider(config({ KHALTI_ENABLED: true })),
    );
    const esewa = await refusal(registry.initiate({ ...INITIATE, method: 'esewa' }));
    expect(esewa.message).toContain('eSewa');
    const khalti = await refusal(
      registry.verifyCallback({
        provider: 'khalti',
        rawBody: Buffer.alloc(0),
        body: undefined,
        headers: {},
      }),
    );
    expect(khalti.message).toContain('Khalti');
    expect(khalti.message).toContain('enabled and configured');
  });
});

describe('redactPayload', () => {
  it('replaces secret-shaped values recursively and keeps the rest', () => {
    expect(
      redactPayload({
        txnId: 'txn-1',
        signature: 'abc',
        nested: { api_key: 'k', amount: '290.00', list: [{ token: 't', ok: 1 }] },
        authorization: 'Bearer x',
      }),
    ).toEqual({
      txnId: 'txn-1',
      signature: '[redacted]',
      nested: { api_key: '[redacted]', amount: '290.00', list: [{ token: '[redacted]', ok: 1 }] },
      authorization: '[redacted]',
    });
    expect(redactPayload('plain')).toBe('plain');
    expect(redactPayload(null)).toBeNull();
  });
});
