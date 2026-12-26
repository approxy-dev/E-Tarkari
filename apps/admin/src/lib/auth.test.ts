import { describe, expect, it, vi } from 'vitest';
import {
  bootstrapSession,
  classifyLoginResponse,
  csrfTokenFromCookie,
  fieldErrorKey,
  guardRedirect,
  isConsoleRole,
  loginPath,
  normalizeCodeInput,
  normalizePhoneInput,
  recoveryCodesFile,
  sanitizeNext,
  shouldRebootstrapOnReconnect,
  type SessionUser,
} from './auth';

const user: SessionUser = {
  id: '00000000-0000-4000-8000-000000000001',
  role: 'store_owner',
  fullName: 'Owner',
  phone: '+9779812345678',
  email: null,
  preferredLanguage: 'en',
  status: 'active',
  phoneVerified: true,
};

describe('csrfTokenFromCookie', () => {
  it('reads et_csrf among other cookies and decodes it', () => {
    expect(csrfTokenFromCookie('et_at=x; et_csrf=abc%3D; other=y')).toBe('abc=');
  });
  it('returns null when absent or empty', () => {
    expect(csrfTokenFromCookie('et_at=x')).toBeNull();
    expect(csrfTokenFromCookie('et_csrf=')).toBeNull();
    expect(csrfTokenFromCookie('')).toBeNull();
  });
});

describe('sanitizeNext', () => {
  it('keeps same-site console paths with query', () => {
    expect(sanitizeNext('/orders?status=pending')).toBe('/orders?status=pending');
    expect(sanitizeNext('/settlements')).toBe('/settlements');
  });
  it('rejects open redirects and auth loops', () => {
    for (const bad of [
      '//evil.com',
      '/\\evil.com',
      'https://evil.com',
      '/login',
      '/register',
      '/',
      '',
      null,
      undefined,
    ]) {
      expect(sanitizeNext(bad)).toBe('/dashboard');
    }
    expect(sanitizeNext('/orders\n.evil')).toBe('/dashboard');
  });
  it('loginPath carries the sanitised target', () => {
    expect(loginPath('/orders')).toBe('/login?next=%2Forders');
    expect(loginPath('//evil.com')).toBe('/login?next=%2Fdashboard');
  });
  it('expiry bounce keeps the exact return path and flags expired', () => {
    expect(loginPath('/orders?tab=returns', true)).toBe(
      '/login?next=%2Forders%3Ftab%3Dreturns&expired=1',
    );
    // Even flagged, an open-redirect target is sanitised away.
    expect(loginPath('//evil.com', true)).toBe('/login?next=%2Fdashboard&expired=1');
    expect(sanitizeNext('/login?next=/orders')).toBe('/dashboard');
  });
});

describe('guardRedirect', () => {
  it('only anonymous redirects, carrying the current path', () => {
    expect(guardRedirect('loading', '/orders')).toBeNull();
    expect(guardRedirect('authenticated', '/orders')).toBeNull();
    expect(guardRedirect('anonymous', '/orders')).toBe('/login?next=%2Forders');
    expect(guardRedirect('anonymous', '/orders?tab=returns', true)).toBe(
      '/login?next=%2Forders%3Ftab%3Dreturns&expired=1',
    );
    // Loading/authenticated never bounce, expired flag or not: no loop
    // through the login page itself.
    expect(guardRedirect('loading', '/login', true)).toBeNull();
    expect(guardRedirect('authenticated', '/orders', true)).toBeNull();
  });
});

describe('classifyLoginResponse', () => {
  it('discriminates the three login answers', () => {
    expect(classifyLoginResponse({ user, expiresIn: 900 })).toEqual({
      kind: 'session',
      user,
      expiresIn: 900,
    });
    expect(classifyLoginResponse({ mfaRequired: true, mfaToken: 'm' })).toEqual({
      kind: 'mfa_required',
      mfaToken: 'm',
    });
    expect(classifyLoginResponse({ mfaEnrollmentRequired: true, enrollToken: 'e' })).toEqual({
      kind: 'mfa_enrollment_required',
      enrollToken: 'e',
    });
  });
  it('rejects anything else', () => {
    expect(classifyLoginResponse(null)).toBeNull();
    expect(classifyLoginResponse({ mfaRequired: true })).toBeNull();
    expect(classifyLoginResponse({})).toBeNull();
  });
});

