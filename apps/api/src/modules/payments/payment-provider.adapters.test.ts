import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/config.module.js';
import {
  EsewaPaymentProvider,
  KhaltiPaymentProvider,
  PaymentProviders,
  formatPaisa,
  khaltiAmountToPaisa,
  providerAmountToPaisa,
} from './payment-provider.adapters.js';

/**
 * eSewa ePay v2 + Khalti ePayment against their documented
 * contracts (citations in docs/phase11-notes.md §5). Fixture
 * signatures are computed here directly from the documented
 * algorithm (HMAC-SHA256, base64) — never by calling the
 * adapter's own signer — so a wrong field order or message
 * shape in the adapter fails these tests. HTTP is mocked; no
 * merchant credentials exist.
 */

const PAYMENT_ID = '00000000-0000-4000-8000-0000000000p1'.replace('p', 'a');
const ESEWA_SECRET = 'esewa-test-secret-sentinel';
const KHALTI_SECRET = 'khalti-test-secret-sentinel';

function esewaConfig(overrides: Record<string, unknown> = {}): AppConfig {
  return {
    ESEWA_ENABLED: true,
    ESEWA_MERCHANT_ID: 'EPAYTEST',
    ESEWA_SECRET_KEY: ESEWA_SECRET,
    ESEWA_FORM_URL: 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
    ESEWA_STATUS_URL: 'https://rc.esewa.com.np/api/epay/transaction/status/',
    ESEWA_CALLBACK_URL: 'https://api.example.invalid/api/v1/webhooks/payments/esewa/return',
    ...overrides,
  } as unknown as AppConfig;
}

