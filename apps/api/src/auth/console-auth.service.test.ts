import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import type { RateLimiterService } from '../cache/rate-limiter.service.js';
import type { AuditService } from '../common/audit/audit.service.js';
import { AppError } from '../common/errors/app-error.js';
import type { EncryptionService } from '../crypto/crypto.module.js';
import type { PasswordService } from '../crypto/password.service.js';
import type { DbService, TxClient } from '../db/db.service.js';
import type { ConsoleAuthRepository, ConsoleUserRow, MfaRow } from './console-auth.repository.js';
import { ConsoleAuthService } from './console-auth.service.js';
import type { OtpService } from './otp.service.js';
import type { SessionService } from './session.service.js';
import { base32Decode, totpCodeForStep, totpStep } from './totp.js';
import type { TokenService } from './token.service.js';

/**
 * Console auth decisions, against fakes.
 *
 * The e2e suite proves the SQL and HTTP wiring against a real database.
 * This file proves the ordering and indistinguishability rules a database
 * run cannot isolate:
 *
 *   - unknown identifier, wrong password, locked account and null hash all
 *     spend Argon2 work and answer the same 401;
 *   - suspension is named only after a correct password;
 *   - an admin without MFA gets an enrollment token and no session;
 *   - a replayed TOTP step and a spent recovery code are refused;
 *   - password reset is console-only and revokes everything, change keeps
 *     the current session and revokes the rest.
 */

const PHONE = '+9779812345678';
const CTX = { ip: '203.0.113.9' };
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

function userRow(overrides: Partial<ConsoleUserRow> = {}): ConsoleUserRow {
  return {
    id: USER_ID,
    phone: PHONE,
    email: 'owner@shop.example',
    full_name: 'Test Owner',
    role: 'store_owner',
    status: 'active',
    preferred_language: 'ne',
    password_hash: 'stored-hash',
    failed_login_count: 0,
    locked_until: null,
    ...overrides,
  };
}

function mfaRow(overrides: Partial<MfaRow> = {}): MfaRow {
  return {
    user_id: USER_ID,
    secret_enc: Buffer.from(SECRET_BASE32, 'utf8'),
    enabled_at: new Date(),
    last_used_step: '0',
    ...overrides,
  };
}

