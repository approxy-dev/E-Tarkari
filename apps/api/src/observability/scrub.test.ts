import { describe, expect, it } from 'vitest';
import { isSensitiveKey, scrubString, scrubValue } from './scrub.js';

/**
 * Sentinel tests for the observability sink (T11.07, ADR 0009
 * extended): every secret shape this system mints is planted in a
 * context/message and asserted absent from the scrubbed output —
 * the same discipline as the logger redaction test, for the sink
 * that leaves the building.
 */

const SENTINELS = [
  'SENTINEL-password-value',
  'SENTINEL-otp-code',
  'SENTINEL-refresh-token',
  'SENTINEL-access-token',
  'SENTINEL-push-token',
  'SENTINEL-account-ref',
  'SENTINEL-citizenship-number',
  'SENTINEL-license-number',
  'SENTINEL-signature',
  'SENTINEL-webhook-token',
  'SENTINEL-dsn-key',
];

describe('scrubValue', () => {
  it('removes secret-bearing fields at any depth, any spelling', () => {
    const scrubbed = scrubValue({
      user: { id: 'u1', password: 'SENTINEL-password-value' },
      auth: {
        code: 'SENTINEL-otp-code',
        refreshToken: 'SENTINEL-refresh-token',
        access_token: 'SENTINEL-access-token',
        pushToken: 'SENTINEL-push-token',
      },
      payout: { account_ref: 'SENTINEL-account-ref' },
      kyc: {
        citizenshipNumber: 'SENTINEL-citizenship-number',
        licenseNumber: 'SENTINEL-license-number',
      },
      document: {
        signedUrl: 'https://bucket.example.invalid/x.pdf?signature=SENTINEL-signature',
      },
      config: {
        sentryDsn: 'https://SENTINEL-dsn-key@o1.ingest.example.invalid/42',
        alertWebhookUrl: 'https://bridge.example.invalid/hook/SENTINEL-webhook-token',
        alertWebhookToken: 'SENTINEL-webhook-token',
      },
      phone: '+9779812345678',
      latitude: 28.687123,
      orderId: 'order-123',
      count: 3,
    });
    const text = JSON.stringify(scrubbed);
    for (const sentinel of SENTINELS) {
      expect(text, `${sentinel} leaked`).not.toContain(sentinel);
    }
    expect(text).not.toContain('+9779812345678');
    expect(text).not.toContain('28.687123');
    // The useful parts survive, or the event is worthless.
    expect(text).toContain('order-123');
    expect(text).toContain('"count":3');
  });

  it('bounds depth, breadth and cycles instead of recursing forever', () => {
    const cyclic: Record<string, unknown> = { name: 'x' };
    cyclic.self = cyclic;
    const scrubbed = scrubValue({ cyclic, list: Array.from({ length: 100 }, (_, i) => i) }) as {
      cyclic: { self: string };
      list: unknown[];
    };
    expect(scrubbed.cyclic.self).toBe('[circular]');
    expect(scrubbed.list).toHaveLength(50);
  });
});

describe('scrubString', () => {
  it('removes bearer tokens, JWTs, signed-URL capabilities and DSN keys from free text', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SENTINEL-jwt-signature';
    const message =
      `provider refused: Authorization Bearer SENTINEL-access-token jwt=${jwt} ` +
      'fetch https://bucket.example.invalid/kyc.pdf?X-Amz-Signature=SENTINEL-signature&expires=9 ' +
      'dsn https://SENTINEL-dsn-key@o1.ingest.example.invalid/42 ' +
      'password=SENTINEL-password-value accountRef: SENTINEL-account-ref ' +
      'call +9779812345678 or 9812345678';
    const scrubbed = scrubString(message);
    for (const sentinel of [...SENTINELS, jwt, '9812345678']) {
      expect(scrubbed, `${sentinel} leaked`).not.toContain(sentinel);
    }
    expect(scrubbed).toContain('provider refused');
    expect(scrubbed).toContain('https://bucket.example.invalid/kyc.pdf');
  });

  it('classifies sensitive keys by normalized name', () => {
    for (const key of ['accountRef', 'account_ref', 'Account-Ref', 'OTP', 'x-api-key', 'dsn']) {
      expect(isSensitiveKey(key), key).toBe(true);
    }
    for (const key of ['orderId', 'count', 'status', 'requestId']) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });
});
