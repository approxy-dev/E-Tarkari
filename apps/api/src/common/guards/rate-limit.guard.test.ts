import type { ExecutionContext } from '@nestjs/common';
import { type Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryCacheStore } from '../../cache/memory.store.js';
import { RateLimiterService } from '../../cache/rate-limiter.service.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import {
  RATE_LIMIT_METADATA,
  SKIP_RATE_LIMIT_METADATA,
} from '../decorators/rate-limit.decorator.js';

/**
 * The guard enforces a route's own `@RateLimit` and nothing else: the coarse
 * per-IP limit is Express middleware ahead of the router, because a guard never
 * runs for a path that did not match a route. These tests therefore assert two
 * things — that a decorated route is limited correctly, and that an undecorated
 * one is left to the middleware rather than being counted twice.
 */

interface FakeResponse {
  headers: Record<string, string>;
  setHeader: (name: string, value: string) => void;
  getHeader: (name: string) => string | undefined;
}

function makeResponse(): FakeResponse {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return headers[name.toLowerCase()];
    },
  };
}

function makeContext(options: { request?: Record<string, unknown> }): {
  context: ExecutionContext;
  response: FakeResponse;
} {
  const response = makeResponse();
  const request = {
    method: 'POST',
    ip: '203.0.113.9',
    headers: {},
    body: {},
    ...options.request,
  };

  const context = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;

  return { context, response };
}

/** A reflector that returns whatever the test declares. */
function reflectorWith(metadata: {
  skip?: boolean;
  limit?: { bucket: string; key: string; limit: number; windowSeconds: number };
}): Reflector {
  return {
    getAllAndOverride: (key: string) => {
      if (key === SKIP_RATE_LIMIT_METADATA) return metadata.skip;
      if (key === RATE_LIMIT_METADATA) return metadata.limit;
      return undefined;
    },
  } as unknown as Reflector;
}

