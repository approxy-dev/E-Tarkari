import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../../auth/session.service.js';
import type { TokenService } from '../../auth/token.service.js';
import { AppError } from '../errors/app-error.js';
import { BearerAuthGuard, OptionalBearerAuthGuard, bearerToken } from './bearer-auth.guard.js';

/**
 * The minimal authentication behind the logout routes.
 *
 * What must hold: every malformed, unverifiable or revoked credential is the
 * same 401, and a verified, non-denied token attaches exactly the identity
 * the token claims — never anything from the request body.
 */

function contextFor(headers: Record<string, string | undefined>) {
  const request: { headers: Record<string, string | undefined>; user?: unknown } = { headers };
  const context = {
    getType: () => 'http',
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
  const guard = new BearerAuthGuard(
    { verify } as unknown as TokenService,
    { isDenied } as unknown as SessionService,
  );
  const optionalGuard = new OptionalBearerAuthGuard(
    { verify } as unknown as TokenService,
    { isDenied } as unknown as SessionService,
  );
  return { guard, optionalGuard, verify, isDenied };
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

  it.each([
    undefined,
    '',
    'abc.def.ghi',
    'Bearer',
    'Bearer ',
    'Bearer one two',
    'Basic abc',
    'Bearer\tabc def',
  ])('rejects %j', (header) => {
    expect(bearerToken(header)).toBeNull();
  });

  it('rejects a repeated header', () => {
    expect(bearerToken(['Bearer abc', 'Bearer def'] as unknown as string)).toBeNull();
  });
});

describe('BearerAuthGuard', () => {
  it('attaches the verified identity and allows the request', async () => {
    const { guard, isDenied } = build();
    const { context, request } = contextFor({ authorization: 'Bearer good.token' });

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
      const { context } = contextFor({ authorization });
      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });
      expect(verify).not.toHaveBeenCalled();
    },
  );

  it('refuses an unverifiable token with the same 401', async () => {
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor({ authorization: 'Bearer forged.token' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(request.user).toBeUndefined();
  });

  it('refuses a deny-listed session, so logout takes effect immediately', async () => {
    const { guard } = build({ denied: true });
    const { context, request } = contextFor({ authorization: 'Bearer revoked.token' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      statusCode: 401,
    });
    expect(request.user).toBeUndefined();
  });
});

describe('BearerAuthGuard cookie authentication (T2.13)', () => {
  it('accepts the et_at cookie and records the cookie auth method', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor({ cookie: 'theme=dark; et_at=cookie.token' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('cookie.token');
    expect(request.user).toMatchObject({ id: 'user-1', authMethod: 'cookie' });
  });

  it('prefers the authorization header when both are present', async () => {
    const { guard, verify } = build();
    const { context, request } = contextFor({
      authorization: 'Bearer ' + 'header.token',
      cookie: 'et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('header.token');
    expect(request.user).toMatchObject({ authMethod: 'bearer' });
  });

  it('does not rescue a bad header token with a good cookie', async () => {
    const { guard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context, request } = contextFor({
      authorization: 'Bearer ' + 'header.token',
      cookie: 'et_at=cookie.token',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(request.user).toBeUndefined();
  });

  it('refuses a deny-listed cookie session', async () => {
    const { guard } = build({ denied: true });
    const { context } = contextFor({ cookie: 'et_at=cookie.token' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('OptionalBearerAuthGuard (enrollment routes)', () => {
  it('allows a request with no credential through unauthenticated', async () => {
    const { optionalGuard, verify } = build();
    const { context, request } = contextFor({});

    await expect(optionalGuard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });

  it('attaches the identity when a cookie is presented', async () => {
    const { optionalGuard } = build();
    const { context, request } = contextFor({ cookie: 'et_at=cookie.token' });

    await expect(optionalGuard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toMatchObject({ id: 'user-1', authMethod: 'cookie' });
  });

  it('still refuses a presented-but-invalid token', async () => {
    const { optionalGuard } = build({ verifyError: new AppError('UNAUTHORIZED') });
    const { context } = contextFor({ authorization: 'Bearer ' + 'bad.token' });
    await expect(optionalGuard.canActivate(context)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});
