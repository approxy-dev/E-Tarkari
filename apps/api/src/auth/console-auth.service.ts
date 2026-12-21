import { randomInt, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
import { AppConfig } from '../config/config.module.js';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { RateLimiterService } from '../cache/rate-limiter.service.js';
import { AUDIT_ACTIONS, AuditService, type AuditAction } from '../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { Errors } from '../common/errors/app-error.js';
import { maskPhone } from '../common/logging/mask.js';
import { ipForKey } from '../common/util/ip.js';
import { EncryptionService } from '../crypto/crypto.module.js';
import { hmacSha256Hex, sha256Hex } from '../crypto/hex.js';
import { checkPasswordPolicy } from '../crypto/password-policy.js';
import { PasswordService } from '../crypto/password.service.js';
import { DbService } from '../db/db.service.js';
import type {
  ConsoleAuthUser,
  ConsoleLoginBody,
  ConsoleLoginTotpBody,
  ConsolePasswordChangeBody,
  ConsolePasswordResetBody,
  ConsoleRegisterBody,
  TotpEnrollConfirmBody,
  TotpEnrollStartBody,
} from '../openapi/schemas/console-auth.schema.js';
import {
  ConsoleAuthRepository,
  isConsoleRole,
  type ConsoleUserRow,
  type MfaRow,
} from './console-auth.repository.js';
import { OtpService } from './otp.service.js';
import { SessionService, type TokenPair } from './session.service.js';
import { TokenService } from './token.service.js';
import { base32Decode, generateTotpSecret, matchTotpCode, totpUri } from './totp.js';

/**
 * Console authentication for admin, store owner and store staff (T2.13):
 * password login with lockout, mandatory admin TOTP, cookie sessions.
 *
 * ## The answers that must not differ
 *
 * Unknown identifier, wrong password, locked account, a customer/rider
 * account, and a malformed identifier all return the same
 * `401 INVALID_CREDENTIALS`, and all of them spend an Argon2 verification
 * (real or dummy) so the timing does not separate them either. Suspension is
 * named (`403 ACCOUNT_SUSPENDED`) only after a correct password — told to
 * the account holder, not to anyone who knows the identifier.
 *
 * ## Where the rate limits live
 *
 * Login (per IP *and* per identifier), MFA attempts and password reset are
 * limited here rather than by `@RateLimit`, because the route guard supports
 * one key per route and keys on the submitted spelling, while these limits
 * need two keys and the normalized identifier. The numbers still come from
 * `cache/rate-limit.rules.ts` (§7.5); only the enforcement point differs.
 *
 * ## Sessions
 *
 * A completed login returns the token pair to the controller, which puts it
 * in httpOnly cookies and never in the body. This service never sees a
 * cookie; the controller never decides an authentication question.
 */

/** Where the request came from, as far as it can be known. */
export interface ConsoleAuthContext {
  ip: string;
}

/** A completed login: the pair for the cookies, and the user for the body. */
export interface ConsoleSessionResult {
  pair: TokenPair;
  user: ConsoleAuthUser;
}

/** The three shapes a password login can answer. */
export type ConsoleLoginResult =
  | ({ kind: 'session' } & ConsoleSessionResult)
  | { kind: 'mfa_required'; mfaToken: string }
  | { kind: 'mfa_enrollment_required'; enrollToken: string };

/** Failed passwords before the account locks (spec T2.13). */
const MAX_FAILED_LOGINS = 5;
/** How long the lock lasts, in minutes. */
const LOCK_MINUTES = 15;
/** Lifetime of the `mfa` purpose token, in seconds. */
const MFA_TOKEN_TTL_SECONDS = 5 * 60;
/** Lifetime of the `mfa_enroll` purpose token, in seconds. */
const ENROLL_TOKEN_TTL_SECONDS = 10 * 60;
/** How long a started rotation stays confirmable, in seconds (0024). */
const PENDING_ROTATION_TTL_SECONDS = 10 * 60;
/** Recovery codes minted per enrollment. */
const RECOVERY_CODE_COUNT = 10;
/**
 * AES-GCM associated-data purpose for `user_mfa.secret_enc`. Binding the
 * ciphertext to its column means a secret copied into another encrypted
 * column (or vice versa) does not decrypt.
 */
const MFA_ENCRYPTION_PURPOSE = 'user_mfa.secret_enc';

@Injectable()
export class ConsoleAuthService {
  private readonly logger = new Logger('ConsoleAuth');

  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly repo: ConsoleAuthRepository,
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly encryption: EncryptionService,
    private readonly limiter: RateLimiterService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Registers a store owner: signup OTP, then the account, then a session.
   *
   * Shape and password policy were validated by the schema before this runs,
   * so a fixable request never burns the code (the T2.12 ordering rule). A
   * duplicate phone/email surfaces as `PHONE_TAKEN`/`EMAIL_TAKEN` after the
   * OTP proof: the caller proved possession of the phone, and each probing
   * attempt costs a fresh OTP under its cooldown and daily caps, which is
   * what keeps the email answer from becoming a cheap enumeration oracle.
   */
  async register(
    input: ConsoleRegisterBody,
    context: ConsoleAuthContext,
  ): Promise<ConsoleSessionResult> {
    const channel = input.channel ?? 'email';
    await this.otp.verify({
      phone: input.phone,
      email: input.email,
      channel,
      purpose: 'signup',
      code: input.code,
    });

    const passwordHash = await this.passwords.hash(input.password);
    const id = randomUUID();
    const user = await this.db.withTx(id, async (client) => {
      const row = await this.repo.insertStoreOwner(client, {
        id,
        phone: input.phone,
        email: input.email,
        verifiedChannel: channel,
        fullName: input.fullName.trim(),
        passwordHash,
      });
      await this.audit.record(client, {
        actorUserId: row.id,
        action: AUDIT_ACTIONS.login,
        entityType: 'user',
        entityId: row.id,
        data: { method: 'password', purpose: 'register', role: row.role, client: 'web' },
        ip: context.ip,
      });
      return row;
    });

    const pair = await this.sessions.issue(user.id, { client: 'web', ip: context.ip });
    return { pair, user: toConsoleUser(user) };
  }

  /** The login algorithm (spec T2.13). See the file header for the invariants. */
  async login(input: ConsoleLoginBody, context: ConsoleAuthContext): Promise<ConsoleLoginResult> {
    const identifier = parseIdentifier(input.identifier);

    // Both limits before any lookup, so a limited caller learns nothing and
    // spends no Argon2 work on the server's behalf.
    await this.hitLimit(`login:ip:${ipForKey(context.ip)}`, RATE_LIMITS.consoleLoginIp);
    await this.hitLimit(
      `login:id:${sha256Hex(identifier.keyMaterial)}`,
      RATE_LIMITS.consoleLoginIdentifier,
    );

    const user =
      identifier.kind === 'email'
        ? await this.repo.findByEmail(identifier.value)
        : identifier.kind === 'phone'
          ? await this.repo.findByPhone(identifier.value)
          : null;

    if (user === null) {
      // Unknown, malformed, or a mobile-role account: same work, same answer.
      await this.passwords.verifyDummy(input.password);
      throw Errors.invalidCredentials();
    }

    if (user.locked_until !== null && user.locked_until.getTime() > Date.now()) {
      // The lock is not revealed — same dummy work, same 401 — but it is
      // audited, because "why can't I sign in" is answered from the trail.
      await this.passwords.verifyDummy(input.password);
      await this.auditOnly(user.id, AUDIT_ACTIONS.loginBlocked, { reason: 'locked' }, context);
      throw Errors.invalidCredentials();
    }

    const passwordOk =
      user.password_hash === null
        ? await this.passwords.verifyDummy(input.password)
        : await this.passwords.verify(user.password_hash, input.password);

    if (!passwordOk) {
      await this.db.withTx(user.id, async (client) => {
        const { lockedUntil } = await this.repo.recordFailedLogin(
          client,
          user.id,
          MAX_FAILED_LOGINS,
          LOCK_MINUTES,
        );
        await this.audit.record(client, {
          actorUserId: user.id,
          action: AUDIT_ACTIONS.loginFailed,
          entityType: 'user',
          entityId: user.id,
          data: { method: 'password', client: 'web', locked: lockedUntil !== null },
          ip: context.ip,
        });
      });
      throw Errors.invalidCredentials();
    }

    // The password is proved from here on; account state may be named.
    if (user.status === 'suspended') {
      await this.auditOnly(user.id, AUDIT_ACTIONS.loginBlocked, { reason: 'suspended' }, context);
      throw Errors.accountSuspended();
    }
    if (user.status !== 'active') {
      await this.auditOnly(
        user.id,
        AUDIT_ACTIONS.loginBlocked,
        { reason: `status_${user.status}` },
        context,
      );
      throw Errors.invalidCredentials();
    }

    await this.afterCorrectPassword(user, input.password);

    const mfa = await this.repo.findMfa(user.id);
    const mfaEnabled = mfa !== null && mfa.enabled_at !== null;

    if (user.role === 'admin' && !mfaEnabled) {
      // Mandatory MFA: no session exists until enrollment is confirmed.
      const { token } = await this.tokens.signPurposeToken({
        userId: user.id,
        purpose: 'mfa_enroll',
        ttlSeconds: ENROLL_TOKEN_TTL_SECONDS,
      });
      return { kind: 'mfa_enrollment_required', enrollToken: token };
    }
    if (mfaEnabled) {
      const { token } = await this.tokens.signPurposeToken({
        userId: user.id,
        purpose: 'mfa',
        ttlSeconds: MFA_TOKEN_TTL_SECONDS,
      });
      return { kind: 'mfa_required', mfaToken: token };
    }

    const session = await this.completeLogin(user, 'password', context);
    return { kind: 'session', ...session };
  }

  /**
   * Completes a login with a TOTP or recovery code.
   *
   * The `mfaToken` proves the password step; everything else is re-judged
   * here — the account may have been suspended in the five minutes since,
   * and the MFA row is the authority on replay, not the token.
   */
  async loginTotp(
    input: ConsoleLoginTotpBody,
    context: ConsoleAuthContext,
  ): Promise<ConsoleSessionResult> {
    const { userId } = await this.tokens.verifyPurposeToken(input.mfaToken, 'mfa');
    await this.hitLimit(`mfa:${userId}`, RATE_LIMITS.consoleTotp);

    const user = await this.requireConsoleUser(userId, 'mfa');
    const mfa = await this.repo.findMfa(user.id);
    if (mfa === null || mfa.enabled_at === null) throw Errors.mfaInvalid();

    if (input.recoveryCode !== undefined) {
      const consumed = await this.consumeRecoveryCode(user, input.recoveryCode, context);
      if (!consumed) {
        // The password step was proved, so the failure is attributable:
        // audit it like a wrong password (T2.18), never with the code.
        await this.auditOnly(
          user.id,
          AUDIT_ACTIONS.loginFailed,
          { method: 'recovery_code' },
          context,
        );
        throw Errors.mfaInvalid();
      }
      return this.completeLogin(user, 'password+recovery_code', context);
    }

    const step = this.matchCode(mfa, input.code as string);
    if (step === null) {
      await this.auditOnly(user.id, AUDIT_ACTIONS.loginFailed, { method: 'totp' }, context);
      throw Errors.mfaInvalid();
    }

    // The guarded update is the replay check: a code whose step was already
    // spent — including by a concurrent submission of the same code —
    // matches no row and is refused.
    const advanced = await this.db.withTx(user.id, (client) =>
      this.repo.advanceMfaStep(client, user.id, step),
    );
    if (!advanced) {
      await this.auditOnly(
        user.id,
        AUDIT_ACTIONS.loginFailed,
        { method: 'totp', reason: 'replay' },
        context,
      );
      throw Errors.mfaInvalid();
    }

    return this.completeLogin(user, 'password+totp', context);
  }

  /**
   * Starts enrollment: a fresh secret, returned exactly once.
   *
   * Callable with an `enrollToken` (the admin first-login flow) or with a
   * session (an owner/staff member opting in, or anyone rotating).
   *
   * First-time enrollment (no enabled factor) is unchanged: the secret
   * replaces any previous unconfirmed one.
   *
   * Rotation (an enabled factor exists) is a credential replacement, so
   * a session alone is not enough: the caller must re-prove the account
   * password plus the current factor (a TOTP code, whose step is spent
   * so it cannot be replayed at login, or one recovery code, which is
   * consumed). The new secret is stored in the pending columns (0024)
   * and the enabled factor keeps working until confirm swaps it in —
   * an abandoned or attacker-started rotation therefore neither kills
   * the working authenticator nor locks the owner out.
   */
  async enrollStart(
    input: TotpEnrollStartBody,
    caller: AuthenticatedUser | undefined,
    context: ConsoleAuthContext,
  ): Promise<{ otpauthUri: string; secretBase32: string }> {
    const { user, via } = await this.resolveEnrollUser(input.enrollToken, caller);
    await this.hitLimit(`mfa-enroll:${user.id}`, RATE_LIMITS.consoleEnrollStart);

    const existing = await this.repo.findMfa(user.id);
    const rotating = existing !== null && existing.enabled_at !== null;
    if (via === 'enroll_token' && rotating) {
      // The token was minted because no confirmed factor existed; one does
      // now, so this token is stale and must not reset a working enrollment.
      throw Errors.mfaInvalid();
    }
    if (rotating) {
      await this.verifyRotationProof(user, existing, input, context);
    }

    const secret = generateTotpSecret();
    const secretEnc = this.encryption.encrypt(MFA_ENCRYPTION_PURPOSE, secret.base32);
    await this.db.withTx(user.id, async (client) => {
      if (rotating) {
        const stored = await this.repo.setPendingRotationMfa(client, user.id, secretEnc);
        if (!stored) throw Errors.mfaInvalid();
      } else {
        await this.repo.upsertPendingMfa(client, user.id, secretEnc);
      }
    });

    this.logger.log(
      `TOTP enrollment started for ${maskPhone(user.phone)} via ${via} from ${context.ip}`,
    );
    return {
      otpauthUri: totpUri({
        issuer: this.config.TOTP_ISSUER,
        account: user.email ?? user.phone,
        secretBase32: secret.base32,
      }),
      secretBase32: secret.base32,
    };
  }

  /**
   * The rotation gate: password plus current factor, both re-proved.
   *
   * Missing or wrong password is the same `INVALID_CREDENTIALS` as a
   * wrong current password at password change (Argon2 work is spent
   * either way, dummy when no password is presented or stored).
   * Missing/wrong/replayed factor proof is `MFA_INVALID`, rate-limited
   * on its own rotation budget (same numbers as login TOTP, separate
   * bucket so rotation cannot starve login) and audited as a failed
   * login, because the session already attributes the attempt. A TOTP
   * proof spends its step through the guarded advance, exactly like a
   * login code; a recovery proof consumes the code. Nothing about the
   * stored factor changes here — the pending secret is written by the
   * caller only after this returns.
   */
  private async verifyRotationProof(
    user: ConsoleUserRow,
    mfa: MfaRow,
    input: TotpEnrollStartBody,
    context: ConsoleAuthContext,
  ): Promise<void> {
    await this.hitLimit(`mfa-rotation:${user.id}`, RATE_LIMITS.consoleMfaRotation);

    const passwordOk =
      input.password === undefined || user.password_hash === null
        ? await this.passwords.verifyDummy(input.password ?? '')
        : await this.passwords.verify(user.password_hash, input.password);
    if (!passwordOk) {
      await this.auditOnly(
        user.id,
        AUDIT_ACTIONS.loginFailed,
        { method: 'mfa_rotation', reason: 'password' },
        context,
      );
      throw Errors.invalidCredentials();
    }

    if (input.recoveryCode !== undefined) {
      const consumed = await this.consumeRecoveryCode(user, input.recoveryCode, context);
      if (!consumed) {
        await this.auditOnly(
          user.id,
          AUDIT_ACTIONS.loginFailed,
          { method: 'mfa_rotation', reason: 'recovery_code' },
          context,
        );
        throw Errors.mfaInvalid();
      }
      return;
    }

    const step = input.code === undefined ? null : this.matchCode(mfa, input.code);
    if (step === null) {
      await this.auditOnly(
        user.id,
        AUDIT_ACTIONS.loginFailed,
        { method: 'mfa_rotation', reason: 'totp' },
        context,
      );
      throw Errors.mfaInvalid();
    }
    const advanced = await this.db.withTx(user.id, (client) =>
      this.repo.advanceMfaStep(client, user.id, step),
    );
    if (!advanced) {
      await this.auditOnly(
        user.id,
        AUDIT_ACTIONS.loginFailed,
        { method: 'mfa_rotation', reason: 'replay' },
        context,
      );
      throw Errors.mfaInvalid();
    }
  }

  /**
   * Confirms enrollment, mints recovery codes, and completes the login.
   *
   * Two shapes share this: first-time enrollment confirms the
   * unconfirmed `secret_enc`; rotation confirms the pending secret
   * (0024) and the guarded update swaps it in as the enabled secret —
   * until that moment the old factor kept working, so an abandoned
   * rotation strands nobody. A pending rotation older than
   * {@link PENDING_ROTATION_TTL_SECONDS} is stale and refused; starting
   * again (with fresh proof) mints a new one. An enroll token can
   * never confirm a rotation: it was minted only when no factor was
   * enabled.
   *
   * The guarded confirm update, the revocation of any previous enrollment's
   * recovery codes, the new recovery-code inserts and the audit row commit
   * together, so a code can never exist for an enrollment that did not
   * confirm, two concurrent confirms produce exactly one set of recovery
   * codes, and rotation never leaves the old codes alive alongside the new
   * secret (T3.01). Revocation happens at confirm, not at enroll start:
   * an abandoned rotation must not strand the user without the recovery
   * codes that are their way back in — the old codes die at the exact
   * moment their replacements are minted. When the caller also held a
   * session (rotation), that session is revoked once the new one exists:
   * the old authenticator entry and the old session die together.
   */
  async enrollConfirm(
    input: TotpEnrollConfirmBody,
    caller: AuthenticatedUser | undefined,
    context: ConsoleAuthContext,
  ): Promise<ConsoleSessionResult & { recoveryCodes: string[] }> {
    const { user, via } = await this.resolveEnrollUser(input.enrollToken, caller);
    await this.hitLimit(`mfa:${user.id}`, RATE_LIMITS.consoleTotp);

    const mfa = await this.repo.findMfa(user.id);
    if (mfa === null) throw Errors.mfaInvalid();

    const rotating = mfa.enabled_at !== null;
    let pendingSecretEnc: Buffer | null = null;
    if (rotating) {
      if (via === 'enroll_token') throw Errors.mfaInvalid();
      if (
        mfa.pending_secret_enc === null ||
        mfa.pending_created_at === null ||
        mfa.pending_created_at.getTime() + PENDING_ROTATION_TTL_SECONDS * 1000 <= Date.now()
      ) {
        throw Errors.mfaInvalid();
      }
      pendingSecretEnc = mfa.pending_secret_enc;
    }

    const step = this.matchSecret(user.id, pendingSecretEnc ?? mfa.secret_enc, input.code);
    if (step === null) throw Errors.mfaInvalid();

    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
    const codeHashes = recoveryCodes.map((code) => this.recoveryCodeHash(user.id, code));

    await this.db.withTx(user.id, async (client) => {
      const confirmed =
        pendingSecretEnc !== null
          ? await this.repo.confirmRotationMfa(client, {
              userId: user.id,
              pendingSecretEnc,
              step,
            })
          : await this.repo.confirmMfa(client, {
              userId: user.id,
              secretEnc: mfa.secret_enc,
              step,
            });
      if (!confirmed) throw Errors.mfaInvalid();
      const revokedRecoveryCodes = await this.repo.revokeRecoveryCodes(client, user.id);
      await this.repo.insertRecoveryCodes(client, user.id, codeHashes);
      await this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.mfaEnrolled,
        entityType: 'user',
        entityId: user.id,
        data: { role: user.role, client: 'web', revokedRecoveryCodes, rotation: rotating },
        ip: context.ip,
      });
    });

    const session = await this.completeLogin(user, 'password+totp_enroll', context);

    if (caller !== undefined && caller.id === user.id) {
      await this.sessions.revokeSessionForUser(user.id, caller.sessionId, {
        client: 'web',
        ip: context.ip,
      });
    }

    return { ...session, recoveryCodes };
  }

  /**
   * Rotates the refresh cookie into a fresh session.
   *
   * All rotation semantics — reuse detection, family revocation, account
   * state — are `SessionService.rotate`'s. The user object is read back for
   * the response body; the role in the new access token already came from
   * the database row inside the rotation.
   */
  async refresh(
    refreshToken: string | null,
    context: ConsoleAuthContext,
  ): Promise<ConsoleSessionResult> {
    if (!refreshToken) throw Errors.refreshInvalid();
    const pair = await this.sessions.rotate(
      refreshToken,
      { client: 'web', ip: context.ip },
      { roles: ['admin', 'store_owner', 'store_staff'] },
    );
    const verified = await this.tokens.verify(pair.accessToken);
    const user = await this.repo.findById(verified.userId);
    if (user === null) throw Errors.accountUnavailable();
    return { pair, user: toConsoleUser(user) };
  }

  /**
   * Ends the caller's console session. The controller clears the cookies.
   *
   * The role check duplicates `RolesGuard` (T2.14) on purpose: the guard
   * protects the route, this protects the service method for any future
   * internal caller, and the two cannot disagree because both refuse
   * exactly the non-console roles. The same applies to `passwordChange`
   * and the session branch of `resolveEnrollUser` — the enroll-token
   * branch has no guard in front of it at all, so its check in
   * `requireConsoleUser` is load-bearing, not redundant.
   */
  async logout(caller: AuthenticatedUser, context: ConsoleAuthContext): Promise<void> {
    if (!isConsoleRole(caller.role)) throw Errors.forbidden();
    await this.sessions.revokeSessionForUser(caller.id, caller.sessionId, {
      client: 'web',
      ip: context.ip,
    });
  }

  /**
   * Resets a console password with a `reset_password` OTP.
   *
   * Console accounts only: the OTP is consumed first (so the answer reveals
   * nothing to a caller without the code), and a customer/rider phone — or
   * no account — is then the same `OTP_INVALID` as a wrong code. Mobile OTP
   * login is unaffected; customers and riders have no password to reset.
   * A suspended console account may reset (the reset grants no session) but
   * still cannot sign in. Every existing session is revoked: a reset is
   * what a user does when they believe the password is compromised.
   */
  async passwordReset(input: ConsolePasswordResetBody, context: ConsoleAuthContext): Promise<void> {
    const channel = input.channel ?? (input.email ? 'email' : 'sms');
    const identifier = channel === 'email' ? (input.email as string) : (input.phone as string);
    await this.hitLimit(`password-reset:${channel}:${identifier}`, RATE_LIMITS.passwordReset);
    await this.otp.verify({
      phone: input.phone,
      email: input.email,
      channel,
      purpose: 'reset_password',
      code: input.code,
    });

    const user =
      channel === 'email'
        ? await this.repo.findAnyByEmail(identifier)
        : await this.repo.findAnyByPhone(identifier);
    if (
      user === null ||
      !isConsoleRole(user.role) ||
      (user.status !== 'active' && user.status !== 'suspended')
    ) {
      throw Errors.otpInvalid();
    }

    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.db.withTx(user.id, async (client) => {
      const updated = await this.repo.setPasswordHash(client, user.id, passwordHash);
      if (!updated) throw Errors.otpInvalid();
      await this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.passwordReset,
        entityType: 'user',
        entityId: user.id,
        data: { method: 'otp', role: user.role, client: 'web' },
        ip: context.ip,
      });
    });

    await this.sessions.revokeAllForUser(user.id, { client: 'web', ip: context.ip });
  }

  /**
   * Changes the signed-in user's password and revokes every other session.
   *
   * The current session survives — the caller just proved the current
   * password from it. Failed current-password attempts are rate-limited per
   * user but do not feed the login lockout: the lockout defends the login
   * endpoint, and letting a stolen session lock the account would hand the
   * thief a denial-of-service the legitimate user cannot clear.
   */
  async passwordChange(
    caller: AuthenticatedUser,
    input: ConsolePasswordChangeBody,
    context: ConsoleAuthContext,
  ): Promise<void> {
    if (!isConsoleRole(caller.role)) throw Errors.forbidden();
    await this.hitLimit(`password-change:${caller.id}`, RATE_LIMITS.consolePasswordChange);

    const user = await this.repo.findById(caller.id);
    if (user === null) throw Errors.unauthorized();

    // Policy with the phone in context; the schema could not see the phone.
    const failures = checkPasswordPolicy(input.newPassword, { phone: user.phone });
    if (failures.length > 0) {
      throw Errors.validation(failures.map((rule) => ({ field: 'newPassword', rule })));
    }

    const currentOk =
      user.password_hash === null
        ? await this.passwords.verifyDummy(input.currentPassword)
        : await this.passwords.verify(user.password_hash, input.currentPassword);
    if (!currentOk) throw Errors.invalidCredentials();

    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.db.withTx(user.id, async (client) => {
      const updated = await this.repo.setPasswordHash(client, user.id, passwordHash);
      if (!updated) throw Errors.unauthorized();
      await this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.passwordChange,
        entityType: 'user',
        entityId: user.id,
        data: { role: user.role, client: 'web' },
        ip: context.ip,
      });
    });

    await this.sessions.revokeOthersForUser(user.id, caller.sessionId, {
      client: 'web',
      ip: context.ip,
    });
  }

  /**
   * Bookkeeping after a correct password, before any second factor.
   *
   * The failure counter resets now — the password was proved — while
   * `last_login_at` waits for the completed login. A hash minted under
   * weaker Argon2 parameters is upgraded in place, the one moment the
   * plaintext is available.
   */
  private async afterCorrectPassword(user: ConsoleUserRow, password: string): Promise<void> {
    if (user.password_hash !== null && (await this.passwords.needsRehash(user.password_hash))) {
      const upgraded = await this.passwords.hash(password);
      await this.db.withTx(user.id, (client) =>
        this.repo.setPasswordHash(client, user.id, upgraded),
      );
      return;
    }
    if (user.failed_login_count > 0 || user.locked_until !== null) {
      await this.db.withTx(user.id, (client) => this.repo.resetFailedLogins(client, user.id));
    }
  }

  /**
   * Records the completed login and issues the session.
   *
   * Audit and `last_login_at` commit together before issuance, matching the
   * mobile flow's ordering. `SessionService.issue` re-reads the account and
   * refuses a non-active one, so a suspension landing mid-flow still cannot
   * mint a session.
   */
  private async completeLogin(
    user: ConsoleUserRow,
    method: string,
    context: ConsoleAuthContext,
  ): Promise<ConsoleSessionResult> {
    await this.db.withTx(user.id, async (client) => {
      const touched = await this.repo.touchLogin(client, user.id);
      if (!touched) throw Errors.accountUnavailable();
      await this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.login,
        entityType: 'user',
        entityId: user.id,
        data: { method, role: user.role, client: 'web' },
        ip: context.ip,
      });
    });

    const pair = await this.sessions.issue(user.id, { client: 'web', ip: context.ip });
    return { pair, user: toConsoleUser(user) };
  }

  /**
   * Who is enrolling: the enroll token's user, or the session's.
   *
   * When both are presented they must name the same user. A browser holding
   * one account's session cookie while presenting another account's enroll
   * token is either confused or probing; either way the answer is the
   * generic MFA refusal, not a choice between the two identities.
   */
  private async resolveEnrollUser(
    enrollToken: string | undefined,
    caller: AuthenticatedUser | undefined,
  ): Promise<{ user: ConsoleUserRow; via: 'enroll_token' | 'session' }> {
    if (enrollToken !== undefined) {
      const { userId } = await this.tokens.verifyPurposeToken(enrollToken, 'mfa_enroll');
      if (caller !== undefined && caller.id !== userId) throw Errors.mfaInvalid();
      const user = await this.requireConsoleUser(userId, 'mfa');
      return { user, via: 'enroll_token' };
    }
    if (caller === undefined) throw Errors.unauthorized();
    if (!isConsoleRole(caller.role)) throw Errors.forbidden();
    const user = await this.requireConsoleUser(caller.id, 'session');
    return { user, via: 'session' };
  }

  /**
   * Loads a user who must still be a console account in good standing.
   *
   * `via` picks the refusal vocabulary: a purpose-token flow answers
   * `MFA_INVALID` (the token named an account that can no longer complete
   * the step), a session flow answers `UNAUTHORIZED`/`FORBIDDEN`. Suspension
   * is named in both, because the caller has already proved a credential.
   */
  private async requireConsoleUser(
    userId: string,
    via: 'mfa' | 'session',
  ): Promise<ConsoleUserRow> {
    const user = await this.repo.findById(userId);
    if (user === null || !isConsoleRole(user.role)) {
      throw via === 'mfa' ? Errors.mfaInvalid() : Errors.unauthorized();
    }
    if (user.status === 'suspended') throw Errors.accountSuspended();
    if (user.status !== 'active') {
      throw via === 'mfa' ? Errors.mfaInvalid() : Errors.unauthorized();
    }
    return user;
  }

  /**
   * Which step a presented code belongs to, or null.
   *
   * A secret that does not decrypt or decode is a server-side corruption;
   * it is logged at error and answered as a wrong code, because the caller
   * cannot act on the distinction and a 500 would confirm the account's MFA
   * row is unusual.
   */
  private matchCode(mfa: MfaRow, code: string): number | null {
    return this.matchSecret(mfa.user_id, mfa.secret_enc, code);
  }

  /** {@link matchCode} against an explicit ciphertext (the pending rotation secret). */
  private matchSecret(userId: string, secretEnc: Buffer, code: string): number | null {
    let secret: Buffer | null;
    try {
      secret = base32Decode(this.encryption.decrypt(MFA_ENCRYPTION_PURPOSE, secretEnc));
    } catch (error) {
      this.logger.error(
        `Stored TOTP secret for user ${userId} does not decrypt: ${(error as Error).message}`,
      );
      return null;
    }
    if (secret === null) {
      this.logger.error(`Stored TOTP secret for user ${userId} is not valid base32`);
      return null;
    }
    return matchTotpCode(secret, code);
  }

  /**
   * Consumes a recovery code and audits its use, in one transaction.
   * Returns whether the code was spent; the caller audits the failure.
   */
  private async consumeRecoveryCode(
    user: ConsoleUserRow,
    presented: string,
    context: ConsoleAuthContext,
  ): Promise<boolean> {
    const codeHash = this.recoveryCodeHash(user.id, presented);
    const consumed = await this.db.withTx(user.id, async (client) => {
      const ok = await this.repo.consumeRecoveryCode(client, user.id, codeHash);
      if (ok) {
        await this.audit.record(client, {
          actorUserId: user.id,
          action: AUDIT_ACTIONS.recoveryCodeUsed,
          entityType: 'user',
          entityId: user.id,
          data: { role: user.role, client: 'web' },
          ip: context.ip,
        });
      }
      return ok;
    });
    return consumed;
  }

  /**
   * HMAC of a recovery code, bound to the user.
   *
   * A recovery code is high-entropy, but the HMAC key lives outside the
   * database, so a leaked dump does not yield codes that can be checked
   * offline against a wordlist of formats; binding the user id in means the
   * same code text for two users hashes differently.
   */
  private recoveryCodeHash(userId: string, code: string): string {
    const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return hmacSha256Hex(this.config.requireSecret('HMAC_KEY'), `recovery|${userId}|${normalized}`);
  }

  /** Records an audit event that has no other write to commit with. */
  private async auditOnly(
    userId: string,
    action: AuditAction,
    data: Record<string, unknown>,
    context: ConsoleAuthContext,
  ): Promise<void> {
    await this.db.withTx(userId, (client) =>
      this.audit.record(client, {
        actorUserId: userId,
        action,
        entityType: 'user',
        entityId: userId,
        data: { ...data, client: 'web' },
        ip: context.ip,
      }),
    );
  }

  /** One rate-limit hit; throws `RATE_LIMITED` with the retry delay. */
  private async hitLimit(
    key: string,
    rule: { limit: number; windowSeconds: number; failClosed?: boolean },
  ): Promise<void> {
    const decision = await this.limiter.hit(key, rule);
    if (!decision.allowed) throw Errors.rateLimited(decision.retryAfterSeconds);
  }
}

