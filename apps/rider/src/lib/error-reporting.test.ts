import { describe, expect, it, vi } from 'vitest';
import { parseClientDsn, reportClientError, scrubClientString } from './error-reporting';

/**
 * Client error reporting (T11.07): DSN-gated, envelope-shaped,
 * sentinel-scrubbed — the client half of the ADR 0009 contract.
 */

describe('reportClientError', () => {
  it('is a no-op without a DSN', () => {
    const fetchFn = vi.fn(async () => new Response('{}'));
    expect(reportClientError(new Error('x'), 'test', { dsn: '', fetchFn })).toBe(false);
    expect(reportClientError(new Error('x'), 'test', { dsn: 'not-a-dsn', fetchFn })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('posts a redacted envelope to the DSN ingest endpoint', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{}');
    });
    const sent = reportClientError(
      new Error('crash Bearer SENTINEL-access-token for +9779812345678'),
      'test-boundary',
      {
        dsn: 'https://testpublickey@o42.ingest.example.invalid/4501',
        environment: 'test',
        release: 'v1',
        path: '/en/orders?signature=SENTINEL-signature',
        fetchFn: fetchFn as unknown as typeof fetch,
      },
    );
    expect(sent).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://o42.ingest.example.invalid/api/4501/envelope/');
    const body = String(calls[0]?.init.body);
    const [, , payload] = body.split('\n');
    const event = JSON.parse(payload as string) as {
      environment: string;
      release: string;
      tags: Record<string, string>;
      request: { url: string };
    };
    expect(event.environment).toBe('test');
    expect(event.release).toBe('v1');
    expect(event.tags).toMatchObject({ service: 'mobile', source: 'test-boundary' });
    expect(event.request.url).toBe('/en/orders');
    for (const sentinel of ['SENTINEL-access-token', 'SENTINEL-signature', '+9779812345678']) {
      expect(body, `${sentinel} leaked`).not.toContain(sentinel);
    }
  });

  it('parses DSNs and scrubs secret shapes', () => {
    expect(parseClientDsn('https://key@host.example.invalid/7')?.envelopeUrl).toBe(
      'https://host.example.invalid/api/7/envelope/',
    );
    expect(parseClientDsn('http://key@host.example.invalid/7')).toBeNull();
    expect(parseClientDsn(undefined)).toBeNull();
    expect(scrubClientString('otp=SENTINEL-otp-code phone 9812345678')).not.toContain(
      'SENTINEL-otp-code',
    );
    expect(scrubClientString('otp=SENTINEL-otp-code phone 9812345678')).not.toContain('9812345678');
  });
});
