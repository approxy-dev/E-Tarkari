import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../../auth/session.service.js';
import type { TokenService } from '../../auth/token.service.js';
import { OptionalAuth } from '../decorators/api-roles.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { AnyRole, Roles } from '../decorators/roles.decorator.js';
import { AppError } from '../errors/app-error.js';
import { JwtAuthGuard, bearerToken } from './jwt-auth.guard.js';

/**
 * The global authentication guard (T2.14), including every case the
 * route-level `BearerAuthGuard`/`OptionalBearerAuthGuard` tests pinned
 * before it: malformed, unverifiable and deny-listed credentials are the
 * same 401, header beats cookie, a bad header is not rescued by a cookie,
 * and a presented-but-invalid optional credential still refuses.
 *
 * The new behaviour is the audience handling: `@Public()` skips
 * authentication entirely, an undeclared route requires it (deny by
 * default), and `@OptionalAuth()` allows absence but not invalidity.
 * Real decorators on real classes with a real `Reflector`, so the
 * metadata the guard reads is the metadata production routes set.
 */

class AnyController {
  @AnyRole()
  handler(): void {}
}

class PublicController {
  @Public()
  handler(): void {}
}

class OptionalController {
  @Roles('admin', 'store_owner', 'store_staff')
  @OptionalAuth()
  handler(): void {}
}

class PublicOptionalController {
  @Public()
  @OptionalAuth()
  handler(): void {}
}

class UndeclaredController {
  handler(): void {}
}

@Public()
class ClassPublicController {
  handler(): void {}
}

type ControllerClass = typeof AnyController;

