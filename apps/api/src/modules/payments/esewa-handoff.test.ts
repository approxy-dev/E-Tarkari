import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../common/errors/app-error.js';
import { esewaHandoffCsp, renderEsewaHandoffHtml } from './esewa-handoff.js';
import { PaymentWebhookService } from './payment-webhook.service.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import type { PaymentsRepository, WebhookPaymentRow } from './payments.repository.js';

/**
 * eSewa handoff page (T11.06): the mobile app can only open URLs,
 * so the API re-issues the signed form as an auto-submit page —
 * but only to a caller presenting that form's own signature, only
 * for a pending eSewa attempt that initiation actually handed
 * out, and with nothing caller-supplied echoed into the HTML.
 */

const PAYMENT_ID = '00000000-0000-4000-8000-000000000001';
const FORM_URL = 'https://epay.esewa.com.np/api/epay/main/v2/form';
const SIGNATURE = 'c2lnbmF0dXJlLXZhbHVl';

function row(overrides: Partial<WebhookPaymentRow> = {}): WebhookPaymentRow {
  return {
    id: PAYMENT_ID,
    order_id: '00000000-0000-4000-8000-000000000002',
    user_id: '00000000-0000-4000-8000-000000000003',
    purpose: 'order',
    method: 'esewa',
    status: 'pending',
    amount: '230.00',
    provider: 'esewa',
    provider_ref: PAYMENT_ID,
    provider_txn_id: null,
    ...overrides,
  } as WebhookPaymentRow;
}

function service(options: {
  enabled?: boolean;
  payment?: WebhookPaymentRow | null;
  signature?: string;
}) {
  const initiate = vi.fn(async () => ({
    redirect: {
      url: FORM_URL,
      fields: {
        total_amount: '230.00',
        transaction_uuid: PAYMENT_ID,
        product_code: 'EPAYTEST',
        signature: options.signature ?? SIGNATURE,
      },
    },
    providerRef: PAYMENT_ID,
  }));
  const provider = {
    isEnabled: () => options.enabled ?? true,
    initiate,
    verifyCallback: vi.fn(),
    refund: vi.fn(),
  } as unknown as PaymentProviderPort;
  const repo = {
    findPaymentById: vi.fn(async () => ('payment' in options ? options.payment : row())),
  } as unknown as PaymentsRepository;
  const webhook = new PaymentWebhookService({} as never, repo, {} as never, {} as never, provider);
  return { webhook, initiate, repo };
}

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error('expected the handoff to refuse');
}

describe('esewaHandoff judgement', () => {
  it('re-issues the form when the presented signature matches', async () => {
    const { webhook, initiate } = service({});
    const redirect = await webhook.esewaHandoff(PAYMENT_ID, SIGNATURE);
    expect(redirect.url).toBe(FORM_URL);
    expect(redirect.fields?.transaction_uuid).toBe(PAYMENT_ID);
    // Re-derived from the stored row, never from caller input.
    expect(initiate).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: PAYMENT_ID, amount: '230.00', method: 'esewa' }),
    );
  });

  it('refuses 501 while eSewa is disabled, before reading state', async () => {
    const { webhook, repo } = service({ enabled: false });
    expect(await errorCode(webhook.esewaHandoff(PAYMENT_ID, SIGNATURE))).toBe('NOT_IMPLEMENTED');
    expect(repo.findPaymentById).not.toHaveBeenCalled();
  });

  it('refuses malformed input, unknown and non-eSewa payments', async () => {
    const { webhook } = service({});
    expect(await errorCode(webhook.esewaHandoff('nope', SIGNATURE))).toBe('VALIDATION_ERROR');
    expect(await errorCode(webhook.esewaHandoff(PAYMENT_ID, ''))).toBe('VALIDATION_ERROR');

    const unknown = service({ payment: null });
    expect(await errorCode(unknown.webhook.esewaHandoff(PAYMENT_ID, SIGNATURE))).toBe('NOT_FOUND');

    const khalti = service({ payment: row({ method: 'khalti', provider: 'khalti' }) });
    expect(await errorCode(khalti.webhook.esewaHandoff(PAYMENT_ID, SIGNATURE))).toBe('NOT_FOUND');
  });

  it('refuses a decided attempt and one never handed out', async () => {
    const paid = service({ payment: row({ status: 'paid' }) });
    expect(await errorCode(paid.webhook.esewaHandoff(PAYMENT_ID, SIGNATURE))).toBe(
      'PAYMENT_STATUS_CONFLICT',
    );
    const unbound = service({ payment: row({ provider_ref: null }) });
    expect(await errorCode(unbound.webhook.esewaHandoff(PAYMENT_ID, SIGNATURE))).toBe(
      'PAYMENT_STATUS_CONFLICT',
    );
  });

  it('refuses a signature that does not match this payment form', async () => {
    const { webhook } = service({});
    expect(await errorCode(webhook.esewaHandoff(PAYMENT_ID, 'd3Jvbmc='))).toBe('UNAUTHORIZED');
    expect(await errorCode(webhook.esewaHandoff(PAYMENT_ID, `${SIGNATURE}x`))).toBe('UNAUTHORIZED');
  });
});

describe('handoff page rendering', () => {
  it('renders an auto-submit POST form with every field', () => {
    const html = renderEsewaHandoffHtml({
      url: FORM_URL,
      fields: { total_amount: '230.00', signature: SIGNATURE },
    });
    expect(html).toContain(`method="post" action="${FORM_URL}"`);
    expect(html).toContain('name="total_amount" value="230.00"');
    expect(html).toContain(`name="signature" value="${SIGNATURE}"`);
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('.submit()');
  });

  it('escapes attribute values so a field can never break out', () => {
    const html = renderEsewaHandoffHtml({
      url: 'https://epay.esewa.com.np/form?a="b"',
      fields: { evil: '"><script>alert(1)</script>' },
    });
    expect(html).not.toContain('"><script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(html).toContain('a=&quot;b&quot;');
  });

  it('scopes the CSP form-action to the eSewa origin', () => {
    expect(esewaHandoffCsp(FORM_URL)).toContain('form-action https://epay.esewa.com.np');
    expect(esewaHandoffCsp('not a url')).toContain('form-action https:');
  });
});
