import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import type { MobileAuthRepository, MobileUserRow } from './mobile-auth.repository.js';
import { WEB_OTP_SURFACE, type MobileAuthService } from './mobile-auth.service.js';
import type { SessionService } from './session.service.js';
import type { TokenService } from './token.service.js';
import { WebAuthService } from './web-auth.service.js';

/**
 * The web surface's own decisions (T8.02), against fakes. The OTP exchange
 * itself is the shared service's and is proved there and in the e2e; here:
 * signup is forced to customer, refresh is bound to the customer audience,
 * logout refuses non-customers, and the body user is masked/narrowed.
 */

const CTX = { ip: '203.0.113.9' };
const USER_ID = '11111111-1111-4111-8111-111111111111';

function build(options: { row?: MobileUserRow | null; role?: string } = {}) {
  const verifyOtp = vi.fn(async () => ({
    accessToken: 'access.token',
    refreshToken: 'refresh-token',
    expiresIn: 900,
    user: {
      id: USER_ID,
      role: options.role ?? 'customer',
      fullName: 'Test Customer',
      phone: '+977********678',
      email: 'user@example.com',
      preferredLanguage: 'ne' as const,
      status: 'active' as const,
    },
  }));
  const otpAuth = { verifyOtp } as unknown as MobileAuthService;

  const rotate = vi.fn(async () => ({
    accessToken: 'access.token.2',
    refreshToken: 'refresh-token-2',
    expiresIn: 900,
  }));
  const revokeSessionForUser = vi.fn(async () => undefined);
  const sessions = { rotate, revokeSessionForUser } as unknown as SessionService;

  const tokens = {
    verify: vi.fn(async () => ({ userId: USER_ID, role: 'customer', sessionId: 'family-1' })),
  } as unknown as TokenService;

  const row: MobileUserRow = {
    id: USER_ID,
    phone: '+9779812345678',
    email: 'user@example.com',
    full_name: 'Test Customer',
    role: 'customer',
    status: 'active',
    preferred_language: 'ne',
  };
  const repo = {
    findById: vi.fn(async () => (options.row === undefined ? row : options.row)),
  } as unknown as MobileAuthRepository;

  return {
    service: new WebAuthService(otpAuth, sessions, tokens, repo),
    verifyOtp,
    rotate,
    revokeSessionForUser,
  };
}

describe('WebAuthService verify', () => {
  it('forces signup role to customer and runs on the web surface', async () => {
    const fakes = build();
    const result = await fakes.service.verifyOtp(
      {
        phone: '+9779812345678',
        purpose: 'signup',
        code: '123456',
        fullName: 'Test Customer',
        preferredLanguage: 'en',
      },
      CTX,
    );
    expect(fakes.verifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'signup', role: 'customer' }),
      CTX,
      WEB_OTP_SURFACE,
    );
    expect(result.pair).toEqual({
      accessToken: 'access.token',
      refreshToken: 'refresh-token',
      expiresIn: 900,
    });
    expect(result.user).toMatchObject({ role: 'customer', phone: '+977********678' });
  });

  it('passes the email identifier + phone through (signup, no name needed)', async () => {
    const fakes = build();
    await fakes.service.verifyOtp(
      {
        identifier: 'user@example.com',
        phone: '+9779812345678',
        purpose: 'signup',
        code: '123456',
      },
      CTX,
    );
    expect(fakes.verifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'user@example.com',
        purpose: 'signup',
        role: 'customer',
        fullName: undefined,
      }),
      CTX,
      WEB_OTP_SURFACE,
    );
  });

  it('sends no role on login', async () => {
    const fakes = build();
    await fakes.service.verifyOtp(
      { phone: '+9779812345678', purpose: 'login', code: '123456' },
      CTX,
    );
    expect(fakes.verifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'login', role: undefined }),
      CTX,
      WEB_OTP_SURFACE,
    );
  });

  it('refuses to shape a session body for a non-customer (surface wiring guard)', async () => {
    const fakes = build({ role: 'rider' });
    await expect(
      fakes.service.verifyOtp({ phone: '+9779812345678', purpose: 'login', code: '123456' }, CTX),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });
});

describe('WebAuthService refresh', () => {
  it('rotates bound to the customer audience and masks the read-back phone', async () => {
    const fakes = build();
    const result = await fakes.service.refresh('refresh-token', CTX);
    expect(fakes.rotate).toHaveBeenCalledWith(
      'refresh-token',
      { client: 'web', ip: CTX.ip },
      { roles: ['customer'] },
    );
    expect(result.user.phone).toBe('+977********678');
    expect(JSON.stringify(result.user)).not.toContain('9812345678');
  });

  it('answers REFRESH_INVALID without touching the session service when no cookie', async () => {
    const fakes = build();
    await expect(fakes.service.refresh(null, CTX)).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
    });
    expect(fakes.rotate).not.toHaveBeenCalled();
  });

  it('answers ACCOUNT_UNAVAILABLE when the account vanished after rotation', async () => {
    const fakes = build({ row: null });
    await expect(fakes.service.refresh('refresh-token', CTX)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
  });
});

describe('WebAuthService logout', () => {
  const caller = {
    id: USER_ID,
    role: 'customer',
    sessionId: 'family-1',
  } as AuthenticatedUser;

  it('revokes the caller session family as a web client', async () => {
    const fakes = build();
    await fakes.service.logout(caller, CTX);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledWith(USER_ID, 'family-1', {
      client: 'web',
      ip: CTX.ip,
    });
  });

  it('refuses a non-customer caller', async () => {
    const fakes = build();
    await expect(
      fakes.service.logout({ ...caller, role: 'store_owner' }, CTX),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(fakes.revokeSessionForUser).not.toHaveBeenCalled();
  });
});
