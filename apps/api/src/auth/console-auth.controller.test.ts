import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import {
  API_ROLES_METADATA,
  OPTIONAL_AUTH_METADATA,
} from '../common/decorators/api-roles.decorator.js';
import { RATE_LIMIT_METADATA } from '../common/decorators/rate-limit.decorator.js';
import { CsrfGuard } from '../common/guards/csrf.guard.js';
import { ConsoleAuthController } from './console-auth.controller.js';
import type { ConsoleAuthService } from './console-auth.service.js';
import type { SessionService } from './session.service.js';

/**
 * The route declarations and the cookie contract.
 *
 * `@Public`/`@Roles` set the single `@ApiRoles` metadata that is the source
 * of the document's `x-roles` and of what the global guards enforce
 * (T2.14); the drift test compares document against declaration but cannot
 * tell whether the declared audience is the intended one. This file pins
 * audience, guards and status per handler, and
 * the one controller decision that matters: tokens go in cookies, never in
 * the body, and MFA answers set no cookies at all.
 */

type Handler = (...args: never[]) => unknown;

function handler(name: keyof ConsoleAuthController): Handler {
  return ConsoleAuthController.prototype[name] as Handler;
}

function metadata(key: string, name: keyof ConsoleAuthController): unknown {
  return Reflect.getMetadata(key, handler(name));
}

const CONSOLE = ['admin', 'store_owner', 'store_staff'];

describe('ConsoleAuthController declarations', () => {
  it.each([
    ['register', ['public'], 200],
    ['login', ['public'], 200],
    ['loginTotp', ['public'], 200],
    ['enrollStart', CONSOLE, 200],
    ['enrollConfirm', CONSOLE, 200],
    ['refresh', ['public'], 200],
    ['logout', CONSOLE, 204],
    ['passwordReset', ['public'], 204],
    ['passwordChange', CONSOLE, 204],
  ] as const)('%s is %j with HTTP %i', (name, roles, httpCode) => {
    expect(metadata(API_ROLES_METADATA, name)).toEqual(roles);
    expect(metadata(HTTP_CODE_METADATA, name)).toBe(httpCode);
  });

  it('guards cookie-session routes with CSRF only; auth is the global chain', () => {
    // T2.14: JwtAuthGuard/RolesGuard are global and read the audience
    // pinned above, so the only route guard left is CsrfGuard, which runs
    // after them and reads the authMethod they attach. Enrollment is
    // @OptionalAuth() — session or enroll token — pinned below so it
    // cannot silently become either public or session-only.
    expect(metadata(GUARDS_METADATA, 'logout')).toEqual([CsrfGuard]);
    expect(metadata(GUARDS_METADATA, 'passwordChange')).toEqual([CsrfGuard]);
    expect(metadata(GUARDS_METADATA, 'enrollStart')).toEqual([CsrfGuard]);
    expect(metadata(GUARDS_METADATA, 'enrollConfirm')).toEqual([CsrfGuard]);
    expect(metadata(OPTIONAL_AUTH_METADATA, 'enrollStart')).toBe(true);
    expect(metadata(OPTIONAL_AUTH_METADATA, 'enrollConfirm')).toBe(true);
    for (const name of [
      'register',
      'login',
      'loginTotp',
      'refresh',
      'logout',
      'passwordReset',
      'passwordChange',
    ] as const) {
      expect(metadata(OPTIONAL_AUTH_METADATA, name)).toBeUndefined();
    }
    // Login/register/refresh/reset are CSRF-exempt by design (no session
    // cookie to forge with); pinning that here makes adding a guard a
    // deliberate, reviewed change.
    for (const name of ['register', 'login', 'loginTotp', 'refresh', 'passwordReset'] as const) {
      expect(metadata(GUARDS_METADATA, name)).toBeUndefined();
    }
  });

  it('limits refresh per IP per §7.5 (login/MFA/reset limits live in the service)', () => {
    expect(metadata(RATE_LIMIT_METADATA, 'refresh')).toEqual(RATE_LIMITS.refresh);
    expect(RATE_LIMITS.consoleLoginIp).toEqual({
      bucket: 'consoleLoginIp',
      key: 'ip',
      limit: 20,
      windowSeconds: 900,
      failClosed: true,
    });
    expect(RATE_LIMITS.consoleLoginIdentifier).toEqual({
      bucket: 'consoleLoginIdentifier',
      key: 'identifier',
      limit: 10,
      windowSeconds: 900,
      failClosed: true,
    });
    expect(RATE_LIMITS.consoleTotp).toEqual({
      bucket: 'consoleTotp',
      key: 'user',
      limit: 5,
      windowSeconds: 300,
      failClosed: true,
    });
    expect(RATE_LIMITS.passwordReset).toEqual({
      bucket: 'passwordReset',
      key: 'phone',
      limit: 5,
      windowSeconds: 3600,
      failClosed: true,
    });
  });
});

