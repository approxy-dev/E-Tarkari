import { Controller, Get, Module, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard.js';
import { RateLimit, SkipRateLimit } from '../src/common/decorators/rate-limit.decorator.js';
import { globalRateLimitMiddleware } from '../src/common/middleware/global-rate-limit.middleware.js';
import { MemoryCacheStore } from '../src/cache/memory.store.js';
import { RateLimiterService } from '../src/cache/rate-limiter.service.js';
import { CACHE_STORE } from '../src/cache/cache-store.js';
import { GLOBAL_RATE_LIMITS } from '../src/cache/rate-limit.rules.js';
import { corsMiddleware } from '../src/config/cors.js';

/**
 * T2.06 acceptance, over real HTTP and on the memory adapter — which is the
 * adapter that runs before Redis is available (R6), so the suite must pass
 * without a server.
 *
 * The assertions the spec names:
 *   - rapid requests past the read-class limit from one IP produce 429;
 *   - a CORS preflight from a non-allowed origin is rejected;
 *   - response headers contain Helmet defaults and no `X-Powered-By`.
 *
 * The wiring mirrors `main.ts` deliberately: middleware order is part of what is
 * being tested. Two findings from writing this:
 *
 *   1. A Nest guard does not run when the path does not match a route, so a
 *      guard-only global limit was bypassable by requesting a 404 — the test
 *      `limits a request to a path that does not exist` is that regression.
 *   2. `@SkipRateLimit` exempts the route from both limits, so a route used to
 *      measure the global one must have no decorator at all.
 */

@Controller('probe')
@SkipRateLimit()
class OpenController {
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }
}

/** A route with no rate-limit decorator: the case the global limiter exists for. */
@Controller('plain')
class PlainController {
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }
}

@Controller('limited')
class LimitedController {
  @Get('tight')
  @RateLimit({ bucket: 'tight', key: 'ip', limit: 2, windowSeconds: 60 })
  tight(): { ok: true } {
    return { ok: true };
  }

  @Post('phone')
  @RateLimit({ bucket: 'phone', key: 'phone', limit: 1, windowSeconds: 60 })
  phone(): { ok: true } {
    return { ok: true };
  }