function contextFor(controller: ControllerClass, headers: Record<string, string | undefined>) {
  const request: { headers: Record<string, string | undefined>; user?: unknown } = { headers };
  const context = {
    getType: () => 'http',
    getHandler: () => controller.prototype.handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

function build(options: { denied?: boolean; verifyError?: unknown } = {}) {
  const verify = vi.fn(async () => {
    if (options.verifyError) throw options.verifyError;
    return {
      userId: 'user-1',
      role: 'rider' as const,
      sessionId: 'family-1',
      jti: 'token-1',
      issuedAt: new Date(),
      expiresAt: new Date(),
    };
  });
  const isDenied = vi.fn(async () => options.denied ?? false);
  const guard = new JwtAuthGuard(
    new Reflector(),
    { verify } as unknown as TokenService,
    { isDenied } as unknown as SessionService,
  );
  return { guard, verify, isDenied };
}

describe('bearerToken', () => {
  it.each([
    ['Bearer abc.def.ghi', 'abc.def.ghi'],
    ['bearer abc', 'abc'],
    ['BEARER  abc', 'abc'],
    ['  Bearer abc  ', 'abc'],
  ])('accepts %j', (header, expected) => {
    expect(bearerToken(header)).toBe(expected);
  });

  it.each([undefined, '', 'abc.def.ghi', 'Bearer', 'Bearer ', 'Bearer abc two', 'Basic abc'])(
    'rejects %j',
    (header) => {
      expect(bearerToken(header)).toBeNull();
    },
  );

  it('rejects a repeated header', () => {
    expect(bearerToken(['Bearer abc', 'Bearer def'] as unknown as string)).toBeNull();
  });
});

describe('JwtAuthGuard on an authenticated route', () => {
  it('attaches the verified identity and allows the request', async () => {
    const { guard, isDenied } = build();
    const { context, request } = contextFor(AnyController, {
      authorization: 'Bearer good.token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: 'user-1',
      role: 'rider',
      sessionId: 'family-1',
      authMethod: 'bearer',
    });
    expect(isDenied).toHaveBeenCalledWith('user-1', 'family-1');
  });

  it.each([undefined, '', 'good.token', 'Basic good.token'])(
    'refuses a missing or malformed header (%j) with 401',
    async (authorization) => {
      const { guard, verify } = build();
      const { context } = contextFor(AnyController, { authorization });
      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });
      expect(verify).not.toHaveBeenCalled();
    },
  );

  it('refuses an unverifiable token with the same 401', async () => {
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor(AnyController, {
      authorization: 'Bearer bad.token',
    });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(request.user).toBeUndefined();
  });

  it('refuses a deny-listed session, so logout takes effect immediately', async () => {
    const { guard } = build({ denied: true });
    const { context, request } = contextFor(AnyController, {
      authorization: 'Bearer good.token',
    });
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      statusCode: 401,
    });
    expect(request.user).toBeUndefined();
  });

  it('accepts the et_at cookie and records the cookie auth method', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor(AnyController, {
      cookie: 'theme=dark; et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('cookie.token');
    expect(request.user).toMatchObject({ id: 'user-1', authMethod: 'cookie' });
  });

  it('prefers the authorization header when both are present', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor(AnyController, {
      authorization: 'Bearer header.token',
      cookie: 'et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('header.token');
    expect(request.user).toMatchObject({ authMethod: 'bearer' });
  });

  it('does not rescue a bad header token with a good cookie', async () => {
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor(AnyController, {
      authorization: 'Bearer bad.token',
      cookie: 'et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(request.user).toBeUndefined();
  });

  it('refuses a deny-listed cookie session', async () => {
    const { guard } = build({ denied: true });
    const { context } = contextFor(AnyController, { cookie: 'et_at=cookie.token' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('JwtAuthGuard deny-by-default and public routes', () => {
  it('requires authentication on a route with no declaration at all', async () => {
    const { guard } = build();
    const { context } = contextFor(UndeclaredController, {});
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      statusCode: 401,
    });
  });

  it('authenticates a token on an undeclared route (RolesGuard then refuses it)', async () => {
    const { guard } = build();
    const { context, request } = contextFor(UndeclaredController, {
      authorization: 'Bearer good.token',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toMatchObject({ id: 'user-1' });
  });

  it('lets a public route through with no credential', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor(PublicController, {});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });

  it('ignores a presented credential on a public route, even a bad one', async () => {
    // Clients that attach a token to every request must not break on
    // public routes when that token goes stale.
    const { guard, verify } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor(PublicController, {
      authorization: 'Bearer stale.token',
      cookie: 'et_at=stale.cookie',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });

  it('attaches a presented credential on a public + optional-auth route (T3.06)', async () => {
    const { guard } = build();
    const { context, request } = contextFor(PublicOptionalController, {
      authorization: 'Bearer good.token',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toMatchObject({ id: 'user-1', authMethod: 'bearer' });
  });

  it('admits anonymous on a public + optional-auth route without verifying', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor(PublicOptionalController, {});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses a presented-but-invalid credential on a public + optional-auth route', async () => {
    // No silent downgrade to the anonymous view: the caller believed
    // they were signed in (e.g. an owner expecting inactive products).
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor(PublicOptionalController, {
      authorization: 'Bearer stale.token',
    });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(request.user).toBeUndefined();
  });

  it('honours a class-level @Public()', async () => {
    const { guard } = build();
    const { context } = contextFor(ClassPublicController, {});
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});

describe('JwtAuthGuard on an @OptionalAuth() route (enrollment)', () => {
  it('allows a request with no credential through unauthenticated', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor(OptionalController, {});

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });

  it('attaches the identity when a cookie is presented', async () => {
    const { guard } = build();
    const { context, request } = contextFor(OptionalController, {
      cookie: 'et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toMatchObject({ id: 'user-1', authMethod: 'cookie' });
  });

  it('still refuses a presented-but-invalid token', async () => {
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context } = contextFor(OptionalController, {
      authorization: 'Bearer bad.token',
    });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('still refuses a presented-but-denied session', async () => {
    const { guard } = build({ denied: true });
    const { context } = contextFor(OptionalController, { cookie: 'et_at=cookie.token' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('JwtAuthGuard outside HTTP', () => {
  it('refuses a non-HTTP context rather than waving it through', async () => {
    const { guard } = build();
    const context = { getType: () => 'rpc' } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).resolves.toBe(false);
  });
});
