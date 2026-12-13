import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { globalRateLimitMiddleware } from './global-rate-limit.middleware.js';
import { MemoryCacheStore } from '../../cache/memory.store.js';
import { RateLimiterService } from '../../cache/rate-limiter.service.js';

/**
 * The coarse limiter runs before the router, and that placement is the whole
 * point: it must count requests whose path does not exist. These tests pin the
 * two decisions that placement forces — exact-path exemption, and answering 429
 * here because no filter has run yet.
 */

interface FakeResponse {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  ended: boolean;
  setHeader: (name: string, value: string) => void;
  status: (code: number) => FakeResponse;
  json: (payload: unknown) => void;
  end: () => void;
}

function makeResponse(): FakeResponse {
  const response: FakeResponse = {
    headers: {},
    statusCode: 200,
    body: undefined,
    ended: false,
    setHeader(name, value) {
      response.headers[name.toLowerCase()] = value;
    },
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(payload) {
      response.body = payload;
      response.ended = true;
    },
    end() {
      response.ended = true;
    },
  };
  return response;
}

function makeRequest(path: string, ip = '203.0.113.9'): Request {
  return { path, ip, headers: {}, socket: { remoteAddress: ip } } as unknown as Request;
}

/** Runs the middleware and resolves with what it did. */
async function run(
  handler: ReturnType<typeof globalRateLimitMiddleware>,
  request: Request,
): Promise<{
  response: FakeResponse;
  nextCalled: boolean;
  nextError: unknown;
}> {
  const response = makeResponse();
  let nextCalled = false;
  let nextError: unknown;

  const next = vi.fn((error?: unknown) => {
    nextCalled = true;
    nextError = error;
  }) as unknown as NextFunction;

  handler(request, response as unknown as Response, next);
  // The handler kicks off an async chain and does not return it, so yield the
  // microtask queue until `next` has been reached or a body has been written.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (nextCalled || response.ended) break;
    await Promise.resolve();
  }

  return { response, nextCalled, nextError };
}

describe('globalRateLimitMiddleware', () => {
  let store: MemoryCacheStore;
  let limiter: RateLimiterService;

  beforeEach(() => {
    store = new MemoryCacheStore();
    limiter = new RateLimiterService(store);
  });

  it('charges each request against the caller IP', async () => {
    const handler = globalRateLimitMiddleware(limiter, 2);
    await run(handler, makeRequest('/anything'));
    await run(handler, makeRequest('/anything'));
    expect(await store.get('rl:global:ip:203.0.113.9')).toBe('2');
  });

  it('answers 429 itself, with a body and Retry-After', async () => {
    // No exception filter has run yet at this point, so the middleware is
    // responsible for the envelope. Anything else would hand the client a bare
    // Express error page on a limiter block.
    const handler = globalRateLimitMiddleware(limiter, 1);
    await run(handler, makeRequest('/anything'));

    const { response, nextCalled } = await run(handler, makeRequest('/anything'));

    expect(nextCalled).toBe(false);
    expect(response.statusCode).toBe(429);
    expect(response.body).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      messageKey: 'errors.RATE_LIMITED',
    });
    expect(response.headers['retry-after']).toBeDefined();
  });

  it('publishes the rate-limit headers on an allowed request', async () => {
    const handler = globalRateLimitMiddleware(limiter, 10);
    const { response } = await run(handler, makeRequest('/anything'));

    expect(response.headers['ratelimit-limit']).toBe('10');
    expect(response.headers['ratelimit-remaining']).toBe('9');
    expect(response.headers['ratelimit-reset']).toBeDefined();
    expect(response.headers['retry-after']).toBeUndefined();
  });

  it('exempts a listed path without counting it', async () => {
    const handler = globalRateLimitMiddleware(limiter, 1, { exemptPaths: ['/health', '/ready'] });

    for (let i = 0; i < 10; i += 1) {
      const { response } = await run(handler, makeRequest('/health'));
      expect(response.statusCode).toBe(200);
    }
    // Not counted at all, so a probe can never contribute to its own block.
    expect(await store.ttl('rl:global:ip:203.0.113.9')).toBe(-2);
  });

  it('exempts by exact path only, so a lookalike is still limited', async () => {
    // `/healthz` and `/health/../secret` must not inherit the exemption. A
    // prefix match here would make every path starting with `/health` exempt.
    const handler = globalRateLimitMiddleware(limiter, 1, { exemptPaths: ['/health'] });
    await run(handler, makeRequest('/health'));

    await run(handler, makeRequest('/healthz'));
    const { response } = await run(handler, makeRequest('/healthz'));
    expect(response.statusCode).toBe(429);
  });

  it('fails open when the cache is unreachable', async () => {
    // An unavailable cache must not become an API outage.
    const broken = {
      get: async () => {
        throw new Error('down');
      },
      set: async () => {},
      del: async () => {},
      mget: async () => [],
      incrWithTtl: async () => {
        throw new Error('down');
      },
      ping: async () => false,
      ttl: async () => -2,
      close: async () => {},
    };
    const handler = globalRateLimitMiddleware(new RateLimiterService(broken), 1);

    const { nextCalled, response } = await run(handler, makeRequest('/anything'));
    expect(nextCalled).toBe(true);
    expect(response.statusCode).toBe(200);
  });

  it('gives each IP its own window', async () => {
    const handler = globalRateLimitMiddleware(limiter, 1);

    const first = await run(handler, makeRequest('/anything', '203.0.113.9'));
    const other = await run(handler, makeRequest('/anything', '203.0.113.10'));

    expect(first.response.statusCode).toBe(200);
    expect(other.response.statusCode).toBe(200);
  });
});