describe('RateLimitGuard', () => {
  let store: MemoryCacheStore;
  let limiter: RateLimiterService;

  beforeEach(() => {
    store = new MemoryCacheStore();
    limiter = new RateLimiterService(store);
  });

  it('does nothing for a route with no decorator, leaving it to the middleware', async () => {
    // Counting here as well as in the middleware would charge every request
    // twice against the same window, halving the effective global limit.
    const guard = new RateLimitGuard(reflectorWith({}), limiter);
    const { context, response } = makeContext({});

    expect(await guard.canActivate(context)).toBe(true);
    expect(await store.ttl('rl:route:test:ip:203.0.113.9')).toBe(-2);
    expect(await store.ttl('rl:global:ip:203.0.113.9')).toBe(-2);
    expect(response.headers['ratelimit-limit']).toBeUndefined();
  });

  it('skips everything for @SkipRateLimit', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({
        skip: true,
        limit: { bucket: 'test', key: 'ip', limit: 1, windowSeconds: 60 },
      }),
      limiter,
    );
    const { context } = makeContext({});
    // Even a decorator alongside the skip flag must be ignored.
    expect(await guard.canActivate(context)).toBe(true);
    expect(await store.ttl('rl:route:test:ip:203.0.113.9')).toBe(-2);
  });

  it('blocks past its own limit', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'ip', limit: 2, windowSeconds: 60 } }),
      limiter,
    );
    const { context } = makeContext({});

    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('keys a phone limit on the submitted phone', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'phone', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const first = makeContext({ request: { body: { phone: '+9779812345678' } } });
    const second = makeContext({ request: { body: { phone: '+9779899999999' } } });

    expect(await guard.canActivate(first.context)).toBe(true);
    await expect(guard.canActivate(first.context)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // A different phone has its own allowance.
    expect(await guard.canActivate(second.context)).toBe(true);
  });

  it('keys a user limit on the authenticated user', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'user', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const first = makeContext({ request: { user: { id: 'user-1' } } });
    const second = makeContext({ request: { user: { id: 'user-2' } } });

    expect(await guard.canActivate(first.context)).toBe(true);
    await expect(guard.canActivate(first.context)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(await guard.canActivate(second.context)).toBe(true);
  });

  it('skips a user limit when the request is unauthenticated', async () => {
    // This is the wrong wire-up (the auth guard must run first), but it must not
    // throw: an unauthenticated request is rejected by the auth guard, and a
    // crash here would be a 500 instead of a 401.
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'user', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const { context } = makeContext({ request: {} });
    expect(await guard.canActivate(context)).toBe(true);
  });

  it('hashes an identifier so the cache does not store who tried to log in', async () => {
    const phone = '+9779812345678';
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'identifier', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const { context } = makeContext({ request: { body: { identifier: phone } } });
    await guard.canActivate(context);

    // The counter is keyed on a digest, never on the phone number.
    const { createHash } = await import('node:crypto');
    const digest = createHash('sha256').update(phone).digest('hex').slice(0, 32);
    expect(await store.get(`rl:route:test:id:${digest}`)).toBe('1');

    // And nothing in the store contains the phone number in the clear.
    const keys = [...(store as unknown as { entries: Map<string, unknown> }).entries.keys()];
    expect(keys.join(' ')).not.toContain('9812345678');
  });

  it('falls back to the phone field for an identifier limit', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'identifier', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const { context } = makeContext({ request: { body: { phone: '+9779812345678' } } });
    expect(await guard.canActivate(context)).toBe(true);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('namespaces its key under route:{bucket}:, never touching the global window', async () => {
    // Both limits default to the same IP, so without the scope a 2-per-minute
    // route would exhaust the global 120-per-minute allowance in two requests.
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'ip', limit: 2, windowSeconds: 60 } }),
      limiter,
    );
    const { context } = makeContext({});

    await guard.canActivate(context);
    await guard.canActivate(context);

    expect(await store.get('rl:route:test:ip:203.0.113.9')).toBe('2');
    expect(await store.ttl('rl:global:ip:203.0.113.9')).toBe(-2);
  });

  it('different buckets spend independently; one bucket is shared across routes', async () => {
    // The T3.06 collision: every user-keyed rule used to key
    // `route:user:{id}`, so product writes spent the store/device
    // allowance. Routes sharing one rule still share its bucket.
    const user = { request: { user: { id: 'user-1' } } };
    const products = new RateLimitGuard(
      reflectorWith({
        limit: { bucket: 'productMutations', key: 'user', limit: 1, windowSeconds: 60 },
      }),
      limiter,
    );
    const stores = new RateLimitGuard(
      reflectorWith({
        limit: { bucket: 'storeMutations', key: 'user', limit: 1, windowSeconds: 60 },
      }),
      limiter,
    );
    expect(await products.canActivate(makeContext(user).context)).toBe(true);
    // Same bucket again (another product route): the budget is spent.
    await expect(products.canActivate(makeContext(user).context)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
    // A different rule's bucket is untouched.
    expect(await stores.canActivate(makeContext(user).context)).toBe(true);
  });

  it('publishes the rate-limit headers on an allowed request', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'ip', limit: 10, windowSeconds: 60 } }),
      limiter,
    );
    const { context, response } = makeContext({});
    await guard.canActivate(context);

    expect(response.headers['ratelimit-limit']).toBe('10');
    expect(response.headers['ratelimit-remaining']).toBe('9');
    expect(response.headers['ratelimit-reset']).toBeDefined();
    expect(response.headers['retry-after']).toBeUndefined();
  });

  it('sets Retry-After before throwing, because the filter cannot know the window', async () => {
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'ip', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const { context, response } = makeContext({});
    await guard.canActivate(context);
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      params: { retryAfterSeconds: expect.any(Number) },
    });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('passes a non-HTTP context straight through', async () => {
    // A websocket or RPC context has no request/response to limit.
    const guard = new RateLimitGuard(
      reflectorWith({ limit: { bucket: 'test', key: 'ip', limit: 1, windowSeconds: 60 } }),
      limiter,
    );
    const context = { getType: () => 'ws' } as unknown as ExecutionContext;
    expect(await guard.canActivate(context)).toBe(true);
  });
});