describe('input normalisation', () => {
  it('accepts Nepali spellings and Devanagari digits', () => {
    expect(normalizePhoneInput('9812345678')).toBe('+9779812345678');
    expect(normalizePhoneInput('९८१२३४५६७८')).toBe('+9779812345678');
    expect(normalizePhoneInput('123')).toBeNull();
    expect(normalizeCodeInput('१२३४५६')).toBe('123456');
    expect(normalizeCodeInput('12345')).toBeNull();
  });
});

describe('fieldErrorKey', () => {
  it('maps password policy rules and common fields', () => {
    expect(fieldErrorKey('password', 'password_too_common')).toBe('validation.password.tooCommon');
    expect(fieldErrorKey('newPassword', 'password_contains_phone')).toBe(
      'validation.password.containsPhone',
    );
    expect(fieldErrorKey('phone', 'phone_invalid')).toBe('validation.invalidPhone');
    expect(fieldErrorKey('email', 'invalid')).toBe('console.validation.emailInvalid');
    expect(fieldErrorKey('whatever', 'required')).toBe('validation.requiredField');
    expect(fieldErrorKey('whatever', 'mystery')).toBeNull();
  });
});

describe('bootstrapSession', () => {
  const unauthorized = Object.assign(new Error('no'), { status: 401 });
  const deps = (overrides: Partial<Parameters<typeof bootstrapSession>[0]> = {}) => ({
    fetchProfile: vi.fn(async () => user),
    refreshSession: vi.fn(async () => ({})),
    hasSessionHint: () => true,
    isUnauthorized: (error: unknown) => error === unauthorized,
    ...overrides,
  });

  it('authenticates a console profile', async () => {
    await expect(bootstrapSession(deps())).resolves.toEqual({ status: 'authenticated', user });
  });

  it('flags a customer profile as wrong_role, not a session', async () => {
    const customer = { ...user, role: 'customer' };
    await expect(bootstrapSession(deps({ fetchProfile: async () => customer }))).resolves.toEqual({
      status: 'wrong_role',
      user: customer,
    });
    expect(isConsoleRole('customer')).toBe(false);
    expect(isConsoleRole('admin')).toBe(true);
  });

  it('refreshes once on 401 with a hint, then retries', async () => {
    const fetchProfile = vi.fn().mockRejectedValueOnce(unauthorized).mockResolvedValueOnce(user);
    const refreshSession = vi.fn(async () => ({}));
    await expect(bootstrapSession(deps({ fetchProfile, refreshSession }))).resolves.toEqual({
      status: 'authenticated',
      user,
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('does not refresh without a hint, and clears a dead hint', async () => {
    const refreshSession = vi.fn(async () => ({}));
    await expect(
      bootstrapSession(
        deps({
          fetchProfile: async () => {
            throw unauthorized;
          },
          refreshSession,
          hasSessionHint: () => false,
        }),
      ),
    ).resolves.toEqual({ status: 'anonymous', clearHint: false });
    expect(refreshSession).not.toHaveBeenCalled();

    await expect(
      bootstrapSession(
        deps({
          fetchProfile: async () => {
            throw unauthorized;
          },
          refreshSession: async () => {
            throw unauthorized;
          },
        }),
      ),
    ).resolves.toEqual({ status: 'anonymous', clearHint: true });
  });

  it('keeps the hint on transport failure', async () => {
    await expect(
      bootstrapSession(
        deps({
          fetchProfile: async () => {
            throw new Error('offline');
          },
        }),
      ),
    ).resolves.toEqual({ status: 'anonymous', clearHint: false });
  });
});

describe('recoveryCodesFile', () => {
  it('lists heading then codes', () => {
    expect(recoveryCodesFile(['AAAA-BBBB', 'CCCC-DDDD'], 'Codes')).toBe(
      'Codes\n\nAAAA-BBBB\nCCCC-DDDD\n',
    );
  });
});

describe('shouldRebootstrapOnReconnect (saved session, reopened offline)', () => {
  it('re-bootstraps only an anonymous browser that still holds a session hint', () => {
    // Reopened offline: bootstrap kept the hint, reconnect restores
    // the saved cookie session without a reload or fresh login.
    expect(shouldRebootstrapOnReconnect('anonymous', true)).toBe(true);
    // Never signed in / logged out / expired-and-cleared: no probe.
    expect(shouldRebootstrapOnReconnect('anonymous', false)).toBe(false);
    // Already signed in (or still resolving): nothing to restore.
    expect(shouldRebootstrapOnReconnect('authenticated', true)).toBe(false);
    expect(shouldRebootstrapOnReconnect('loading', true)).toBe(false);
  });
});