function khaltiConfig(overrides: Record<string, unknown> = {}): AppConfig {
  return {
    KHALTI_ENABLED: true,
    KHALTI_SECRET_KEY: KHALTI_SECRET,
    KHALTI_BASE_URL: 'https://dev.khalti.com/api/v2',
    KHALTI_CALLBACK_URL: 'https://api.example.invalid/api/v1/webhooks/payments/khalti/return',
    KHALTI_WEBSITE_URL: 'https://web.example.invalid',
    ...overrides,
  } as unknown as AppConfig;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The documented eSewa signature, computed independently. */
function documentedSignature(message: string): string {
  return createHmac('sha256', ESEWA_SECRET).update(message).digest('base64');
}

const initiateInput = {
  paymentId: PAYMENT_ID,
  orderId: '00000000-0000-4000-8000-0000000000b1',
  userId: '00000000-0000-4000-8000-0000000000c1',
  purpose: 'order' as const,
  amount: '290.00',
};

describe('disabled providers fail loud (COD-only pilot)', () => {
  it('eSewa disabled: isEnabled false, every operation NOT_IMPLEMENTED', async () => {
    const provider = new EsewaPaymentProvider(esewaConfig({ ESEWA_ENABLED: false }));
    expect(provider.isEnabled('esewa')).toBe(false);
    expect(provider.isEnabled('khalti')).toBe(false);
    await expect(provider.initiate({ ...initiateInput, method: 'esewa' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: {},
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    await expect(
      provider.refund({
        provider: 'esewa',
        refundId: 'r1',
        paymentId: PAYMENT_ID,
        providerTxnId: 't1',
        amount: '10.00',
      }),
    ).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });

  it('Khalti disabled: isEnabled false, initiation NOT_IMPLEMENTED, no HTTP', async () => {
    const fetchFn = vi.fn();
    const provider = new KhaltiPaymentProvider(
      khaltiConfig({ KHALTI_ENABLED: false }),
      fetchFn as never,
    );
    expect(provider.isEnabled('khalti')).toBe(false);
    const error = await provider
      .initiate({ ...initiateInput, method: 'khalti' })
      .catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(error.message).toContain('KHALTI_SECRET_KEY');
    expect(error.message).not.toContain(KHALTI_SECRET);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('registry dispatches by provider name', () => {
    const registry = new PaymentProviders(
      new EsewaPaymentProvider(esewaConfig()),
      new KhaltiPaymentProvider(khaltiConfig({ KHALTI_ENABLED: false })),
    );
    expect(registry.isEnabled('esewa')).toBe(true);
    expect(registry.isEnabled('khalti')).toBe(false);
  });
});

describe('eSewa ePay v2 initiation', () => {
  it('builds the documented signed form fields', async () => {
    const provider = new EsewaPaymentProvider(esewaConfig());
    const result = await provider.initiate({ ...initiateInput, method: 'esewa' });
    expect(result.providerRef).toBe(PAYMENT_ID);
    expect(result.redirect?.url).toBe('https://rc-epay.esewa.com.np/api/epay/main/v2/form');
    const fields = result.redirect?.fields ?? {};
    expect(fields).toMatchObject({
      amount: '290.00',
      tax_amount: '0',
      total_amount: '290.00',
      transaction_uuid: PAYMENT_ID,
      product_code: 'EPAYTEST',
      product_service_charge: '0',
      product_delivery_charge: '0',
      success_url: 'https://api.example.invalid/api/v1/webhooks/payments/esewa/return',
      failure_url: 'https://api.example.invalid/api/v1/webhooks/payments/esewa/return/failure',
      signed_field_names: 'total_amount,transaction_uuid,product_code',
    });
    // Independently computed from the documented message shape.
    expect(fields.signature).toBe(
      documentedSignature(
        `total_amount=290.00,transaction_uuid=${PAYMENT_ID},product_code=EPAYTEST`,
      ),
    );
  });
});

function esewaCallbackData(overrides: Record<string, unknown> = {}): string {
  const payload: Record<string, unknown> = {
    transaction_code: '000AWEO',
    status: 'COMPLETE',
    total_amount: 290.0,
    transaction_uuid: PAYMENT_ID,
    product_code: 'EPAYTEST',
    signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code',
    ...overrides,
  };
  if (!('signature' in overrides)) {
    payload.signature = documentedSignature(
      `transaction_code=${payload.transaction_code},status=${payload.status},` +
        `total_amount=290.0,transaction_uuid=${PAYMENT_ID},product_code=EPAYTEST`,
    );
  }
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}

function esewaStatusFetch(statusPayload: Record<string, unknown>, httpStatus = 200) {
  return vi.fn(async () => jsonResponse(statusPayload, httpStatus));
}

const completeStatus = {
  product_code: 'EPAYTEST',
  transaction_uuid: PAYMENT_ID,
  total_amount: 290.0,
  status: 'COMPLETE',
  ref_id: '000AWEO',
};

describe('eSewa callback verification (signature + status check)', () => {
  it('accepts a correctly signed COMPLETE callback confirmed by status check', async () => {
    const fetchFn = esewaStatusFetch(completeStatus);
    const provider = new EsewaPaymentProvider(esewaConfig(), fetchFn as never);
    const result = await provider.verifyCallback({
      provider: 'esewa',
      rawBody: Buffer.alloc(0),
      body: { data: esewaCallbackData() },
      headers: {},
    });
    expect(result).toMatchObject({
      paymentId: PAYMENT_ID,
      providerTxnId: '000AWEO',
      outcome: 'paid',
      amount: '290.00',
      providerRef: PAYMENT_ID,
    });
    // Evidence never carries the signature.
    expect(JSON.stringify(result.payload)).not.toContain('signature');

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      'https://rc.esewa.com.np/api/epay/transaction/status/',
    );
    expect(parsed.searchParams.get('product_code')).toBe('EPAYTEST');
    expect(parsed.searchParams.get('total_amount')).toBe('290.00');
    expect(parsed.searchParams.get('transaction_uuid')).toBe(PAYMENT_ID);
    expect(init.method).toBe('GET');
  });

  it('rejects a bad signature 401 without trusting the status API', async () => {
    const fetchFn = esewaStatusFetch(completeStatus);
    const provider = new EsewaPaymentProvider(esewaConfig(), fetchFn as never);
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: { data: esewaCallbackData({ signature: 'AAAAinvalidsignatureAAAA=' }) },
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects a callback for another product code', async () => {
    const provider = new EsewaPaymentProvider(
      esewaConfig(),
      esewaStatusFetch(completeStatus) as never,
    );
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: { data: esewaCallbackData({ product_code: 'OTHER' }) },
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('PENDING status is provider-unavailable, payment stays pending', async () => {
    const provider = new EsewaPaymentProvider(
      esewaConfig(),
      esewaStatusFetch({ ...completeStatus, status: 'PENDING' }) as never,
    );
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: { data: esewaCallbackData() },
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
  });

  it('a status response naming another amount is refused', async () => {
    const provider = new EsewaPaymentProvider(
      esewaConfig(),
      esewaStatusFetch({ ...completeStatus, total_amount: 100.0 }) as never,
    );
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: { data: esewaCallbackData() },
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
  });

  it('NOT_FOUND status judges failed', async () => {
    const provider = new EsewaPaymentProvider(
      esewaConfig(),
      esewaStatusFetch({ ...completeStatus, status: 'NOT_FOUND' }) as never,
    );
    const result = await provider.verifyCallback({
      provider: 'esewa',
      rawBody: Buffer.alloc(0),
      body: { data: esewaCallbackData() },
      headers: {},
    });
    expect(result.outcome).toBe('failed');
    expect(result.amount).toBeNull();
  });

  it('malformed callback data is a validation error', async () => {
    const provider = new EsewaPaymentProvider(esewaConfig());
    await expect(
      provider.verifyCallback({
        provider: 'esewa',
        rawBody: Buffer.alloc(0),
        body: { data: 'not-base64-json!!' },
        headers: {},
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refund refuses NOT_IMPLEMENTED even when enabled (no documented API)', async () => {
    const provider = new EsewaPaymentProvider(esewaConfig());
    const error = await provider
      .refund({
        provider: 'esewa',
        refundId: 'r1',
        paymentId: PAYMENT_ID,
        providerTxnId: '000AWEO',
        amount: '290.00',
      })
      .catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(error.message).toMatch(/merchant-dashboard/);
  });
});

describe('Khalti ePayment initiation', () => {
  it('posts the documented initiate shape with paisa amount and Key auth', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        pidx: 'pidx-123',
        payment_url: 'https://test-pay.khalti.com/?pidx=pidx-123',
        expires_at: '2026-12-14T13:00:00+05:45',
        expires_in: 1800,
      }),
    );
    const provider = new KhaltiPaymentProvider(khaltiConfig(), fetchFn as never);
    const result = await provider.initiate({ ...initiateInput, method: 'khalti' });
    expect(result).toEqual({
      redirect: { url: 'https://test-pay.khalti.com/?pidx=pidx-123', fields: null },
      providerRef: 'pidx-123',
    });

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dev.khalti.com/api/v2/epayment/initiate/');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      authorization: `Key ${KHALTI_SECRET}`,
      'content-type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      return_url: 'https://api.example.invalid/api/v1/webhooks/payments/khalti/return',
      website_url: 'https://web.example.invalid',
      amount: 29000,
      purchase_order_id: PAYMENT_ID,
      purchase_order_name: 'E-Tarkari order payment',
    });
  });

  it('refuses amounts below the documented Rs 10 minimum before HTTP', async () => {
    const fetchFn = vi.fn();
    const provider = new KhaltiPaymentProvider(khaltiConfig(), fetchFn as never);
    await expect(
      provider.initiate({ ...initiateInput, method: 'khalti', amount: '9.99' }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps HTTP and transport failures to 502 without leaking the secret', async () => {
    const http = new KhaltiPaymentProvider(
      khaltiConfig(),
      vi.fn(async () => jsonResponse({ detail: KHALTI_SECRET }, 401)) as never,
    );
    const httpError = await http
      .initiate({ ...initiateInput, method: 'khalti' })
      .catch((e: unknown) => e as Error);
    expect(httpError).toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
    expect(httpError.message).not.toContain(KHALTI_SECRET);

    const transport = new KhaltiPaymentProvider(
      khaltiConfig(),
      vi.fn(async () => {
        throw new Error(`boom ${KHALTI_SECRET}`);
      }) as never,
    );
    const transportError = await transport
      .initiate({ ...initiateInput, method: 'khalti' })
      .catch((e: unknown) => e as Error);
    expect(transportError).toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
    expect(transportError.message).not.toContain(KHALTI_SECRET);
  });
});

function khaltiLookupFetch(lookup: Record<string, unknown>, httpStatus = 200) {
  return vi.fn(async () => jsonResponse(lookup, httpStatus));
}

const khaltiCallback = {
  provider: 'khalti' as const,
  rawBody: Buffer.alloc(0),
  body: {
    pidx: 'pidx-123',
    status: 'Completed',
    transaction_id: 'txn-9',
    amount: '29000',
    purchase_order_id: PAYMENT_ID,
    purchase_order_name: 'E-Tarkari order payment',
  },
  headers: {},
};

describe('Khalti callback verification (lookup is the verdict)', () => {
  it('Completed lookup pays, amount exact from paisa', async () => {
    const fetchFn = khaltiLookupFetch({
      pidx: 'pidx-123',
      total_amount: 29000,
      status: 'Completed',
      transaction_id: 'txn-9',
      fee: 0,
      refunded: false,
    });
    const provider = new KhaltiPaymentProvider(khaltiConfig(), fetchFn as never);
    const result = await provider.verifyCallback(khaltiCallback);
    expect(result).toMatchObject({
      paymentId: PAYMENT_ID,
      providerTxnId: 'txn-9',
      outcome: 'paid',
      amount: '290.00',
      providerRef: 'pidx-123',
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dev.khalti.com/api/v2/epayment/lookup/');
    expect(JSON.parse(init.body as string)).toEqual({ pidx: 'pidx-123' });
    expect(init.headers).toMatchObject({ authorization: `Key ${KHALTI_SECRET}` });
  });

  it('unsigned callback status is ignored: Pending lookup does not pay', async () => {
    const provider = new KhaltiPaymentProvider(
      khaltiConfig(),
      khaltiLookupFetch({
        pidx: 'pidx-123',
        total_amount: 29000,
        status: 'Pending',
        transaction_id: null,
        fee: 0,
        refunded: false,
      }) as never,
    );
    await expect(provider.verifyCallback(khaltiCallback)).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_UNAVAILABLE',
    });
  });

  it.each(['User canceled', 'Expired'])('%s lookup (HTTP 400) judges failed', async (status) => {
    const provider = new KhaltiPaymentProvider(
      khaltiConfig(),
      khaltiLookupFetch(
        {
          pidx: 'pidx-123',
          total_amount: 29000,
          status,
          transaction_id: null,
          fee: 0,
          refunded: false,
        },
        400,
      ) as never,
    );
    const result = await provider.verifyCallback(khaltiCallback);
    expect(result.outcome).toBe('failed');
    expect(result.providerTxnId).toBe('pidx-123');
    expect(result.amount).toBeNull();
  });

  it('a lookup naming another pidx is refused', async () => {
    const provider = new KhaltiPaymentProvider(
      khaltiConfig(),
      khaltiLookupFetch({
        pidx: 'pidx-other',
        total_amount: 29000,
        status: 'Completed',
        transaction_id: 'txn-9',
      }) as never,
    );
    await expect(provider.verifyCallback(khaltiCallback)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('Khalti refund', () => {
  it('posts the documented refund shape with paisa amount', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ detail: 'Transaction refund successful.' }));
    const provider = new KhaltiPaymentProvider(khaltiConfig(), fetchFn as never);
    const result = await provider.refund({
      provider: 'khalti',
      refundId: 'r1',
      paymentId: PAYMENT_ID,
      providerTxnId: 'txn-9',
      amount: '100.50',
    });
    expect(result).toEqual({ providerRefundId: null, status: 'processed' });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dev.khalti.com/api/merchant-transaction/txn-9/refund/');
    expect(JSON.parse(init.body as string)).toEqual({ amount: 10050 });
    expect(init.headers).toMatchObject({ authorization: `Key ${KHALTI_SECRET}` });
  });
});

describe('amount parsers (exact paisa)', () => {
  it('formatPaisa renders 2dp', () => {
    expect(formatPaisa(29000n)).toBe('290.00');
    expect(formatPaisa(5n)).toBe('0.05');
    expect(formatPaisa(0n)).toBe('0.00');
  });

  it('providerAmountToPaisa accepts NPR decimals, rejects fractional paisa', () => {
    expect(providerAmountToPaisa('290.00')).toBe(29000n);
    expect(providerAmountToPaisa(290)).toBe(29000n);
    expect(providerAmountToPaisa('0.01')).toBe(1n);
    expect(providerAmountToPaisa('1.005')).toBeNull();
    expect(providerAmountToPaisa('-5')).toBeNull();
    expect(providerAmountToPaisa('abc')).toBeNull();
    expect(providerAmountToPaisa(null)).toBeNull();
  });

  it('khaltiAmountToPaisa accepts integer paisa only', () => {
    expect(khaltiAmountToPaisa(29000)).toBe(29000n);
    expect(khaltiAmountToPaisa('29000')).toBe(29000n);
    expect(khaltiAmountToPaisa(290.5)).toBeNull();
    expect(khaltiAmountToPaisa('290.00')).toBeNull();
    expect(khaltiAmountToPaisa(-1)).toBeNull();
  });
});
