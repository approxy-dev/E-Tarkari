import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../common/audit/audit.service.js';
import { AppError } from '../common/errors/app-error.js';
import type { DbService, TxClient } from '../db/db.service.js';
import type { MobileAuthRepository, MobileUserRow } from './mobile-auth.repository.js';
import { MobileAuthService, WEB_OTP_SURFACE } from './mobile-auth.service.js';
import type { OtpService } from './otp.service.js';
import type { SessionService } from './session.service.js';

/**
 * Mobile auth decisions, against fakes.
 *
 * The integration suite (`test/mobile-auth.e2e.test.ts`) proves the SQL and
 * the HTTP wiring against a real database. This file proves the ordering
 * rules that a database run cannot isolate:
 *
 *   - a malformed signup is refused *before* the OTP is spent, so the same
 *     code still works after the client fixes the request;
 *   - account state (suspended, console role, missing) is judged only
 *     *after* the OTP succeeds, so a wrong code reveals none of it;
 *   - a signup that races an existing phone becomes a login for that
 *     account, with the existing role, not the requested one;
 *   - logout ends the access token's own session even when the presented
 *     refresh token names a different family, and never ends another
 *     user's session.
 */

const PHONE = '+9779812345678';
const CTX = { ip: '203.0.113.9' };

function userRow(overrides: Partial<MobileUserRow> = {}): MobileUserRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    phone: PHONE,
    email: 'user@example.com',
    full_name: 'Test Customer',
    role: 'customer',
    status: 'active',
    preferred_language: 'ne',
    ...overrides,
  };
}

interface Fakes {
  service: MobileAuthService;
  otpVerify: ReturnType<typeof vi.fn>;
  otpRequest: ReturnType<typeof vi.fn>;
  issue: ReturnType<typeof vi.fn>;
  rotate: ReturnType<typeof vi.fn>;
  revokeSessionForUser: ReturnType<typeof vi.fn>;
  revokeRefreshTokenForUser: ReturnType<typeof vi.fn>;
  revokeAllForUser: ReturnType<typeof vi.fn>;
  insertUser: ReturnType<typeof vi.fn>;
  touchLogin: ReturnType<typeof vi.fn>;
  deleteDeviceToken: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  txActors: Array<string | null>;
}

