import { describe, expect, it, vi } from 'vitest';
import {
  authFieldTarget,
  authFlowReducer,
  bootstrapSession,
  csrfTokenFromCookie,
  fieldErrorKey,
  guardRedirect,
  initialAuthFlow,
  loginPath,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  sanitizeNext,
  shouldRebootstrapOnReconnect,
  type SessionUser,
} from './auth';

describe('sanitizeNext', () => {
  it('keeps a same-site locale path with query and hash', () => {
    expect(sanitizeNext('/en/checkout?store=abc#pay', 'en')).toBe('/en/checkout?store=abc#pay');
    expect(sanitizeNext('/ne/account', 'ne')).toBe('/ne/account');
  });

  it('rewrites the other locale and prefixes unprefixed paths', () => {
    expect(sanitizeNext('/ne/checkout', 'en')).toBe('/en/checkout');
    expect(sanitizeNext('/checkout', 'ne')).toBe('/ne/checkout');
    expect(sanitizeNext('/', 'ne')).toBe('/ne');
  });

  it('rejects off-site and trick targets to the locale home', () => {
    for (const evil of [
      '//evil.example.com',
      '/\\evil.example.com',
      'https://evil.example.com/en',
      'javascript:alert(1)',
      '',
      '   ',
      '/en/check out',
      '/en/\n/checkout',
      null,
      undefined,
    ]) {
      expect(sanitizeNext(evil, 'en')).toBe('/en');
    }
  });

  it('refuses the login and register pages themselves (redirect loop)', () => {
    expect(sanitizeNext('/en/login', 'en')).toBe('/en');
    expect(sanitizeNext('/ne/login?next=/ne/account', 'ne')).toBe('/ne');
    expect(sanitizeNext('/en/register', 'en')).toBe('/en');
    expect(sanitizeNext('/ne/register?next=/ne/account', 'ne')).toBe('/ne');
  });
});

describe('loginPath / guardRedirect', () => {
  it('carries the sanitised return path', () => {
    expect(loginPath('en', '/en/checkout')).toBe('/en/login?next=%2Fen%2Fcheckout');
    expect(loginPath('ne', '//evil.example.com')).toBe('/ne/login?next=%2Fne');
  });

  it('redirects only anonymous users; loading and authenticated render', () => {
    expect(guardRedirect('anonymous', 'en', '/en/account')).toBe('/en/login?next=%2Fen%2Faccount');
    expect(guardRedirect('loading', 'en', '/en/account')).toBeNull();
    expect(guardRedirect('authenticated', 'en', '/en/account')).toBeNull();
  });
});

describe('csrfTokenFromCookie', () => {
  it('reads et_csrf among other cookies and decodes it', () => {
    expect(csrfTokenFromCookie('et_at=abc; et_csrf=tok%2Ben; other=1')).toBe('tok+en');
    expect(csrfTokenFromCookie('et_csrf=plain')).toBe('plain');
  });

  it('returns null when absent or empty', () => {
    expect(csrfTokenFromCookie('et_at=abc')).toBeNull();
    expect(csrfTokenFromCookie('et_csrf=')).toBeNull();
    expect(csrfTokenFromCookie('')).toBeNull();
  });
});

describe('phone and code input', () => {
  it('normalizes domestic, international and Devanagari spellings', () => {
    expect(normalizePhoneInput('9812345678')).toBe('+9779812345678');
    expect(normalizePhoneInput('+977 981-2345678')).toBe('+9779812345678');
    expect(normalizePhoneInput('९८१२३४५६७८')).toBe('+9779812345678');
    expect(normalizePhoneInput('12345')).toBeNull();
    expect(normalizePhoneInput('')).toBeNull();
  });

  it('accepts exactly six digits, Devanagari included', () => {
    expect(normalizeCodeInput('123456')).toBe('123456');
    expect(normalizeCodeInput('१२३४५६')).toBe('123456');
    expect(normalizeCodeInput('12345')).toBeNull();
    expect(normalizeCodeInput('1234567')).toBeNull();
    expect(normalizeCodeInput('abcdef')).toBeNull();
  });
});

describe('normalizeEmailInput', () => {
  it('normalises a valid email, rejects malformed ones', () => {
    expect(normalizeEmailInput('  Asha@Example.COM ')).toBe('asha@example.com');
    expect(normalizeEmailInput('asha@example')).toBeNull();
    expect(normalizeEmailInput('asha@')).toBeNull();
    expect(normalizeEmailInput('@example.com')).toBeNull();
    expect(normalizeEmailInput('a b@example.com')).toBeNull();
    expect(normalizeEmailInput('9812345678')).toBeNull();
    expect(normalizeEmailInput('')).toBeNull();
  });
});

