import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CsrfGuard, isUnsafeMethod } from './csrf.guard.js';

/**
 * The CSRF double-submit rule, scoped to exactly the requests that can be
 * forged: unsafe methods authenticated by cookie. Everything else — bearer
 * callers, safe methods, unauthenticated routes — must pass untouched, or
 * the guard breaks clients it was never meant to constrain.
 */

function contextFor(request: {
  method?: string;
  headers?: Record<string, string | undefined>;
  user?: { authMethod?: 'bearer' | 'cookie' };
}) {
  const full = { method: 'POST', headers: {}, ...request };
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => full }),
  } as unknown as ExecutionContext;
}

const guard = new CsrfGuard();
const cookieUser = { authMethod: 'cookie' as const };

describe('CsrfGuard', () => {
  it('allows a cookie-authenticated POST with a matching header', () => {
    const context = contextFor({
      user: cookieUser,
      headers: { cookie: 'et_at=t; et_csrf=csrf-value', 'x-csrf-token': 'csrf-value' },
    });
    expect(guard.canActivate(context)).toBe(true);
  });

  it.each([
    ['no header', { cookie: 'et_at=t; et_csrf=csrf-value' }],
    ['wrong header', { cookie: 'et_at=t; et_csrf=csrf-value', 'x-csrf-token': 'other-value' }],
    ['no csrf cookie', { cookie: 'et_at=t', 'x-csrf-token': 'csrf-value' }],
    ['neither', { cookie: 'et_at=t' }],
  ])('refuses a cookie-authenticated POST with %s as 403 CSRF_INVALID', (_label, headers) => {
    const context = contextFor({ user: cookieUser, headers });
    expect(() => guard.canActivate(context)).toThrowError(
      expect.objectContaining({ code: 'CSRF_INVALID', statusCode: 403 }),
    );
  });

  it('does not constrain bearer-authenticated requests', () => {
    const context = contextFor({
      user: { authMethod: 'bearer' },
      headers: { cookie: 'et_csrf=csrf-value' },
    });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('does not constrain safe methods or unauthenticated requests', () => {
    expect(guard.canActivate(contextFor({ method: 'GET', user: cookieUser, headers: {} }))).toBe(
      true,
    );
    expect(guard.canActivate(contextFor({ headers: {} }))).toBe(true);
  });

  it.each(['PATCH', 'PUT', 'DELETE'])('applies to %s as well as POST', (method) => {
    const context = contextFor({
      method,
      user: cookieUser,
      headers: { cookie: 'et_at=t; et_csrf=csrf-value' },
    });
    expect(() => guard.canActivate(context)).toThrowError(
      expect.objectContaining({ code: 'CSRF_INVALID' }),
    );
  });
});

describe('isUnsafeMethod', () => {
  it.each([
    ['POST', true],
    ['PATCH', true],
    ['PUT', true],
    ['DELETE', true],
    ['GET', false],
    ['HEAD', false],
    ['OPTIONS', false],
    [undefined, false],
  ])('%s -> %s', (method, expected) => {
    expect(isUnsafeMethod(method)).toBe(expected);
  });
});