function build(
  options: {
    existing?: MobileUserRow | null;
    insertError?: unknown;
    otpError?: unknown;
    presentedFamily?: string | null;
  } = {},
): Fakes {
  const txActors: Array<string | null> = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;

  const db = {
    withTx: async <T>(actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> => {
      txActors.push(actor);
      return fn(stubClient);
    },
  } as unknown as DbService;

  const otpVerify = vi.fn(async () => {
    if (options.otpError) throw options.otpError;
    return { ok: true as const };
  });
  const otpRequest = vi.fn(async () => ({ ok: true as const, resendAfterSeconds: 60 }));
  const otp = { verify: otpVerify, request: otpRequest } as unknown as OtpService;

  const pair = { accessToken: 'access.token', refreshToken: 'refresh-token', expiresIn: 900 };
  const issue = vi.fn(async () => pair);
  const rotate = vi.fn(async () => pair);
  const revokeSessionForUser = vi.fn(async () => undefined);
  const revokeRefreshTokenForUser = vi.fn(async () => options.presentedFamily ?? null);
  const revokeAllForUser = vi.fn(async () => 2);
  const sessions = {
    issue,
    rotate,
    revokeSessionForUser,
    revokeRefreshTokenForUser,
    revokeAllForUser,
  } as unknown as SessionService;

  const insertUser = vi.fn(
    async (
      _client: TxClient,
      input: {
        id: string;
        phone: string;
        email: string;
        verifiedChannel: string;
        fullName: string;
        role: 'customer' | 'rider';
        preferredLanguage: 'en' | 'ne';
      },
    ): Promise<MobileUserRow> => {
      if (options.insertError) throw options.insertError;
      return userRow({
        id: input.id,
        phone: input.phone,
        email: input.email,
        full_name: input.fullName,
        role: input.role,
        preferred_language: input.preferredLanguage,
      });
    },
  );
  const touchLogin = vi.fn(async () => true);
  const deleteDeviceToken = vi.fn(async () => 1);
  const repo = {
    findByPhone: async () => options.existing ?? null,
    findByEmail: async () => options.existing ?? null,
    insertUser,
    touchLogin,
    deleteDeviceToken,
  } as unknown as MobileAuthRepository;

  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;

  return {
    service: new MobileAuthService(otp, sessions, repo, db, audit),
    otpVerify,
    otpRequest,
    issue,
    rotate,
    revokeSessionForUser,
    revokeRefreshTokenForUser,
    revokeAllForUser,
    insertUser,
    touchLogin,
    deleteDeviceToken,
    auditRecord,
    txActors,
  };
}

const signup = {
  phone: PHONE,
  email: 'user@example.com',
  channel: 'email' as const,
  purpose: 'signup' as const,
  code: '123456',
  fullName: '  New Rider  ',
  role: 'rider' as const,
};

describe('MobileAuthService signup', () => {
  it('creates a rider, audits auth.login as the new user, and issues a mobile session', async () => {
    const fakes = build();
    const result = await fakes.service.verifyOtp(signup, CTX);

    expect(result.accessToken).toBe('access.token');
    expect(result.user).toMatchObject({
      role: 'rider',
      fullName: 'New Rider',
      // Masked, and never the full number.
      phone: '+977********678',
      preferredLanguage: 'ne',
      status: 'active',
    });
    expect(JSON.stringify(result.user)).not.toContain('9812345678');

    // The app-generated UUID is both the row id and the transaction actor.
    const inserted = fakes.insertUser.mock.calls[0]?.[1] as { id: string };
    expect(inserted.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fakes.txActors).toEqual([inserted.id]);
    expect(result.user.id).toBe(inserted.id);

    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.login', actorUserId: inserted.id }),
    );
    expect(fakes.issue).toHaveBeenCalledWith(
      inserted.id,
      expect.objectContaining({ client: 'mobile', ip: CTX.ip }),
    );
  });

  it('honours an explicit preferred language', async () => {
    const fakes = build();
    const result = await fakes.service.verifyOtp(
      { ...signup, role: 'customer', preferredLanguage: 'en' },
      CTX,
    );
    expect(result.user.preferredLanguage).toBe('en');
    expect(fakes.insertUser.mock.calls[0]?.[1]).toMatchObject({ preferredLanguage: 'en' });
  });

  it('refuses role admin with 422 before spending the OTP', async () => {
    const fakes = build();
    const attempt = fakes.service.verifyOtp(
      { ...signup, role: 'admin' } as unknown as typeof signup,
      CTX,
    );
    await expect(attempt).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    // The code must survive a fixable request.
    expect(fakes.otpVerify).not.toHaveBeenCalled();
    expect(fakes.insertUser).not.toHaveBeenCalled();
  });

  it.each(['store_owner', 'store_staff'])(
    'refuses role %s before spending the OTP',
    async (role) => {
      const fakes = build();
      await expect(
        fakes.service.verifyOtp({ ...signup, role } as unknown as typeof signup, CTX),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(fakes.otpVerify).not.toHaveBeenCalled();
    },
  );

  it('requires a role (fullName is optional), before spending the OTP', async () => {
    const fakes = build();
    await expect(
      fakes.service.verifyOtp({ identifier: PHONE, purpose: 'signup', code: '123456' }, CTX),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      fakes.service.verifyOtp({ ...signup, fullName: ' x ' }, CTX),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('signs up with email identifier + phone: only email verified, name defaults empty', async () => {
    const fakes = build();
    const result = await fakes.service.verifyOtp(
      {
        identifier: 'User@Example.com',
        phone: '09812345678',
        purpose: 'signup',
        code: '123456',
        role: 'customer',
      },
      CTX,
    );
    expect(fakes.insertUser.mock.calls[0]?.[1]).toMatchObject({
      phone: PHONE,
      email: 'user@example.com',
      verifiedChannel: 'email',
      fullName: '',
      role: 'customer',
    });
    expect(result.user).toMatchObject({
      phone: '+977********678',
      email: 'user@example.com',
      fullName: '',
    });
    expect(fakes.otpVerify).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'email', purpose: 'signup' }),
    );
  });

  it('refuses signup without the phone, and without the email, before spending the OTP', async () => {
    const fakes = build();
    await expect(
      fakes.service.verifyOtp(
        { identifier: 'user@example.com', purpose: 'signup', code: '123456', role: 'customer' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      fakes.service.verifyOtp(
        { phone: PHONE, channel: 'email', purpose: 'signup', code: '123456', role: 'customer' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('refuses a phone-code signup (WhatsApp/SMS dormant, not selected)', async () => {
    const fakes = build();
    await expect(
      fakes.service.verifyOtp(
        {
          identifier: PHONE,
          email: 'user@example.com',
          purpose: 'signup',
          code: '123456',
          role: 'rider',
        },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      fakes.service.verifyOtp(
        {
          phone: PHONE,
          email: 'user@example.com',
          channel: 'sms',
          purpose: 'signup',
          code: '123456',
          role: 'rider',
        },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('rejects a malformed phone before spending the OTP (format-validated only)', async () => {
    const fakes = build();
    await expect(
      fakes.service.verifyOtp(
        {
          identifier: 'user@example.com',
          phone: '123',
          purpose: 'signup',
          code: '123456',
          role: 'customer',
        },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('treats a phone race as a login for the existing account, with its role', async () => {
    const existing = userRow({ role: 'customer', full_name: 'Already Here' });
    const fakes = build({ existing, insertError: new AppError('PHONE_TAKEN') });

    const result = await fakes.service.verifyOtp(signup, CTX);

    // Requested `rider`; the account that exists is a customer, and that is
    // what signs in. A role is never taken from the request on this path.
    expect(result.user).toMatchObject({ id: existing.id, role: 'customer' });
    expect(fakes.touchLogin).toHaveBeenCalledWith(expect.anything(), existing.id);
    expect(fakes.issue).toHaveBeenCalledWith(existing.id, expect.anything());
  });

  it("does not race into login when the phone is someone else's", async () => {
    const existing = userRow({ phone: '+9779851234567', email: 'user@example.com' });
    const fakes = build({ existing, insertError: new AppError('EMAIL_TAKEN') });
    await expect(
      fakes.service.verifyOtp(
        {
          identifier: 'user@example.com',
          phone: PHONE,
          purpose: 'signup',
          code: '123456',
          role: 'customer',
        },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(fakes.issue).not.toHaveBeenCalled();
  });

  it('does not turn other insert failures into a login', async () => {
    const fakes = build({ insertError: new AppError('INTERNAL_ERROR') });
    await expect(fakes.service.verifyOtp(signup, CTX)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
    expect(fakes.issue).not.toHaveBeenCalled();
  });
});

describe('MobileAuthService login', () => {
  const login = { phone: PHONE, purpose: 'login' as const, code: '123456' };

  it('signs a customer in, touches the login, and audits it', async () => {
    const existing = userRow();
    const fakes = build({ existing });
    const result = await fakes.service.verifyOtp(login, CTX);

    expect(result.user.id).toBe(existing.id);
    expect(fakes.txActors).toEqual([existing.id]);
    expect(fakes.touchLogin).toHaveBeenCalledWith(expect.anything(), existing.id);
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.login', actorUserId: existing.id }),
    );
    expect(fakes.issue).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ client: 'mobile' }),
    );
  });

  it('logs in by phone identifier over WhatsApp, like SMS lookup', async () => {
    const existing = userRow({ email: null });
    const fakes = build({ existing });
    const result = await fakes.service.verifyOtp(
      { identifier: PHONE, purpose: 'login', code: '123456' },
      CTX,
    );
    expect(result.user).toMatchObject({ id: existing.id, email: null });
    expect(fakes.otpVerify).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'whatsapp', purpose: 'login' }),
    );
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: expect.objectContaining({ channel: 'whatsapp', purpose: 'login' }),
      }),
    );
  });

  it('logs in by email identifier (the selected login flow)', async () => {
    const existing = userRow({ email: 'user@example.com', full_name: '' });
    const fakes = build({ existing });
    const result = await fakes.service.verifyOtp(
      { identifier: 'user@example.com', purpose: 'login', code: '123456' },
      CTX,
    );
    expect(result.user).toMatchObject({
      id: existing.id,
      phone: '+977********678',
      email: 'user@example.com',
    });
    expect(fakes.otpVerify).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'email', purpose: 'login' }),
    );
  });

  it('answers OTP_INVALID for an unknown phone, after the code check', async () => {
    const fakes = build({ existing: null });
    await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
      code: 'OTP_INVALID',
      statusCode: 401,
    });
    expect(fakes.otpVerify).toHaveBeenCalledTimes(1);
    expect(fakes.issue).not.toHaveBeenCalled();
  });

  it('answers 403 ACCOUNT_SUSPENDED only after a correct code', async () => {
    const fakes = build({ existing: userRow({ status: 'suspended' }) });
    await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
      code: 'ACCOUNT_SUSPENDED',
      statusCode: 403,
    });
    expect(fakes.otpVerify).toHaveBeenCalledTimes(1);
    expect(fakes.issue).not.toHaveBeenCalled();
    expect(fakes.touchLogin).not.toHaveBeenCalled();
    // T2.18: the proved-OTP refusal is audited, with the reason only in the trail.
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_blocked',
        data: expect.objectContaining({ reason: 'suspended', client: 'mobile' }),
      }),
    );
  });

  it('reveals nothing about a suspended account when the code is wrong', async () => {
    const fakes = build({
      existing: userRow({ status: 'suspended' }),
      otpError: new AppError('OTP_INVALID'),
    });
    await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
      code: 'OTP_INVALID',
    });
  });

  it.each(['admin', 'store_owner', 'store_staff'])(
    'answers OTP_INVALID for a %s account on the mobile endpoint',
    async (role) => {
      const fakes = build({ existing: userRow({ role }) });
      await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
        code: 'OTP_INVALID',
      });
      expect(fakes.issue).not.toHaveBeenCalled();
      expect(fakes.auditRecord).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'auth.login_blocked',
          data: expect.objectContaining({ reason: 'role_not_mobile' }),
        }),
      );
    },
  );

  it.each(['pending_verification', 'deleted'])(
    'answers OTP_INVALID for a %s account',
    async (status) => {
      const fakes = build({ existing: userRow({ status }) });
      await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
        code: 'OTP_INVALID',
      });
    },
  );

  it('rejects signup-only fields on login before spending the OTP', async () => {
    const fakes = build({ existing: userRow() });
    await expect(
      fakes.service.verifyOtp({ ...login, role: 'rider' } as unknown as typeof login, CTX),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('rejects reset_password on mobile verify before spending the OTP', async () => {
    const fakes = build({ existing: userRow() });
    await expect(
      fakes.service.verifyOtp(
        { phone: PHONE, purpose: 'reset_password', code: '123456' } as unknown as typeof login,
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });

  it('propagates an OTP failure without touching the account', async () => {
    const fakes = build({ existing: userRow(), otpError: new AppError('OTP_INVALID') });
    await expect(fakes.service.verifyOtp(login, CTX)).rejects.toMatchObject({
      code: 'OTP_INVALID',
    });
    expect(fakes.touchLogin).not.toHaveBeenCalled();
    expect(fakes.issue).not.toHaveBeenCalled();
  });
});

describe('MobileAuthService request and refresh', () => {
  it('defaults the SMS language to Nepali and passes the IP through', async () => {
    const fakes = build();
    await expect(
      fakes.service.requestOtp({ phone: PHONE, purpose: 'reset_password' }, CTX),
    ).resolves.toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(fakes.otpRequest).toHaveBeenCalledWith({
      identifier: undefined,
      phone: PHONE,
      email: undefined,
      channel: undefined,
      purpose: 'reset_password',
      ip: CTX.ip,
      language: 'ne',
    });
  });

  it('rotates through the session service as a mobile client', async () => {
    const fakes = build();
    await fakes.service.refresh('some-refresh-token', CTX);
    expect(fakes.rotate).toHaveBeenCalledWith(
      'some-refresh-token',
      { client: 'mobile', ip: CTX.ip },
      { roles: ['customer', 'rider'] },
    );
  });
});

describe('MobileAuthService logout', () => {
  const caller = {
    id: '11111111-1111-4111-8111-111111111111',
    role: 'customer' as const,
    sessionId: 'family-current',
  };

  it('ends the access token session when no refresh token is presented', async () => {
    const fakes = build();
    await fakes.service.logout(caller, {}, CTX);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledWith(
      caller.id,
      'family-current',
      expect.objectContaining({ client: 'mobile' }),
    );
    expect(fakes.revokeRefreshTokenForUser).not.toHaveBeenCalled();
  });

  it('does not revoke twice when the presented token is the current session', async () => {
    const fakes = build({ presentedFamily: 'family-current' });
    await fakes.service.logout(caller, { refreshToken: 'current-refresh' }, CTX);
    expect(fakes.revokeRefreshTokenForUser).toHaveBeenCalledTimes(1);
    expect(fakes.revokeSessionForUser).not.toHaveBeenCalled();
  });

  it('ends both families when the presented token is another session of the caller', async () => {
    const fakes = build({ presentedFamily: 'family-other-device' });
    await fakes.service.logout(caller, { refreshToken: 'other-refresh' }, CTX);
    expect(fakes.revokeRefreshTokenForUser).toHaveBeenCalledTimes(1);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledWith(
      caller.id,
      'family-current',
      expect.anything(),
    );
  });

  it('still ends the current session when the presented token is unknown or not theirs', async () => {
    const fakes = build({ presentedFamily: null });
    await fakes.service.logout(caller, { refreshToken: 'someone-elses' }, CTX);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledTimes(1);
  });

  it('unregisters the push token for the caller, scoped to the caller', async () => {
    const fakes = build();
    await fakes.service.logout(caller, { pushToken: 'push-abc' }, CTX);
    expect(fakes.deleteDeviceToken).toHaveBeenCalledWith(expect.anything(), caller.id, 'push-abc');
    expect(fakes.txActors).toContain(caller.id);
  });

  it('logout-all revokes every session of the caller', async () => {
    const fakes = build();
    await fakes.service.logoutAll(caller, CTX);
    expect(fakes.revokeAllForUser).toHaveBeenCalledWith(
      caller.id,
      expect.objectContaining({ client: 'mobile' }),
    );
  });
});

describe('MobileAuthService on the web surface (T8.02)', () => {
  it('issues a web-client session and audits client=web for a customer login', async () => {
    const fakes = build({ existing: userRow() });
    const result = await fakes.service.verifyOtp(
      { phone: PHONE, purpose: 'login', code: '123456' },
      CTX,
      WEB_OTP_SURFACE,
    );
    expect(result.user.role).toBe('customer');
    expect(fakes.issue).toHaveBeenCalledWith(
      result.user.id,
      expect.objectContaining({ client: 'web' }),
    );
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login',
        data: expect.objectContaining({ client: 'web' }),
      }),
    );
  });

  it('refuses a rider with OTP_INVALID after the code is proved, audited role_not_web', async () => {
    const fakes = build({ existing: userRow({ role: 'rider' }) });
    await expect(
      fakes.service.verifyOtp(
        { phone: PHONE, purpose: 'login', code: '123456' },
        CTX,
        WEB_OTP_SURFACE,
      ),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
    expect(fakes.issue).not.toHaveBeenCalled();
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_blocked',
        data: expect.objectContaining({ reason: 'role_not_web', client: 'web' }),
      }),
    );
  });

  it('refuses a rider signup shape before the OTP is spent', async () => {
    const fakes = build();
    await expect(fakes.service.verifyOtp(signup, CTX, WEB_OTP_SURFACE)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(fakes.otpVerify).not.toHaveBeenCalled();
  });
});
