import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { AakashSmsProvider, SparrowSmsProvider, sparrowRecipient } from './adapters.js';

/**
 * Sparrow is live against its documented public contract
 * (https://sparrowsms.com/blog/send-sms-with-sparrow-api/):
 * form-encoded POST `token`/`from`/`to`/`text`, HTTP 200 +
 * `response_code: 200` on success, HTTP 403 + documented
 * `response_code`s on failure. These tests mock HTTP and assert
 * the exact documented request shape; no network, no real
 * token. Aakash stays a fail-loud stub.
 */

const message = {
  to: '+9779812345678',
  body: 'Your E-Tarkari code is 123456.',
  purpose: 'login' as const,
  language: 'en' as const,
};

function config(overrides: Record<string, unknown> = {}): AppConfig {
  return {
    SMS_API_KEY: 'test-token-sentinel',
    SMS_SENDER_ID: 'ETARKARI',
    SPARROW_BASE_URL: 'http://api.sparrowsms.com/v2/sms/',
    ...overrides,
  } as unknown as AppConfig;
}

function fetchReturning(status: number, payload: unknown) {
  return vi.fn(
    async () =>
      new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

describe('SparrowSmsProvider (documented contract)', () => {
  it('posts the documented form shape and accepts response_code 200', async () => {
    const fetchFn = fetchReturning(200, {
      count: 1,
      response_code: 200,
      response: '1 messages has been queued for delivery.',
    });
    const provider = new SparrowSmsProvider(config(), fetchFn as never);
    await expect(provider.send(message)).resolves.toEqual({});

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.sparrowsms.com/v2/sms/');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'content-type': 'application/x-www-form-urlencoded',
    });
    const form = new URLSearchParams(init.body as string);
    expect(form.get('token')).toBe('test-token-sentinel');
    expect(form.get('from')).toBe('ETARKARI');
    // Documented `to` is the 10-digit mobile, country code stripped.
    expect(form.get('to')).toBe('9812345678');
    expect(form.get('text')).toBe(message.body);
    expect([...form.keys()].sort()).toEqual(['from', 'text', 'to', 'token']);
  });

  it.each([
    [1002, 'sparrow_invalid_token'],
    [1008, 'sparrow_invalid_sender'],
    [1011, 'sparrow_no_valid_receiver'],
    [1013, 'sparrow_insufficient_credits'],
  ])('maps documented response_code %s to %s without leaking secrets', async (code, mapped) => {
    const fetchFn = fetchReturning(403, { response_code: code, response: 'nope' });
    const provider = new SparrowSmsProvider(config(), fetchFn as never);
    const error = await provider.send(message).catch((e: unknown) => e as Error);
    expect(error.message).toContain(mapped);
    expect(error.message).not.toContain('test-token-sentinel');
    expect(error.message).not.toContain('9812345678');
    expect(error.message).not.toContain('123456');
  });

  it('maps an undocumented HTTP failure to a stable code', async () => {
    const fetchFn = fetchReturning(500, 'gateway exploded');
    const provider = new SparrowSmsProvider(config(), fetchFn as never);
    await expect(provider.send(message)).rejects.toThrow('sparrow_http_500');
  });

  it('maps transport failure to transport_error, never the cause', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED with token test-token-sentinel');
    });
    const provider = new SparrowSmsProvider(config(), fetchFn as never);
    const error = await provider.send(message).catch((e: unknown) => e as Error);
    expect(error.message).toContain('transport_error');
    expect(error.message).not.toContain('test-token-sentinel');
  });

  it('refuses a non-Nepali recipient instead of truncating it', async () => {
    const fetchFn = fetchReturning(200, { count: 1, response_code: 200 });
    const provider = new SparrowSmsProvider(config(), fetchFn as never);
    await expect(provider.send({ ...message, to: '+14155550123' })).rejects.toThrow(
      /not a Nepali mobile/,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fails loud NOT_IMPLEMENTED when unconfigured, naming the variables', async () => {
    const fetchFn = fetchReturning(200, {});
    const provider = new SparrowSmsProvider(
      config({ SMS_API_KEY: undefined, SMS_SENDER_ID: undefined }),
      fetchFn as never,
    );
    const error = await provider.send(message).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(error.message).toContain('SMS_API_KEY');
    expect(error.message).toContain('SMS_SENDER_ID');
    expect(error.message).not.toContain('123456');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sparrowRecipient accepts only +9779XXXXXXXXX', () => {
    expect(sparrowRecipient('+9779812345678')).toBe('9812345678');
    expect(sparrowRecipient('9812345678')).toBeNull();
    expect(sparrowRecipient('+9778812345678')).toBeNull();
    expect(sparrowRecipient('+977981234567')).toBeNull();
    expect(sparrowRecipient('+97798123456789')).toBeNull();
  });
});

describe('AakashSmsProvider (stub)', () => {
  it('fails with NOT_IMPLEMENTED naming what a human must supply', async () => {
    const provider = new AakashSmsProvider();
    const error = await provider.send(message).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(error.message).toContain('AAKASH_API_TOKEN');
    expect(error.message).toContain('SMS_SENDER_ID');
    expect(error.message).toMatch(/do not invent an endpoint/i);
    expect(error.message).not.toContain('+9779812345678');
    expect(error.message).not.toContain('123456');
  });
});