describe('ConsoleAuthController cookie behaviour', () => {
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    role: 'store_owner' as const,
    fullName: 'Test Owner',
    phone: '+977********678',
    email: 'owner@shop.example',
    preferredLanguage: 'ne' as const,
    status: 'active' as const,
  };
  const session = {
    pair: { accessToken: 'access.token', refreshToken: 'refresh-token', expiresIn: 900 },
    user,
  };

  function build(service: Partial<ConsoleAuthService>) {
    const sessions = { refreshTokenTtlSeconds: 2_592_000 } as unknown as SessionService;
    const config = { COOKIE_DOMAIN: undefined, COOKIE_SECURE: true } as unknown as AppConfig;
    return new ConsoleAuthController(service as ConsoleAuthService, sessions, config);
  }

  function response() {
    const headers = new Map<string, unknown>();
    return {
      headers,
      setHeader: vi.fn((name: string, value: unknown) => headers.set(name, value)),
    };
  }

  const request = { ip: '203.0.113.9', socket: {}, headers: {} } as never;

  it('puts tokens in httpOnly cookies and never in the login body', async () => {
    const controller = build({
      login: vi.fn(async () => ({ kind: 'session' as const, ...session })),
    });
    const res = response();
    const body = await controller.login(
      { identifier: '+9779812345678', password: 'x' },
      request,
      res as never,
    );

    expect(body).toEqual({ user, expiresIn: 900 });
    expect(JSON.stringify(body)).not.toContain('access.token');
    expect(JSON.stringify(body)).not.toContain('refresh-token');

    const cookies = res.headers.get('Set-Cookie') as string[];
    expect(cookies).toHaveLength(3);
    expect(cookies.join('\n')).toContain('et_at=access.token');
    expect(cookies.join('\n')).toContain('et_rt=refresh-token');
    expect(cookies.join('\n')).toContain('et_csrf=');
  });

  it('sets no cookies on an MFA-required login answer', async () => {
    const controller = build({
      login: vi.fn(async () => ({ kind: 'mfa_required' as const, mfaToken: 'mfa-token' })),
    });
    const res = response();
    const body = await controller.login(
      { identifier: '+9779812345678', password: 'x' },
      request,
      res as never,
    );
    expect(body).toEqual({ mfaRequired: true, mfaToken: 'mfa-token' });
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('clears all three cookies on logout and password reset', async () => {
    const controller = build({
      logout: vi.fn(async () => undefined),
      passwordReset: vi.fn(async () => undefined),
    });

    const logoutRes = response();
    await controller.logout(
      {},
      {
        ...(request as object),
        user: { id: user.id, role: 'store_owner', sessionId: 'f' },
      } as never,
      logoutRes as never,
    );
    const cleared = logoutRes.headers.get('Set-Cookie') as string[];
    expect(cleared).toHaveLength(3);
    for (const cookie of cleared) expect(cookie).toContain('Max-Age=0');

    const resetRes = response();
    await controller.passwordReset(
      { phone: '+9779812345678', code: '123456', newPassword: 'a-new-strong-password' },
      request,
      resetRes as never,
    );
    expect(resetRes.headers.get('Set-Cookie')).toHaveLength(3);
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
});