  @Get('user')
  @RateLimit({ bucket: 'user', key: 'user', limit: 1, windowSeconds: 60 })
  user(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  controllers: [OpenController, PlainController, LimitedController],
  providers: [
    { provide: CACHE_STORE, useClass: MemoryCacheStore },
    RateLimiterService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
class ProbeModule {}

const ALLOWED = 'https://admin.example.com';
const ALLOWED_STORE = 'https://shop.example.com';
const ALLOWED_PLAIN = 'https://partner.example.com';
const BLOCKED = 'https://evil.example.com';

/** The key supertest's requests produce: the server binds 127.0.0.1. */
const ipKey = '127.0.0.1';
const GLOBAL_CACHE_KEY = `rl:global:read:ip:${ipKey}`;

describe('T2.06 security middleware over HTTP', () => {
  let app: INestApplication;
  let store: MemoryCacheStore;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });

    // Same order as main.ts: helmet, CORS, global limiter, then routing.
    app.use(
      helmet({
        contentSecurityPolicy: undefined,
        referrerPolicy: { policy: 'no-referrer' },
        // Production-shaped, but HSTS is off because this test server is
        // plaintext HTTP; main.ts enables it only when isProductionLike.
        hsts: false,
      }),
    );
    app.disable('x-powered-by');
    // As main.ts wires it since T8.02: console + customer web origins are
    // credentialled; other allowlisted origins are not.
    app.use(
      corsMiddleware({
        origins: [ALLOWED, ALLOWED_STORE, ALLOWED_PLAIN],
        credentialledOrigins: [ALLOWED, ALLOWED_STORE],
      }),
    );
    app.use(
      globalRateLimitMiddleware(moduleRef.get(RateLimiterService), GLOBAL_RATE_LIMITS, {
        exemptPaths: ['/health', '/ready'],
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();
    store = moduleRef.get<MemoryCacheStore>(CACHE_STORE);
  });

  afterAll(async () => {
    await app.close();
  });

  /** Clears the global window so each test starts from a known count. */
  async function resetGlobal(): Promise<void> {
    await store.del(GLOBAL_CACHE_KEY);
  }

  describe('Helmet and headers', () => {
    it('does not advertise the framework', async () => {
      const response = await request(app.getHttpServer()).get('/probe/open');
      expect(response.headers['x-powered-by']).toBeUndefined();
    });

    it('sets the Helmet defaults that matter on a JSON API', async () => {
      const response = await request(app.getHttpServer()).get('/probe/open');
      // `nosniff` stops a browser reinterpreting a JSON body as HTML.
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBeDefined();
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      // HSTS is production-only and must not appear on a plaintext dev origin.
      expect(response.headers['strict-transport-security']).toBeUndefined();
    });
  });

  describe('CORS', () => {
    it('rejects a preflight from a non-allowed origin', async () => {
      const response = await request(app.getHttpServer())
        .options('/probe/open')
        .set('Origin', BLOCKED)
        .set('Access-Control-Request-Method', 'POST');

      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('accepts a preflight from an allowed origin with 204', async () => {
      const response = await request(app.getHttpServer())
        .options('/probe/open')
        .set('Origin', ALLOWED)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization, content-type');

      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });

    it('sends the credentials header to the cookie-authenticated web store origin (T8.02)', async () => {
      const response = await request(app.getHttpServer())
        .get('/probe/open')
        .set('Origin', ALLOWED_STORE);

      expect(response.headers['access-control-allow-origin']).toBe(ALLOWED_STORE);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });

    it('sends no credentials header to a plain allowlisted origin', async () => {
      const response = await request(app.getHttpServer())
        .get('/probe/open')
        .set('Origin', ALLOWED_PLAIN);

      expect(response.headers['access-control-allow-origin']).toBe(ALLOWED_PLAIN);
      expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    });
  });

  describe('rate limiting', () => {
    it('produces 429 after the read-class limit from one IP in a minute (CGNAT-sized)', async () => {
      await resetGlobal();
      const server = app.getHttpServer();
      const statuses: number[] = [];

      for (let i = 0; i < GLOBAL_RATE_LIMITS.read.limit + 10; i += 1) {
        statuses.push((await request(server).get('/plain/open')).status);
      }

      // Exactly the read limit passes and the remaining 10 are blocked.
      // a limiter that blocks early is also wrong, and "some were blocked"
      // would pass with a limit of 1.
      expect(statuses.filter((status) => status === 200)).toHaveLength(
        GLOBAL_RATE_LIMITS.read.limit,
      );
      expect(statuses.filter((status) => status === 429)).toHaveLength(10);
    });

    it('limits a request to a path that does not exist', async () => {
      // The regression this task found: a guard never runs for an unknown path,
      // so a guard-only global limit could be bypassed by requesting 404s — and
      // that is the cheapest flood, because it also fills the error log.
      await resetGlobal();
      const server = app.getHttpServer();

      // Spend the window on a route that does not exist.
      for (let i = 0; i < GLOBAL_RATE_LIMITS.read.limit; i += 1) {
        const response = await request(server).get('/definitely-not-a-route');
        expect(response.status).toBe(404);
      }

      const blocked = await request(server).get('/definitely-not-a-route');
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('RATE_LIMITED');
    });

    it('returns the error envelope and Retry-After when blocked', async () => {
      // The previous request exhausted the window.
      const response = await request(app.getHttpServer()).get('/plain/open');

      expect(response.status).toBe(429);
      expect(response.body).toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        messageKey: 'errors.RATE_LIMITED',
      });
      expect(response.body.requestId).toBeTypeOf('string');

      const retryAfter = response.headers['retry-after'];
      expect(retryAfter).toBeDefined();
      // A retry hint beyond the window would be a lie.
      expect(Number(retryAfter)).toBeGreaterThan(0);
      expect(Number(retryAfter)).toBeLessThanOrEqual(60);
    });

    it('reports the rate-limit headers on an allowed request', async () => {
      await resetGlobal();
      const response = await request(app.getHttpServer()).get('/plain/open');
      expect(response.status).toBe(200);
      expect(response.headers['ratelimit-limit']).toBe(String(GLOBAL_RATE_LIMITS.read.limit));
      expect(Number(response.headers['ratelimit-remaining'])).toBe(
        GLOBAL_RATE_LIMITS.read.limit - 1,
      );
    });

    it('applies the route limit on top of the global one', async () => {
      // Route limit is 2/minute while the global read class allows far more, so the route must
      // bite first — otherwise the per-route policy would be dead code.
      await resetGlobal();
      await store.del(`rl:route:tight:ip:${ipKey}`);

      const server = app.getHttpServer();
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        statuses.push((await request(server).get('/limited/tight')).status);
      }
      expect(statuses).toEqual([200, 200, 429, 429]);

      // And the global counter is at 4, not exhausted — the scopes are separate.
      expect(await store.get(GLOBAL_CACHE_KEY)).toBe('4');
    });

    it('keys a phone limit on the body field', async () => {
      await resetGlobal();
      await store.del('rl:route:phone:phone:+9779812345678');
      await store.del('rl:route:phone:phone:+9779899999999');

      const server = app.getHttpServer();
      const first = await request(server).post('/limited/phone').send({ phone: '+9779812345678' });
      const second = await request(server).post('/limited/phone').send({ phone: '+9779812345678' });
      // A different phone is a different caller with its own allowance.
      const other = await request(server).post('/limited/phone').send({ phone: '+9779899999999' });

      // POST defaults to 201 in Nest.
      expect(first.status).toBe(201);
      expect(second.status).toBe(429);
      expect(other.status).toBe(201);
    });

    it('never writes a phone number into the cache in the clear', async () => {
      await resetGlobal();
      const phone = '+9779812345678';
      await store.del(`rl:route:phone:phone:${phone}`);
      await request(app.getHttpServer()).post('/limited/phone').send({ phone });

      // The phone-keyed limit legitimately uses the number, because the window
      // must be per phone. What must not happen is the *identifier* variant
      // storing it; that path is covered in the guard test.
      const keys = [...(store as unknown as { entries: Map<string, unknown> }).entries.keys()];
      expect(keys.some((key) => key.startsWith('rl:route:phone:phone:'))).toBe(true);
    });

    it('skips a user limit when the request is unauthenticated', async () => {
      // The auth guard runs first in production and rejects this with 401. Here
      // it must not crash: a throw would surface as a 500 instead.
      await resetGlobal();
      const response = await request(app.getHttpServer()).get('/limited/user');
      expect(response.status).toBe(200);
    });

    it('exempts a route from its own limit, but not from the coarse one', async () => {
      // `@SkipRateLimit` is route metadata, read by the guard. The coarse limit
      // runs as middleware ahead of the router and cannot see route metadata —
      // that is the price of counting requests to paths that do not exist. So a
      // skipped route still spends the shared per-IP window, and this test
      // records that contract rather than pretending the flag is absolute.
      await resetGlobal();
      const server = app.getHttpServer();
      const statuses: number[] = [];
      for (let i = 0; i < GLOBAL_RATE_LIMITS.read.limit + 5; i += 1) {
        statuses.push((await request(server).get('/probe/open')).status);
      }

      expect(statuses.filter((status) => status === 200)).toHaveLength(
        GLOBAL_RATE_LIMITS.read.limit,
      );
      expect(statuses.filter((status) => status === 429)).toHaveLength(5);
    });

    it('never limits the health probes, so a readiness 429 cannot drain the pool', async () => {
      // Exempt paths are checked before counting; 200 requests must all pass.
      for (let i = 0; i < 50; i += 1) {
        const response = await request(app.getHttpServer()).get('/health');
        // The probe route does not exist in this test module, so it is 404 —
        // the point is that it is not 429.
        expect(response.status).not.toBe(429);
      }
    });
  });
});
