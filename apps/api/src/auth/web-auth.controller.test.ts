import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { API_ROLES_METADATA } from '../common/decorators/api-roles.decorator.js';
import { RATE_LIMIT_METADATA } from '../common/decorators/rate-limit.decorator.js';
import { CsrfGuard } from '../common/guards/csrf.guard.js';
import type { SessionService } from './session.service.js';
import { WebAuthController } from './web-auth.controller.js';
import type { WebAuthService } from './web-auth.service.js';

/**
 * The customer web route declarations and cookie contract (T8.02), mirroring
 * the console controller test: audience, guards, status and rate limits per
 * handler, and tokens in cookies scoped to the web auth routes — never in
 * the body.
 */

type Handler = (...args: never[]) => unknown;

function handler(name: keyof WebAuthController): Handler {
  return WebAuthController.prototype[name] as Handler;
}

function metadata(key: string, name: keyof WebAuthController): unknown {
  return Reflect.getMetadata(key, handler(name));
}

describe('WebAuthController declarations', () => {
  it.each([
    ['verifyOtp', ['public'], 200],
    ['refresh', ['public'], 200],
    ['logout', ['customer'], 204],
  ] as const)('%s is %j with HTTP %i', (name, roles, httpCode) => {
    expect(metadata(API_ROLES_METADATA, name)).toEqual(roles);
    expect(metadata(HTTP_CODE_METADATA, name)).toBe(httpCode);
  });

  it('guards logout with CSRF only; verify and refresh are exempt by design', () => {
    expect(metadata(GUARDS_METADATA, 'logout')).toEqual([CsrfGuard]);
    expect(metadata(GUARDS_METADATA, 'verifyOtp')).toBeUndefined();
    expect(metadata(GUARDS_METADATA, 'refresh')).toBeUndefined();
  });

  it('shares the mobile/console rate-limit buckets', () => {
    expect(metadata(RATE_LIMIT_METADATA, 'verifyOtp')).toEqual(RATE_LIMITS.otpVerify);
    expect(metadata(RATE_LIMIT_METADATA, 'refresh')).toEqual(RATE_LIMITS.refresh);
  });
});

describe('WebAuthController cookie behaviour', () => {
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    role: 'customer' as const,
    fullName: 'Test Customer',
    phone: '+977********678',
    preferredLanguage: 'ne' as const,
    status: 'active' as const,
  };
  const session = {
    pair: { accessToken: 'access.token', refreshToken: 'refresh-token', expiresIn: 900 },
    user,
  };

  function build(service: Partial<WebAuthService>) {
    const sessions = { refreshTokenTtlSeconds: 2_592_000 } as unknown as SessionService;
    const config = { COOKIE_DOMAIN: undefined, COOKIE_SECURE: true } as unknown as AppConfig;
    return new WebAuthController(service as WebAuthService, sessions, config);
  }

  function response() {
    const headers = new Map<string, unknown>();
    return {
      headers,
      setHeader: vi.fn((name: string, value: unknown) => headers.set(name, value)),
    };
  }

  const request = { ip: '203.0.113.9', socket: {}, headers: {} } as never;

  it('puts tokens in httpOnly cookies scoped to the web routes, never in the body', async () => {
    const controller = build({ verifyOtp: vi.fn(async () => session) });
    const res = response();
    const body = await controller.verifyOtp(
      { phone: '+9779812345678', purpose: 'login', code: '123456' },
      request,
      res as never,
    );

    expect(body).toEqual({ user, expiresIn: 900 });
    expect(JSON.stringify(body)).not.toContain('access.token');
    expect(JSON.stringify(body)).not.toContain('refresh-token');

    const cookies = res.headers.get('Set-Cookie') as string[];
    expect(cookies).toHaveLength(3);
    const joined = cookies.join('\n');
    expect(joined).toContain('et_at=access.token');
    expect(joined).toContain('et_rt=refresh-token');
    expect(joined).toContain('Path=/api/v1/auth/web');
    expect(joined).toContain('et_csrf=');
    for (const cookie of cookies) {
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Secure');
    }
    const csrf = cookies.find((c) => c.startsWith('et_csrf='));
    expect(csrf).not.toContain('HttpOnly');
  });

  it('reads the refresh token from the et_rt cookie only', async () => {
    const refresh = vi.fn(async () => session);
    const controller = build({ refresh });
    const res = response();
    await controller.refresh(
      {},
      {
        ip: '203.0.113.9',
        socket: {},
        headers: { cookie: 'et_at=access.token; et_rt=cookie-refresh' },
      } as never,
      res as never,
    );
    expect(refresh).toHaveBeenCalledWith('cookie-refresh', { ip: '203.0.113.9' });
  });

  it('clears all three cookies on logout, refresh at the web path', async () => {
    const controller = build({ logout: vi.fn(async () => undefined) });
    const res = response();
    await controller.logout(
      {},
      {
        ...(request as object),
        user: { id: user.id, role: 'customer', sessionId: 'f' },
      } as never,
      res as never,
    );
    const cleared = res.headers.get('Set-Cookie') as string[];
    expect(cleared).toHaveLength(3);
    for (const cookie of cleared) expect(cookie).toContain('Max-Age=0');
    expect(cleared.find((c) => c.startsWith('et_rt='))).toContain('Path=/api/v1/auth/web');
  });
});
