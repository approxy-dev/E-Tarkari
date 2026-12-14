import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import {
  EXPO_MAX_MESSAGES_PER_REQUEST,
  EXPO_PUSH_RECEIPTS_URL,
  EXPO_PUSH_SEND_URL,
  ExpoPushProvider,
  FcmPushProvider,
} from './adapters.js';

/**
 * Expo is live against Expo's documented Push API
 * (https://docs.expo.dev/push-notifications/faq/): POST
 * /push/send with ≤100 messages, one ticket per message;
 * POST /push/getReceipts with ≤1000 ids; `DeviceNotRegistered`
 * is the prune signal. Mocked HTTP only. Direct FCM/APNs stays
 * a fail-loud stub.
 */

const message = {
  token: 'ExponentPushToken[secret-device-token]',
  platform: 'android' as const,
  title: 'Order delivered',
  body: 'Order #42 was delivered.',
  data: { orderId: '00000000-0000-4000-8000-000000000001' },
};

function config(overrides: Record<string, unknown> = {}): AppConfig {
  return { EXPO_ACCESS_TOKEN: undefined, ...overrides } as unknown as AppConfig;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ExpoPushProvider (documented contract)', () => {
  it('posts the documented send shape and maps an ok ticket', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ data: [{ status: 'ok', id: 'ticket-1' }] }));
    const provider = new ExpoPushProvider(config(), fetchFn as never);
    await expect(provider.send(message)).resolves.toEqual({
      status: 'sent',
      providerMessageId: 'ticket-1',
    });

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EXPO_PUSH_SEND_URL);
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' });
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.parse(init.body as string)).toEqual([
      { to: message.token, title: message.title, body: message.body, data: message.data },
    ]);
  });

  it('sends the access token as Bearer when configured (enhanced security)', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ data: [{ status: 'ok', id: 't' }] }));
    const provider = new ExpoPushProvider(
      config({ EXPO_ACCESS_TOKEN: 'expo-token-sentinel' }),
      fetchFn as never,
    );
    await provider.send(message);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer expo-token-sentinel',
    );
  });

  it('maps DeviceNotRegistered tickets to invalid_token, others to error codes', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: [
          {
            status: 'error',
            message: 'not registered',
            details: { error: 'DeviceNotRegistered' },
          },
          { status: 'error', message: 'too big', details: { error: 'MessageTooBig' } },
          { status: 'error', message: 'mystery' },
        ],
      }),
    );
    const provider = new ExpoPushProvider(config(), fetchFn as never);
    await expect(provider.sendBatch([message, message, message])).resolves.toEqual([
      { status: 'invalid_token' },
      { status: 'error', code: 'MessageTooBig' },
      { status: 'error', code: 'unknown' },
    ]);
  });

  it('chunks sends at the documented 100 messages per request', async () => {
    const sizes: number[] = [];
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) => {
      const batch = JSON.parse(init.body as string) as unknown[];
      sizes.push(batch.length);
      return jsonResponse({ data: batch.map((_, i) => ({ status: 'ok', id: `t-${i}` })) });
    });
    const provider = new ExpoPushProvider(config(), fetchFn as never);
    const messages = Array.from({ length: EXPO_MAX_MESSAGES_PER_REQUEST + 1 }, () => message);
    const results = await provider.sendBatch(messages);
    expect(sizes).toEqual([100, 1]);
    expect(results).toHaveLength(101);
    expect(results.every((r) => r.status === 'sent')).toBe(true);
  });

  it('checks receipts at the documented endpoint and maps them', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          'ticket-ok': { status: 'ok' },
          'ticket-dead': {
            status: 'error',
            message: 'gone',
            details: { error: 'DeviceNotRegistered' },
          },
          'ticket-err': { status: 'error', details: { error: 'InvalidCredentials' } },
        },
      }),
    );
    const provider = new ExpoPushProvider(config(), fetchFn as never);
    const receipts = await provider.checkReceipts([
      'ticket-ok',
      'ticket-dead',
      'ticket-err',
      'ticket-pending',
    ]);
    expect(receipts.get('ticket-ok')).toEqual({ status: 'ok' });
    expect(receipts.get('ticket-dead')).toEqual({ status: 'invalid_token' });
    expect(receipts.get('ticket-err')).toEqual({ status: 'error', code: 'InvalidCredentials' });
    // Not ready yet: absent, not an error.
    expect(receipts.has('ticket-pending')).toBe(false);

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EXPO_PUSH_RECEIPTS_URL);
    expect(JSON.parse(init.body as string)).toEqual({
      ids: ['ticket-ok', 'ticket-dead', 'ticket-err', 'ticket-pending'],
    });
  });

  it('chunks receipt checks at the documented 1000 ids per request', async () => {
    const sizes: number[] = [];
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) => {
      const { ids } = JSON.parse(init.body as string) as { ids: string[] };
      sizes.push(ids.length);
      return jsonResponse({ data: {} });
    });
    const provider = new ExpoPushProvider(config(), fetchFn as never);
    await provider.checkReceipts(Array.from({ length: 1001 }, (_, i) => `t-${i}`));
    expect(sizes).toEqual([1000, 1]);
  });

  it('throws redacted errors on non-2xx and transport failure', async () => {
    const http = new ExpoPushProvider(
      config(),
      vi.fn(async () => jsonResponse({ errors: [{ message: message.token }] }, 503)) as never,
    );
    const httpError = await http.send(message).catch((e: unknown) => e as Error);
    expect(httpError.message).toContain('http_503');
    expect(httpError.message).not.toContain('secret-device-token');

    const transport = new ExpoPushProvider(
      config(),
      vi.fn(async () => {
        throw new Error(`boom ${message.token}`);
      }) as never,
    );
    const transportError = await transport.send(message).catch((e: unknown) => e as Error);
    expect(transportError.message).toContain('transport_error');
    expect(transportError.message).not.toContain('secret-device-token');
    expect(transportError.message).not.toContain('Order #42');
  });

  it('throws on a ticket count that does not match the batch', async () => {
    const provider = new ExpoPushProvider(
      config(),
      vi.fn(async () => jsonResponse({ data: [] })) as never,
    );
    await expect(provider.send(message)).rejects.toThrow('malformed_response');
  });
});

describe('FcmPushProvider (stub)', () => {
  it('fails with NOT_IMPLEMENTED naming what a human must supply', async () => {
    const error = await new FcmPushProvider().send(message).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(error.message).toContain('A human must supply');
    expect(error.message).toMatch(/do not invent an endpoint/i);
    expect(error.message).not.toContain('secret-device-token');
    expect(error.message).not.toContain('Order #42');
  });
});