interface Fakes {
  service: ConsoleAuthService;
  otpVerify: ReturnType<typeof vi.fn>;
  issue: ReturnType<typeof vi.fn>;
  rotate: ReturnType<typeof vi.fn>;
  revokeSessionForUser: ReturnType<typeof vi.fn>;
  revokeAllForUser: ReturnType<typeof vi.fn>;
  revokeOthersForUser: ReturnType<typeof vi.fn>;
  signPurposeToken: ReturnType<typeof vi.fn>;
  verifyPurposeToken: ReturnType<typeof vi.fn>;
  verifyAccessToken: ReturnType<typeof vi.fn>;
  findByPhone: ReturnType<typeof vi.fn>;
  findByEmail: ReturnType<typeof vi.fn>;
  findById: ReturnType<typeof vi.fn>;
  findAnyByPhone: ReturnType<typeof vi.fn>;
  insertStoreOwner: ReturnType<typeof vi.fn>;
  recordFailedLogin: ReturnType<typeof vi.fn>;
  resetFailedLogins: ReturnType<typeof vi.fn>;
  touchLogin: ReturnType<typeof vi.fn>;
  setPasswordHash: ReturnType<typeof vi.fn>;
  findMfa: ReturnType<typeof vi.fn>;
  upsertPendingMfa: ReturnType<typeof vi.fn>;
  confirmMfa: ReturnType<typeof vi.fn>;
  advanceMfaStep: ReturnType<typeof vi.fn>;
  insertRecoveryCodes: ReturnType<typeof vi.fn>;
  revokeRecoveryCodes: ReturnType<typeof vi.fn>;
  consumeRecoveryCode: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  passwordVerify: ReturnType<typeof vi.fn>;
  verifyDummy: ReturnType<typeof vi.fn>;
  limiterHit: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    user?: ConsoleUserRow | null;
    anyUser?: ConsoleUserRow | null;
    mfa?: MfaRow | null;
    passwordOk?: boolean;
    otpError?: unknown;
    advanceOk?: boolean;
    confirmOk?: boolean;
    consumeOk?: boolean;
    revokedCount?: number;
    limitedKey?: string;
    purposeUserId?: string;
    purposeError?: unknown;
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>) =>
      fn(stubClient),
  } as unknown as DbService;

  const otpVerify = vi.fn(async () => {
    if (options.otpError) throw options.otpError;
    return { ok: true as const };
  });
  const otp = { verify: otpVerify } as unknown as OtpService;

  const pair = { accessToken: 'access.token', refreshToken: 'refresh-token', expiresIn: 900 };
  const issue = vi.fn(async () => pair);
  const rotate = vi.fn(async () => pair);
  const revokeSessionForUser = vi.fn(async () => undefined);
  const revokeAllForUser = vi.fn(async () => 3);
  const revokeOthersForUser = vi.fn(async () => 2);
  const sessions = {
    issue,
    rotate,
    revokeSessionForUser,
    revokeAllForUser,
    revokeOthersForUser,
  } as unknown as SessionService;

  const signPurposeToken = vi.fn(async (input: { purpose: string }) => ({
    token: `${input.purpose}-token`,
    expiresIn: 300,
  }));
  const verifyPurposeToken = vi.fn(async () => {
    if (options.purposeError) throw options.purposeError;
    return {
      userId: options.purposeUserId ?? USER_ID,
      purpose: 'mfa',
      jti: 'j',
      expiresAt: new Date(),
    };
  });
  const verifyAccessToken = vi.fn(async () => ({ userId: USER_ID }));
  const tokens = {
    signPurposeToken,
    verifyPurposeToken,
    verify: verifyAccessToken,
  } as unknown as TokenService;

  const user = options.user === undefined ? userRow() : options.user;
  const findByPhone = vi.fn(async () => user);
  const findByEmail = vi.fn(async () => user);
  const findById = vi.fn(async () => user);
  const findAnyByPhone = vi.fn(async () =>
    options.anyUser === undefined ? user : options.anyUser,
  );
  const insertStoreOwner = vi.fn(async (_client: TxClient, input: { id: string }) =>
    userRow({ id: input.id }),
  );
  const recordFailedLogin = vi.fn(async () => ({
    failedLoginCount: 1,
    lockedUntil: null as Date | null,
  }));
  const resetFailedLogins = vi.fn(async () => undefined);
  const touchLogin = vi.fn(async () => true);
  const setPasswordHash = vi.fn(async () => true);
  const findMfa = vi.fn(async () => options.mfa ?? null);
  const upsertPendingMfa = vi.fn(async () => undefined);
  const confirmMfa = vi.fn(async () => options.confirmOk ?? true);
  const advanceMfaStep = vi.fn(async () => options.advanceOk ?? true);
  const insertRecoveryCodes = vi.fn(async () => undefined);
  const revokeRecoveryCodes = vi.fn(async () => options.revokedCount ?? 0);
  const consumeRecoveryCode = vi.fn(async () => options.consumeOk ?? true);
  const repo = {
    findByPhone,
    findByEmail,
    findById,
    findAnyByPhone,
    insertStoreOwner,
    recordFailedLogin,
    resetFailedLogins,
    touchLogin,
    setPasswordHash,
    findMfa,
    upsertPendingMfa,
    confirmMfa,
    advanceMfaStep,
    insertRecoveryCodes,
    revokeRecoveryCodes,
    consumeRecoveryCode,
  } as unknown as ConsoleAuthRepository;

  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;

  const passwordVerify = vi.fn(async () => options.passwordOk ?? true);
  const verifyDummy = vi.fn(async () => false as const);
  const passwords = {
    verify: passwordVerify,
    verifyDummy,
    hash: vi.fn(async () => 'new-hash'),
    needsRehash: vi.fn(async () => false),
  } as unknown as PasswordService;

  // The fake encryption is identity over utf8: the stored value is the
  // base32 secret itself, so tests can compute real TOTP codes from it.
  const encryption = {
    encrypt: (_purpose: string, plaintext: string) => Buffer.from(plaintext, 'utf8'),
    decrypt: (_purpose: string, payload: Buffer) => payload.toString('utf8'),
  } as unknown as EncryptionService;

  const limiterHit = vi.fn(async (key: string) => ({
    allowed: options.limitedKey === undefined || !key.startsWith(options.limitedKey),
    remaining: 1,
    retryAfterSeconds: 42,
    limit: 10,
  }));
  const limiter = { hit: limiterHit } as unknown as RateLimiterService;

  const config = {
    TOTP_ISSUER: 'E-Tarkari',
    requireSecret: () => 'test-hmac-key-at-least-32-bytes-long-value',
  } as unknown as AppConfig;

  return {
    service: new ConsoleAuthService(
      otp,
      sessions,
      tokens,
      repo,
      db,
      audit,
      passwords,
      encryption,
      limiter,
      config,
    ),
    otpVerify,
    issue,
    rotate,
    revokeSessionForUser,
    revokeAllForUser,
    revokeOthersForUser,
    signPurposeToken,
    verifyPurposeToken,
    verifyAccessToken,
    findByPhone,
    findByEmail,
    findById,
    findAnyByPhone,
    insertStoreOwner,
    recordFailedLogin,
    resetFailedLogins,
    touchLogin,
    setPasswordHash,
    findMfa,
    upsertPendingMfa,
    confirmMfa,
    advanceMfaStep,
    insertRecoveryCodes,
    revokeRecoveryCodes,
    consumeRecoveryCode,
    auditRecord,
    passwordVerify,
    verifyDummy,
    limiterHit,
  };
}