/** A login identifier, classified. `keyMaterial` is what the limiter hashes. */
type Identifier =
  | { kind: 'email'; value: string; keyMaterial: string }
  | { kind: 'phone'; value: string; keyMaterial: string }
  | { kind: 'invalid'; keyMaterial: string };

/**
 * Classifies an identifier as email or phone.
 *
 * Anything containing `@` is treated as an email and looked up in the
 * `citext` column; anything else must normalize as a Nepali mobile. The
 * rate-limit key material is the normalized form, so reformatting the same
 * identifier cannot split the allowance.
 */
function parseIdentifier(raw: string): Identifier {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) {
    return { kind: 'email', value: trimmed, keyMaterial: trimmed.toLowerCase() };
  }
  const phone = normalizeNepaliPhone(trimmed);
  if (phone !== null) return { kind: 'phone', value: phone, keyMaterial: phone };
  return { kind: 'invalid', keyMaterial: trimmed.toLowerCase() };
}

/**
 * One recovery code: 16 characters from an unambiguous alphabet, grouped.
 *
 * The alphabet excludes `0/O` and `1/I/L`, the pairs people misread when
 * copying from paper — which is where recovery codes live. 31^16 is about
 * 79 bits, far beyond guessing under the MFA rate limit.
 */
function generateRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let raw = '';
  for (let i = 0; i < 16; i += 1) raw += alphabet[randomInt(alphabet.length)];
  return [raw.slice(0, 4), raw.slice(4, 8), raw.slice(8, 12), raw.slice(12)].join('-');
}

/**
 * The row as the client may see it, with role/language/status checked
 * against their enums rather than cast — the same rule as mobile auth: a
 * drifted value is a data bug to name, not a response to ship.
 */
function toConsoleUser(user: ConsoleUserRow): ConsoleAuthUser {
  if (!USER_ROLES.includes(user.role as UserRole)) {
    throw Errors.internal(
      `user ${user.id} has role ${JSON.stringify(user.role)}, which is not in USER_ROLES`,
    );
  }
  if (user.preferred_language !== 'en' && user.preferred_language !== 'ne') {
    throw Errors.internal(
      `user ${user.id} has preferred_language ${JSON.stringify(user.preferred_language)}`,
    );
  }
  const statuses = ['pending_verification', 'active', 'suspended', 'deleted'] as const;
  if (!statuses.includes(user.status as (typeof statuses)[number])) {
    throw Errors.internal(`user ${user.id} has status ${JSON.stringify(user.status)}`);
  }
  return {
    id: user.id,
    role: user.role as UserRole,
    fullName: user.full_name,
    phone: maskPhone(user.phone),
    email: user.email,
    preferredLanguage: user.preferred_language,
    status: user.status as ConsoleAuthUser['status'],
  };
}
