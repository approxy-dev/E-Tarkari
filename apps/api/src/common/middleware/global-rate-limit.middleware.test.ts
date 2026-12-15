import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyGlobalRateLimit,
  globalRateLimitMiddleware,
} from './global-rate-limit.middleware.js';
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

function makeRequest(
  path: string,
  ip = '203.0.113.9',
  init: { method?: string; authorization?: string } = {},
): Request {
  return {
    path,
    ip,
    method: init.method ?? 'GET',
    headers: init.authorization ? { authorization: init.authorization } : {},
    socket: { remoteAddress: ip },
  } as unknown as Request;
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
    expect(await store.get('rl:global:read:ip:203.0.113.9')).toBe('2');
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
    expect(await store.ttl('rl:global:read:ip:203.0.113.9')).toBe(-2);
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

describe('route-class buckets (CGNAT, overnight fix 5)', () => {
  const limits = {
    auth: { limit: 2, windowSeconds: 60 },
    read: { limit: 5, windowSeconds: 60 },
    write: { limit: 3, windowSeconds: 60 },
    authenticated: { limit: 2, windowSeconds: 60 },
  };

  it('classifies auth, read and write traffic', () => {
    expect(classifyGlobalRateLimit('POST', '/api/v1/auth/otp/request')).toBe('auth');
    expect(classifyGlobalRateLimit('POST', '/api/v1/console/login')).toBe('auth');
    expect(classifyGlobalRateLimit('GET', '/api/v1/catalog')).toBe('read');
    expect(classifyGlobalRateLimit('POST', '/api/v1/me/cart/items')).toBe('write');
  });

  it('browsing a shared NAT IP does not spend the auth budget', async () => {
    const store = new MemoryCacheStore();
    const handler = globalRateLimitMiddleware(new RateLimiterService(store), limits);
    for (let i = 0; i < 5; i += 1) {
      expect((await run(handler, makeRequest('/api/v1/catalog'))).response.statusCode).toBe(200);
    }
    // Read budget exhausted for this IP...
    expect((await run(handler, makeRequest('/api/v1/catalog'))).response.statusCode).toBe(429);
    // ...but login from the same NAT still works (its own bucket).
    const login = await run(
      handler,
      makeRequest('/api/v1/auth/otp/request', '203.0.113.9', { method: 'POST' }),
    );
    expect(login.response.statusCode).toBe(200);
  });

  it('authenticated traffic keys on the token, not just the NAT IP', async () => {
    const store = new MemoryCacheStore();
    const handler = globalRateLimitMiddleware(new RateLimiterService(store), {
      ...limits,
      read: { limit: 100, windowSeconds: 60 },
    });
    const a = { authorization: 'Bearer token-a' };
    const b = { authorization: 'Bearer token-b' };
    await run(handler, makeRequest('/api/v1/me/orders', '203.0.113.9', a));
    await run(handler, makeRequest('/api/v1/me/orders', '203.0.113.9', a));
    // Token A exhausted its own ceiling; token B behind the same NAT is fine.
    expect(
      (await run(handler, makeRequest('/api/v1/me/orders', '203.0.113.9', a))).response.statusCode,
    ).toBe(429);
    expect(
      (await run(handler, makeRequest('/api/v1/me/orders', '203.0.113.9', b))).response.statusCode,
    ).toBe(200);
  });
});