const loginInput = { identifier: PHONE, password: 'correct-password' };

describe('ConsoleAuthService.login', () => {
  it('signs an owner without MFA in and audits auth.login', async () => {
    const fakes = build();
    const result = await fakes.service.login(loginInput, CTX);

    expect(result.kind).toBe('session');
    if (result.kind === 'session') {
      expect(result.user).toMatchObject({ id: USER_ID, role: 'store_owner', status: 'active' });
      expect(result.user.phone).toMatch(/^\+\d{3}\*+\d{3}$/);
      expect(JSON.stringify(result.user)).not.toContain('9812345');
    }
    expect(fakes.issue).toHaveBeenCalledWith(USER_ID, { client: 'web', ip: CTX.ip });
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.login' }),
    );
  });

  it('looks email identifiers up by email and phone spellings by normalized phone', async () => {
    const byEmail = build();
    await byEmail.service.login({ identifier: 'Owner@Shop.example', password: 'x' }, CTX);
    expect(byEmail.findByEmail).toHaveBeenCalledWith('Owner@Shop.example');
    expect(byEmail.findByPhone).not.toHaveBeenCalled();

    const byPhone = build();
    await byPhone.service.login({ identifier: '09812345678', password: 'x' }, CTX);
    expect(byPhone.findByPhone).toHaveBeenCalledWith(PHONE);
  });

  it('answers unknown identifiers with dummy work and the same 401', async () => {
    const fakes = build({ user: null });
    await expect(fakes.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      statusCode: 401,
    });
    expect(fakes.verifyDummy).toHaveBeenCalledWith(loginInput.password);
    expect(fakes.passwordVerify).not.toHaveBeenCalled();
    expect(fakes.issue).not.toHaveBeenCalled();
  });

  it('answers a malformed identifier the same way, without a lookup', async () => {
    const fakes = build();
    await expect(
      fakes.service.login({ identifier: 'not-an-identifier', password: 'x' }, CTX),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(fakes.findByPhone).not.toHaveBeenCalled();
    expect(fakes.findByEmail).not.toHaveBeenCalled();
    expect(fakes.verifyDummy).toHaveBeenCalled();
  });

  it('records a wrong password toward the lockout and audits login_failed', async () => {
    const fakes = build({ passwordOk: false });
    await expect(fakes.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(fakes.recordFailedLogin).toHaveBeenCalledWith(expect.anything(), USER_ID, 5, 15);
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_failed',
        data: expect.objectContaining({ locked: false }),
      }),
    );
    expect(fakes.verifyDummy).not.toHaveBeenCalled();
  });

  it('treats a null password hash as a failed attempt with dummy work', async () => {
    const fakes = build({ user: userRow({ password_hash: null }) });
    await expect(fakes.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(fakes.verifyDummy).toHaveBeenCalled();
    expect(fakes.recordFailedLogin).toHaveBeenCalled();
  });

  it('refuses even the correct password during lockout, without revealing it', async () => {
    const fakes = build({
      user: userRow({ locked_until: new Date(Date.now() + 10 * 60 * 1000) }),
    });
    await expect(fakes.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      statusCode: 401,
    });
    expect(fakes.passwordVerify).not.toHaveBeenCalled();
    expect(fakes.verifyDummy).toHaveBeenCalled();
    expect(fakes.recordFailedLogin).not.toHaveBeenCalled();
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_blocked',
        data: expect.objectContaining({ reason: 'locked' }),
      }),
    );
  });

  it('names suspension only after a correct password', async () => {
    const wrong = build({ user: userRow({ status: 'suspended' }), passwordOk: false });
    await expect(wrong.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });

    const correct = build({ user: userRow({ status: 'suspended' }) });
    await expect(correct.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'ACCOUNT_SUSPENDED',
      statusCode: 403,
    });
    expect(correct.issue).not.toHaveBeenCalled();
  });

  it('requires enrollment for an admin without confirmed MFA, issuing no session', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: null });
    const result = await fakes.service.login(loginInput, CTX);
    expect(result).toEqual({ kind: 'mfa_enrollment_required', enrollToken: 'mfa_enroll-token' });
    expect(fakes.signPurposeToken).toHaveBeenCalledWith({
      userId: USER_ID,
      purpose: 'mfa_enroll',
      ttlSeconds: 600,
    });
    expect(fakes.issue).not.toHaveBeenCalled();
  });

  it('requires TOTP for an admin (or owner) with confirmed MFA', async () => {
    for (const role of ['admin', 'store_owner', 'store_staff']) {
      const fakes = build({ user: userRow({ role }), mfa: mfaRow() });
      const result = await fakes.service.login(loginInput, CTX);
      expect(result).toEqual({ kind: 'mfa_required', mfaToken: 'mfa-token' });
      expect(fakes.issue).not.toHaveBeenCalled();
    }
  });

  it('rate-limits per IP and per hashed identifier before any lookup', async () => {
    const fakes = build({ limitedKey: 'login:id:' });
    await expect(fakes.service.login(loginInput, CTX)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
    });
    expect(fakes.findByPhone).not.toHaveBeenCalled();
    const keys = fakes.limiterHit.mock.calls.map((call) => call[0] as string);
    expect(keys[0]).toBe('login:ip:203.0.113.9');
    expect(keys[1]).toMatch(/^login:id:[0-9a-f]{64}$/);
    expect(keys.join(' ')).not.toContain('9812345678');
  });
});