describe('authFlowReducer', () => {
  it('walks details → code with a resend countdown', () => {
    let state = authFlowReducer(initialAuthFlow, { type: 'requestStarted' });
    expect(state.busy).toBe(true);
    state = authFlowReducer(state, { type: 'codeSent', resendAfterSeconds: 60 });
    expect(state).toMatchObject({ step: 'code', busy: false, resendInSeconds: 60 });
    state = authFlowReducer(state, { type: 'tick' });
    expect(state.resendInSeconds).toBe(59);
    state = authFlowReducer(state, { type: 'verifyStarted' });
    expect(state.busy).toBe(true);
    state = authFlowReducer(state, { type: 'verifyFailed' });
    expect(state).toMatchObject({ step: 'code', busy: false });
  });

  it('changing details restarts at the details step (mode is fixed per page)', () => {
    const inCode = authFlowReducer(initialAuthFlow, {
      type: 'codeSent',
      resendAfterSeconds: 30,
    });
    expect(authFlowReducer(inCode, { type: 'changeDetails' })).toEqual({
      step: 'details',
      resendInSeconds: 0,
      busy: false,
    });
    expect(initialAuthFlow).toEqual({ step: 'details', resendInSeconds: 0, busy: false });
  });

  it('tick never goes below zero', () => {
    expect(authFlowReducer(initialAuthFlow, { type: 'tick' }).resendInSeconds).toBe(0);
  });
});

describe('fieldErrorKey / authFieldTarget', () => {
  it('maps known fields and rules, null for the generic line', () => {
    expect(fieldErrorKey('phone', 'phone_invalid')).toBe('validation.invalidPhone');
    expect(fieldErrorKey('email', 'invalid')).toBe('validation.invalidEmail');
    expect(fieldErrorKey('code', 'invalid')).toBe('validation.invalidOtp');
    expect(fieldErrorKey('email', 'required')).toBe('validation.requiredField');
    expect(fieldErrorKey('phone', 'required')).toBe('validation.requiredField');
    expect(fieldErrorKey('purpose', 'not_allowed')).toBeNull();
    expect(fieldErrorKey('channel', 'not_available')).toBeNull();
    expect(fieldErrorKey('identifier', 'invalid')).toBeNull();
  });

  it('attaches errors to the email, phone and code inputs only', () => {
    expect(authFieldTarget('email')).toBe('email');
    expect(authFieldTarget('phone')).toBe('phone');
    expect(authFieldTarget('code')).toBe('code');
    expect(authFieldTarget('identifier')).toBeNull();
    expect(authFieldTarget('channel')).toBeNull();
    expect(authFieldTarget('purpose')).toBeNull();
  });
});

describe('bootstrapSession', () => {
  const user: SessionUser = {
    id: 'u1',
    role: 'customer',
    fullName: 'Test Customer',
    phone: '+9779812345678',
    email: null,
    preferredLanguage: 'en',
    status: 'active',
    phoneVerified: true,
  };
  const unauthorized = Object.assign(new Error('nope'), { status: 401 });

  function deps(overrides: Partial<Parameters<typeof bootstrapSession>[0]> = {}) {
    return {
      fetchProfile: vi.fn(async () => user),
      refreshSession: vi.fn(async () => ({})),
      hasSessionHint: () => true,
      isUnauthorized: (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        (error as { status?: number }).status === 401,
      ...overrides,
    };
  }

  it('authenticates from /me without refreshing', async () => {
    const d = deps();
    await expect(bootstrapSession(d)).resolves.toEqual({ status: 'authenticated', user });
    expect(d.refreshSession).not.toHaveBeenCalled();
  });

  it('refreshes once on 401 with a hint, then retries /me', async () => {
    const fetchProfile = vi.fn().mockRejectedValueOnce(unauthorized).mockResolvedValueOnce(user);
    const d = deps({ fetchProfile });
    await expect(bootstrapSession(d)).resolves.toEqual({ status: 'authenticated', user });
    expect(d.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchProfile).toHaveBeenCalledTimes(2);
  });

  it('does not probe /me at all without a hint — public pages stay console-clean', async () => {
    const d = deps({
      fetchProfile: vi.fn(async () => {
        throw unauthorized;
      }),
      hasSessionHint: () => false,
    });
    await expect(bootstrapSession(d)).resolves.toEqual({
      status: 'anonymous',
      clearHint: false,
    });
    expect(d.refreshSession).not.toHaveBeenCalled();
    expect(d.fetchProfile).not.toHaveBeenCalled();
  });

  it('clears the hint when refresh fails; keeps it on transport failure', async () => {
    const refreshFails = deps({
      fetchProfile: vi.fn(async () => {
        throw unauthorized;
      }),
      refreshSession: vi.fn(async () => {
        throw unauthorized;
      }),
    });
    await expect(bootstrapSession(refreshFails)).resolves.toEqual({
      status: 'anonymous',
      clearHint: true,
    });

    const offline = deps({
      fetchProfile: vi.fn(async () => {
        throw Object.assign(new Error('offline'), { status: 0 });
      }),
    });
    await expect(bootstrapSession(offline)).resolves.toEqual({
      status: 'anonymous',
      clearHint: false,
    });
    expect(offline.refreshSession).not.toHaveBeenCalled();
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
