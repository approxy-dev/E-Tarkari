import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { CACHE_STORE, type CacheStore } from '../src/cache/cache-store.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../src/common/decorators/current-user.decorator.js';
import { Public } from '../src/common/decorators/public.decorator.js';
import { RateLimit } from '../src/common/decorators/rate-limit.decorator.js';
import { AnyRole, Roles } from '../src/common/decorators/roles.decorator.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { ZodValidationPipe } from '../src/common/validation/zod-validation.pipe.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';

/**
 * The spec's T2.14 acceptance list, over real HTTP through the real
 * `AppModule` guard chain:
 *
 *   - no token on an authenticated route → 401;
 *   - a token with the wrong role → 403;
 *   - a deny-listed session id → 401;
 *   - a route with no audience declaration → 403 even authenticated
 *     (the temporary probe route below, which exists only in this test
 *     module — a real route like it would also fail OpenAPI verification
 *     at boot for having no `x-roles`);
 *   - public routes stay public, including with a stale token attached;
 *   - 401/403 answer before body validation, and the user-keyed rate
 *     limit counts only authenticated callers (guard order).
 *
 * No database is touched: the guards authenticate from the token plus
 * the deny-list, tokens are minted directly through `TokenService`, and
 * the pool is lazy. That is deliberate — this suite must run (and fail)
 * on a machine without `etarkari_test`, because a guard regression is
 * exactly the kind that should never hide behind a skipped suite.
 */

const ProbeBodySchema = z.strictObject({ name: z.string().min(1) });

@Controller('probe-auth')
class ProbeAuthController {
  /** Deliberately no audience declaration: the fail-closed case. */
  @Get('undeclared')
  undeclared(): { ok: true } {
    return { ok: true };
  }

  @Get('admin')
  @Roles('admin')
  admin(@CurrentUser() user: AuthenticatedUser): { id: string; role: string } {
    return { id: user.id, role: user.role };
  }

  @Get('any')
  @AnyRole()
  any(@CurrentUser() user: AuthenticatedUser): { role: string } {
    return { role: user.role };
  }

  @Get('public')
  @Public()
  open(): { ok: true } {
    return { ok: true };
  }

  @Post('admin-body')
  @HttpCode(200)
  @Roles('admin')
  adminBody(@Body(new ZodValidationPipe(ProbeBodySchema)) body: { name: string }): {
    name: string;
  } {
    return body;
  }

  @Post('limited')
  @HttpCode(200)
  @AnyRole()
  @RateLimit({ bucket: 'test', key: 'user', limit: 1, windowSeconds: 60 })
  limited(): { ok: true } {
    return { ok: true };
  }
}

const BASE = '/api/v1/probe-auth';

describe('authorization guards (e2e)', () => {
  let app: INestApplication;
  let tokens: TokenService;
  let cache: CacheStore;
  const savedEnv = { ...process.env };

  function http() {
    return request(app.getHttpServer());
  }

  async function tokenFor(role: AuthenticatedUser['role'], sessionId = randomUUID()) {
    const userId = randomUUID();
    const { token } = await tokens.sign({ userId, role, sessionId });
    return { token, userId, sessionId };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    // Placeholder: the pool is created, never dialled (see header).
    process.env.DATABASE_URL = 'postgres://app_backend:placeholder@127.0.0.1:1/etarkari_test';
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeAuthController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    tokens = moduleRef.get(TokenService, { strict: false });
    cache = moduleRef.get(CACHE_STORE, { strict: false });
  });

  afterAll(async () => {
    await app?.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('answers 401 with no token on an authenticated route', async () => {
    const res = await http().get(`${BASE}/any`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('answers 401 with a malformed token', async () => {
    const res = await http().get(`${BASE}/any`).set('Authorization', 'Bearer not-a-token');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('admits any authenticated role on an @AnyRole() route', async () => {
    const { token } = await tokenFor('rider');
    const res = await http().get(`${BASE}/any`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ role: 'rider' });
  });

  it('admits the declared role and attaches the caller identity', async () => {
    const { token, userId } = await tokenFor('admin');
    const res = await http().get(`${BASE}/admin`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: userId, role: 'admin' });
  });

  it('answers 403 for a token with the wrong role', async () => {
    const { token } = await tokenFor('customer');
    const res = await http().get(`${BASE}/admin`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers 401 for a deny-listed session id', async () => {
    const { token, sessionId } = await tokenFor('admin');
    // The same key SessionService writes on logout/revocation.
    await cache.set(`deny:sid:${sessionId}`, '1', 60);
    const res = await http().get(`${BASE}/admin`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('answers 403 on a route with no audience declaration, even for an admin', async () => {
    const { token } = await tokenFor('admin');
    const res = await http().get(`${BASE}/undeclared`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers 401 (deny by default) on the undeclared route with no token', async () => {
    const res = await http().get(`${BASE}/undeclared`);
    expect(res.status).toBe(401);
  });

  it('keeps a public route public, with no token and with a stale one', async () => {
    expect((await http().get(`${BASE}/public`)).status).toBe(200);
    const stale = await http().get(`${BASE}/public`).set('Authorization', 'Bearer stale.token');
    expect(stale.status).toBe(200);
  });

  it('keeps the real public routes public (health, app config audience)', async () => {
    // /health is prefix-exempt and touches no dependency.
    expect((await http().get('/health')).status).toBe(200);
  });

  it('authenticates by cookie as well as by header', async () => {
    const { token } = await tokenFor('store_owner');
    const res = await http().get(`${BASE}/any`).set('Cookie', `et_at=${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ role: 'store_owner' });
  });

  it('answers 401/403 before body validation runs', async () => {
    const invalidBody = { name: '' };

    const anonymous = await http().post(`${BASE}/admin-body`).send(invalidBody);
    expect(anonymous.status).toBe(401);

    const { token: customer } = await tokenFor('customer');
    const wrongRole = await http()
      .post(`${BASE}/admin-body`)
      .set('Authorization', `Bearer ${customer}`)
      .send(invalidBody);
    expect(wrongRole.status).toBe(403);

    // The same invalid body from an admin reaches validation: 422.
    const { token: admin } = await tokenFor('admin');
    const validated = await http()
      .post(`${BASE}/admin-body`)
      .set('Authorization', `Bearer ${admin}`)
      .send(invalidBody);
    expect(validated.status).toBe(422);
    expect(validated.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('runs auth before the user-keyed rate limit, which counts only the caller', async () => {
    // Unauthenticated: refused by JwtAuthGuard, spends nobody's allowance.
    expect((await http().post(`${BASE}/limited`).send({})).status).toBe(401);

    const { token } = await tokenFor('customer');
    const first = await http()
      .post(`${BASE}/limited`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(first.status).toBe(200);

    const second = await http()
      .post(`${BASE}/limited`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(second.status).toBe(429);
    expect(second.body).toMatchObject({ code: 'RATE_LIMITED' });
  });
});