describe('ConsoleAuthService.register', () => {
  const input = {
    phone: PHONE,
    code: '123456',
    fullName: 'New Owner',
    email: 'new@shop.example',
    password: 'a-strong-password',
  };

  it('consumes the signup OTP, creates a store owner, and issues a web session', async () => {
    const fakes = build();
    const result = await fakes.service.register(input, CTX);
    expect(fakes.otpVerify).toHaveBeenCalledWith({
      phone: PHONE,
      purpose: 'signup',
      code: '123456',
    });
    expect(fakes.insertStoreOwner).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        phone: PHONE,
        email: 'new@shop.example',
        passwordHash: 'new-hash',
      }),
    );
    expect(fakes.issue).toHaveBeenCalledWith(expect.any(String), { client: 'web', ip: CTX.ip });
    expect(result.user.role).toBe('store_owner');
  });

  it('creates nothing when the OTP fails', async () => {
    const fakes = build({ otpError: new AppError('OTP_INVALID') });
    await expect(fakes.service.register(input, CTX)).rejects.toMatchObject({
      code: 'OTP_INVALID',
    });
    expect(fakes.insertStoreOwner).not.toHaveBeenCalled();
    expect(fakes.issue).not.toHaveBeenCalled();
  });
});

describe('ConsoleAuthService.loginTotp', () => {
  const secret = base32Decode(SECRET_BASE32) as Buffer;
  const currentCode = () => totpCodeForStep(secret, totpStep(new Date()));

  it('completes login with a fresh TOTP code', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow() });
    const result = await fakes.service.loginTotp(
      { mfaToken: 'mfa-token', code: currentCode() },
      CTX,
    );
    expect(result.user.role).toBe('admin');
    expect(fakes.advanceMfaStep).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.any(Number),
    );
    expect(fakes.issue).toHaveBeenCalled();
  });

  it('refuses a replayed code when the step cannot advance', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow(), advanceOk: false });
    await expect(
      fakes.service.loginTotp({ mfaToken: 'mfa-token', code: currentCode() }, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
    expect(fakes.issue).not.toHaveBeenCalled();
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_failed',
        data: expect.objectContaining({ method: 'totp', reason: 'replay' }),
      }),
    );
  });

  it('refuses a wrong code', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow() });
    const wrong = currentCode() === '000000' ? '000001' : '000000';
    await expect(
      fakes.service.loginTotp({ mfaToken: 'mfa-token', code: wrong }, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
    // T2.18: attributable (password already proved), audited without the code.
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_failed',
        data: expect.objectContaining({ method: 'totp' }),
      }),
    );
    expect(JSON.stringify(fakes.auditRecord.mock.calls)).not.toContain(wrong);
  });

  it('completes login with a recovery code and audits its use', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow() });
    await fakes.service.loginTotp(
      { mfaToken: 'mfa-token', recoveryCode: 'ABCD-EFGH-JKMN-PQRS' },
      CTX,
    );
    expect(fakes.consumeRecoveryCode).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.recovery_code_used' }),
    );
    expect(fakes.issue).toHaveBeenCalled();
  });

  it('refuses a spent or wrong recovery code', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow(), consumeOk: false });
    await expect(
      fakes.service.loginTotp({ mfaToken: 'mfa-token', recoveryCode: 'ABCD-EFGH-JKMN-PQRS' }, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
    expect(fakes.issue).not.toHaveBeenCalled();
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.login_failed',
        data: expect.objectContaining({ method: 'recovery_code' }),
      }),
    );
    expect(JSON.stringify(fakes.auditRecord.mock.calls)).not.toContain('ABCD');
  });

  it('refuses when MFA is not enabled or the token is for another purpose', async () => {
    const notEnabled = build({
      user: userRow({ role: 'admin' }),
      mfa: mfaRow({ enabled_at: null }),
    });
    await expect(
      notEnabled.service.loginTotp({ mfaToken: 'mfa-token', code: currentCode() }, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });

    const wrongPurpose = build({ purposeError: new AppError('MFA_INVALID') });
    await expect(
      wrongPurpose.service.loginTotp({ mfaToken: 'enroll-token', code: currentCode() }, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
  });
});

