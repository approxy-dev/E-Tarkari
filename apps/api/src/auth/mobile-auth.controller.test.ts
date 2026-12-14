import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { API_ROLES_METADATA } from '../common/decorators/api-roles.decorator.js';
import { RATE_LIMIT_METADATA } from '../common/decorators/rate-limit.decorator.js';
import { MobileAuthController } from './mobile-auth.controller.js';
import type { MobileAuthService } from './mobile-auth.service.js';

/**
 * The route declarations themselves.
 *
 * `@Public`/`@AnyRole` set the single `@ApiRoles` metadata that is the
 * source of the document's `x-roles` and of what the global guards enforce
 * (T2.14), and the drift test compares document against declaration — but
 * it cannot tell whether the *declared* audience is the intended one. A
 * logout route accidentally declared `public` would pass the drift check
 * with a matching document and no authentication. This file pins the
 * intended audience and rate limit per handler.
 */

type Handler = (...args: never[]) => unknown;

function handler(name: keyof MobileAuthController): Handler {
  return MobileAuthController.prototype[name] as Handler;
}

function metadata(key: string, name: keyof MobileAuthController): unknown {
  return Reflect.getMetadata(key, handler(name));
}

describe('MobileAuthController declarations', () => {
  it.each([
    ['requestOtp', ['public'], 200],
    ['verifyOtp', ['public'], 200],
    ['refresh', ['public'], 200],
    ['logout', ['any'], 204],
    ['logoutAll', ['any'], 204],
  ] as const)('%s is %j with HTTP %i', (name, roles, httpCode) => {
    expect(metadata(API_ROLES_METADATA, name)).toEqual(roles);
    expect(metadata(HTTP_CODE_METADATA, name)).toBe(httpCode);
  });

  it('limits verify per phone and refresh per IP, per §7.5', () => {
    expect(metadata(RATE_LIMIT_METADATA, 'verifyOtp')).toEqual(RATE_LIMITS.otpVerify);
    expect(RATE_LIMITS.otpVerify).toEqual({
      bucket: 'otpVerify',
      key: 'phone',
      limit: 10,
      windowSeconds: 900,
      failClosed: true,
    });
    expect(metadata(RATE_LIMIT_METADATA, 'refresh')).toEqual(RATE_LIMITS.refresh);
    expect(RATE_LIMITS.refresh).toEqual({
      bucket: 'refresh',
      key: 'ip',
      limit: 60,
      windowSeconds: 60,
    });
  });

  it('declares no route guards: authentication is the global guard chain', () => {
    // T2.14: JwtAuthGuard/RolesGuard are global and read the audience
    // pinned above. A route guard reappearing here would be a second,
    // drifting enforcement of the same decision.
    for (const name of ['requestOtp', 'verifyOtp', 'refresh', 'logout', 'logoutAll'] as const) {
      expect(metadata(GUARDS_METADATA, name)).toBeUndefined();
    }
  });

  it('delegates with the client IP from the request', async () => {
    const service = {
      requestOtp: vi.fn(async () => ({ ok: true, resendAfterSeconds: 60 })),
      logout: vi.fn(async () => undefined),
    } as unknown as MobileAuthService;
    const controller = new MobileAuthController(service);
    const request = { ip: '203.0.113.20', socket: {} } as never;

    await controller.requestOtp({ phone: '+9779812345678', purpose: 'login' }, request);
    expect(service.requestOtp).toHaveBeenCalledWith(
      { phone: '+9779812345678', purpose: 'login' },
      { ip: '203.0.113.20' },
    );

    const caller = { id: 'user-1', role: 'customer' as const, sessionId: 'family-1' };
    await controller.logout(caller, { pushToken: 'push-abc' }, request);
    expect(service.logout).toHaveBeenCalledWith(
      caller,
      { pushToken: 'push-abc' },
      { ip: '203.0.113.20' },
    );
  });
});