describe('ConsoleAuthService enrollment', () => {
  const secret = base32Decode(SECRET_BASE32) as Buffer;
  const currentCode = () => totpCodeForStep(secret, totpStep(new Date()));
  const caller = { id: USER_ID, role: 'store_owner' as const, sessionId: 'family-1' };

  it('starts enrollment from an enroll token and returns the secret once', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: null });
    const result = await fakes.service.enrollStart({ enrollToken: 'enroll-token' }, undefined, CTX);
    expect(result.secretBase32).toMatch(/^[A-Z2-7]{32}$/);
    expect(result.otpauthUri).toContain('otpauth://totp/');
    expect(fakes.upsertPendingMfa).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.any(Buffer),
    );
  });

  it('refuses a stale enroll token when MFA is already enabled', async () => {
    const fakes = build({ user: userRow({ role: 'admin' }), mfa: mfaRow() });
    await expect(
      fakes.service.enrollStart({ enrollToken: 'enroll-token' }, undefined, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
    expect(fakes.upsertPendingMfa).not.toHaveBeenCalled();
  });

  it('refuses enrollment with neither token nor session, and for customers', async () => {
    const anonymous = build();
    await expect(anonymous.service.enrollStart({}, undefined, CTX)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    const customer = build({ user: userRow({ role: 'customer' }) });
    await expect(
      customer.service.enrollStart(
        {},
        { id: USER_ID, role: 'customer', sessionId: 'family-1' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('confirms enrollment, mints ten recovery codes, and completes login', async () => {
    const fakes = build({
      user: userRow({ role: 'admin' }),
      mfa: mfaRow({ enabled_at: null }),
    });
    const result = await fakes.service.enrollConfirm(
      { code: currentCode(), enrollToken: 'enroll-token' },
      undefined,
      CTX,
    );
    expect(result.recoveryCodes).toHaveLength(10);
    for (const code of result.recoveryCodes) {
      expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    }
    expect(new Set(result.recoveryCodes).size).toBe(10);
    expect(fakes.insertRecoveryCodes).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.arrayContaining([expect.stringMatching(/^[0-9a-f]{64}$/)]),
    );
    // Previous codes are revoked in the same transaction, before the new
    // set is inserted, so rotation never accumulates valid codes (T3.01).
    expect(fakes.revokeRecoveryCodes).toHaveBeenCalledWith(expect.anything(), USER_ID);
    expect(fakes.revokeRecoveryCodes.mock.invocationCallOrder[0]).toBeLessThan(
      fakes.insertRecoveryCodes.mock.invocationCallOrder[0] as number,
    );
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.mfa_enrolled' }),
    );
    expect(fakes.issue).toHaveBeenCalled();
  });

  it('refuses confirm with a wrong code or an already-enabled factor', async () => {
    const wrong = build({ user: userRow({ role: 'admin' }), mfa: mfaRow({ enabled_at: null }) });
    const badCode = currentCode() === '000000' ? '000001' : '000000';
    await expect(
      wrong.service.enrollConfirm({ code: badCode, enrollToken: 'enroll-token' }, undefined, CTX),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
    expect(wrong.confirmMfa).not.toHaveBeenCalled();
    expect(wrong.revokeRecoveryCodes).not.toHaveBeenCalled();

    const enabled = build({ user: userRow({ role: 'admin' }), mfa: mfaRow() });
    await expect(
      enabled.service.enrollConfirm(
        { code: currentCode(), enrollToken: 'enroll-token' },
        undefined,
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'MFA_INVALID' });
  });

  it('revokes the previous session when rotating via a session', async () => {
    const fakes = build({ mfa: mfaRow({ enabled_at: null }) });
    await fakes.service.enrollConfirm({ code: currentCode() }, caller, CTX);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledWith(USER_ID, 'family-1', {
      client: 'web',
      ip: CTX.ip,
    });
  });
});

describe('ConsoleAuthService password reset and change', () => {
  const resetInput = { phone: PHONE, code: '123456', newPassword: 'a-new-strong-password' };
  const caller = { id: USER_ID, role: 'store_owner' as const, sessionId: 'family-1' };

  it('resets a console password and revokes every session', async () => {
    const fakes = build();
    await fakes.service.passwordReset(resetInput, CTX);
    expect(fakes.otpVerify).toHaveBeenCalledWith({
      phone: PHONE,
      purpose: 'reset_password',
      code: '123456',
    });
    expect(fakes.setPasswordHash).toHaveBeenCalledWith(expect.anything(), USER_ID, 'new-hash');
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.password_reset' }),
    );
    expect(fakes.revokeAllForUser).toHaveBeenCalledWith(USER_ID, { client: 'web', ip: CTX.ip });
  });

  it('refuses reset for a customer account with the generic OTP answer', async () => {
    const fakes = build({ anyUser: userRow({ role: 'customer' }) });
    await expect(fakes.service.passwordReset(resetInput, CTX)).rejects.toMatchObject({
      code: 'OTP_INVALID',
    });
    expect(fakes.setPasswordHash).not.toHaveBeenCalled();
    expect(fakes.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('changes the password and revokes other sessions, keeping this one', async () => {
    const fakes = build();
    await fakes.service.passwordChange(
      caller,
      { currentPassword: 'correct-password', newPassword: 'a-new-strong-password' },
      CTX,
    );
    expect(fakes.setPasswordHash).toHaveBeenCalled();
    expect(fakes.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'auth.password_change' }),
    );
    expect(fakes.revokeOthersForUser).toHaveBeenCalledWith(USER_ID, 'family-1', {
      client: 'web',
      ip: CTX.ip,
    });
  });

  it('refuses change with a wrong current password, revoking nothing', async () => {
    const fakes = build({ passwordOk: false });
    await expect(
      fakes.service.passwordChange(
        caller,
        { currentPassword: 'wrong-password', newPassword: 'a-new-strong-password' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(fakes.setPasswordHash).not.toHaveBeenCalled();
    expect(fakes.revokeOthersForUser).not.toHaveBeenCalled();
  });

  it('refuses a new password containing the account phone', async () => {
    const fakes = build();
    await expect(
      fakes.service.passwordChange(
        caller,
        { currentPassword: 'correct-password', newPassword: 'x9812345678y!' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
  });

  it('refuses change and logout for non-console roles', async () => {
    const fakes = build();
    const customer = { id: USER_ID, role: 'customer' as const, sessionId: 'family-1' };
    await expect(
      fakes.service.passwordChange(
        customer,
        { currentPassword: 'x', newPassword: 'a-new-strong-password' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(fakes.service.logout(customer, CTX)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('ConsoleAuthService refresh and logout', () => {
  it('refuses refresh without a cookie token', async () => {
    const fakes = build();
    await expect(fakes.service.refresh(null, CTX)).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
    });
    expect(fakes.rotate).not.toHaveBeenCalled();
  });

  it('rotates as a web session and returns the user', async () => {
    const fakes = build();
    const result = await fakes.service.refresh('refresh-token', CTX);
    expect(fakes.rotate).toHaveBeenCalledWith(
      'refresh-token',
      { client: 'web', ip: CTX.ip },
      { roles: ['admin', 'store_owner', 'store_staff'] },
    );
    expect(result.user.id).toBe(USER_ID);
  });

  it('logs out the caller session family', async () => {
    const fakes = build();
    await fakes.service.logout({ id: USER_ID, role: 'admin', sessionId: 'family-9' }, CTX);
    expect(fakes.revokeSessionForUser).toHaveBeenCalledWith(USER_ID, 'family-9', {
      client: 'web',
      ip: CTX.ip,
    });
  });
});
