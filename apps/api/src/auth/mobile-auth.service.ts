import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
import { AUDIT_ACTIONS, AuditService } from '../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../common/errors/app-error.js';
import { maskPhone } from '../common/logging/mask.js';
import { DbService } from '../db/db.service.js';
import { MobileAuthRepository, type MobileUserRow } from './mobile-auth.repository.js';
import {
  normalizeEmail,
  OtpService,
  type OtpChannel,
  type OtpRequestResult,
} from './otp.service.js';
import { SessionService, type TokenPair } from './session.service.js';

/**
 * OTP authentication for the phone-first surfaces: mobile (T2.12, customer
 * and rider, bearer tokens) and the customer web store (T8.02, customer
 * only, cookie session via `WebAuthService`).
 *
 * The two surfaces share this service through {@link OtpAuthSurface} — which
 * client the session is issued to and which roles may use the surface — so
 * the ordering rule below, the anti-enumeration answers and the audit trail
 * cannot drift between them. Everything surface-specific (how the session
 * reaches the client) stays in the controllers.
 *
 * ## The ordering rule this file exists to get right
 *
 * Validation first, OTP second, account state last:
 *
 *   1. **Shape** (role is customer/rider, signup has a name) is checked before
 *      the code is touched, so a malformed request is a 422 the client can
 *      fix and retry with the *same* code. Burning a single-use code on a
 *      request that could never succeed would punish exactly the user who
 *      mistyped their name.
 *   2. **The OTP** is verified and consumed next. Until it succeeds, nothing
 *      about the account is revealed: a wrong code for a suspended account, a
 *      console account and a non-existent account are all `OTP_INVALID`.
 *   3. **Account state** is judged only after the caller has proved possession
 *      of the phone. That is what makes `403 ACCOUNT_SUSPENDED` safe to
 *      return: it is told to the account holder, not to anyone who knows the
 *      number. The code is spent by then, which is correct — it was a
 *      credential for this attempt, and a suspended account cannot use a
 *      fresh one either (the request endpoint suppresses the send).
 *
 * `reset_password` is refused at step 1. The purpose is requestable because
 * the console reset flow (T2.13) consumes it; a mobile verify that minted a
 * session from a reset code would turn a password-reset credential into a
 * login credential and collapse the purpose separation in the OTP hash.
 *
 * ## Signup racing an existing phone
 *
 * The request endpoint suppresses a signup code when an account already
 * exists, so a valid signup code normally means the phone was free when it
 * was issued. If the account appears between request and verify (a second
 * device, a retry that actually succeeded), the insert hits `uq_users_phone`
 * and the flow continues as a login for that account, with the usual state
 * checks. The alternative — `PHONE_TAKEN` after a correct code — would tell
 * the holder of the phone that their own number is taken, by themselves.
 */

export interface MobileOtpRequestInput {
  phone?: string;
  email?: string;
  channel?: OtpChannel;
  purpose: 'signup' | 'login' | 'reset_password';
  language?: 'en' | 'ne';
}

export interface MobileOtpVerifyInput {
  phone?: string;
  email?: string;
  channel?: OtpChannel;
  purpose: 'signup' | 'login';
  code: string;
  fullName?: string;
  role?: 'customer' | 'rider';
  preferredLanguage?: 'en' | 'ne';
  deviceInfo?: string;
}

/** Where the request came from, as far as it can be known. */
export interface MobileAuthContext {
  ip: string;
}

/** The user object the client receives. The phone is masked, always. */
export interface MobileAuthUser {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string;
  preferredLanguage: 'en' | 'ne';
  status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
}

export interface MobileAuthResult extends TokenPair {
  user: MobileAuthUser;
}

/** Roles that may sign in through the mobile OTP flow. */
const MOBILE_ROLES: ReadonlySet<string> = new Set(['customer', 'rider']);

/**
 * Which OTP surface a verify is for: the session client to issue to, the
 * roles allowed through it, and the audit reason for a proved-OTP refusal
 * on role. Mobile is the default everywhere; the web surface narrows the
 * roles to customer only (riders work from the mobile app; a rider account
 * presenting a valid code on the web gets the same `OTP_INVALID` as a
 * console account does on mobile, audited as `role_not_web`).
 */
export interface OtpAuthSurface {
  client: 'mobile' | 'web';
  roles: ReadonlySet<string>;
  blockedRoleReason: string;
}

export const MOBILE_OTP_SURFACE: OtpAuthSurface = {
  client: 'mobile',
  roles: MOBILE_ROLES,
  blockedRoleReason: 'role_not_mobile',
};

export const WEB_OTP_SURFACE: OtpAuthSurface = {
  client: 'web',
  roles: new Set(['customer']),
  blockedRoleReason: 'role_not_web',
};

@Injectable()
export class MobileAuthService {
  private readonly logger = new Logger('MobileAuth');

  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly repo: MobileAuthRepository,
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Requests a code. The anti-enumeration behaviour — identical body for
   * known and unknown phones, suppressed sends, cooldown, daily caps — is
   * `OtpService`'s; this only supplies the defaults the HTTP layer leaves
   * optional. The SMS language defaults to Nepali, matching the database
   * default for `preferred_language`.
   */
  requestOtp(input: MobileOtpRequestInput, context: MobileAuthContext): Promise<OtpRequestResult> {
    return this.otp.request({
      phone: input.phone,
      email: input.email,
      channel: input.channel,
      purpose: input.purpose,
      ip: context.ip,
      language: input.language ?? 'ne',
    });
  }

  /**
   * Verifies a code and returns a session.
   *
   * The input type already excludes `reset_password` and non-mobile roles;
   * the runtime checks below repeat that because this service is also a
   * boundary for internal callers, and a cast at some future call site must
   * not become a privilege-escalation path. Both checks run before the OTP
   * is consumed.
   */
  async verifyOtp(
    input: MobileOtpVerifyInput,
    context: MobileAuthContext,
    surface: OtpAuthSurface = MOBILE_OTP_SURFACE,
  ): Promise<MobileAuthResult> {
    this.assertVerifyShape(input, surface);

    // Consumes the code on success, spends an attempt on failure. The phone
    // arrives normalized from the schema; `OtpService` normalizes again, so
    // an internal caller passing a domestic spelling still works.
    const channel: OtpChannel = input.channel ?? (input.email ? 'email' : 'sms');
    await this.otp.verify({
      phone: input.phone,
      email: input.email,
      channel,
      purpose: input.purpose,
      code: input.code,
    });

    const user =
      input.purpose === 'signup'
        ? await this.signupOrLogin(input, channel, context, surface)
        : await this.loginByIdentifier(input, channel, context, surface);

    const pair = await this.sessions.issue(user.id, {
      client: surface.client,
      deviceInfo: cleanDeviceInfo(input.deviceInfo),
      ip: context.ip,
    });

    return { ...pair, user: toMobileAuthUser(user) };
  }

  /**
   * Rotates a refresh token. All of the semantics — reuse detection, family
   * revocation, account-state checks — are `SessionService.rotate`'s; the
   * mobile surface only fixes the client type so a console refresh token
   * chain and a mobile one are distinguishable in the row.
   */
  refresh(refreshToken: string, context: MobileAuthContext): Promise<TokenPair> {
    return this.sessions.rotate(
      refreshToken,
      { client: 'mobile', ip: context.ip },
      { roles: ['customer', 'rider'] },
    );
  }

  /**
   * Ends the caller's current session, and optionally one more.
   *
   * Semantics, in order:
   *
   *   1. A presented `pushToken` is unregistered for this user first, while
   *      the access token is still valid, so a failure later can be retried
   *      with the same credentials.
   *   2. A presented `refreshToken` belonging to this user ends that family
   *      (the "log out the other device whose token I still hold" case). One
   *      belonging to someone else, or to nobody, is ignored — logout answers
   *      204 either way and reveals nothing about the token.
   *   3. The session named by the access token (`sid`) is always ended,
   *      unless step 2 already ended it. Ending only the presented token
   *      would leave the current session's refresh chain alive whenever the
   *      client presented a stale or rotated token, which is precisely the
   *      state a client that lost track of its tokens is in.
   *
   * Idempotent throughout: every step is a no-op when its target is already
   * gone, so a retried logout after a dropped response still succeeds — with
   * a *fresh* access token, since the old one is deny-listed by step 3.
   */
  async logout(
    caller: AuthenticatedUser,
    input: { refreshToken?: string; pushToken?: string },
    context: MobileAuthContext,
  ): Promise<void> {
    const sessionContext = { client: 'mobile' as const, ip: context.ip };

    if (input.pushToken) {
      await this.db.withTx(caller.id, (client) =>
        this.repo.deleteDeviceToken(client, caller.id, input.pushToken as string),
      );
    }

    let currentEnded = false;
    if (input.refreshToken) {
      const familyId = await this.sessions.revokeRefreshTokenForUser(
        caller.id,
        input.refreshToken,
        sessionContext,
      );
      currentEnded = familyId === caller.sessionId;
    }

    if (!currentEnded) {
      await this.sessions.revokeSessionForUser(caller.id, caller.sessionId, sessionContext);
    }
  }

  /**
   * Ends every session of the caller, including the one making the request.
   * Device push tokens are left registered: this endpoint takes no token to
   * unregister, and T2.16 owns the device lifecycle.
   */
  async logoutAll(caller: AuthenticatedUser, context: MobileAuthContext): Promise<void> {
    await this.sessions.revokeAllForUser(caller.id, { client: 'mobile', ip: context.ip });
  }

  /**
   * Shape checks that must pass before the OTP is spent.
   *
   * The HTTP schema enforces the same rules; repeating them here keeps the
   * service safe for a caller that bypasses the pipe, at the cost of two
   * small lists that the tests hold in agreement.
   */
  private assertVerifyShape(input: MobileOtpVerifyInput, surface: OtpAuthSurface): void {
    const purpose: string = input.purpose;
    if (purpose !== 'signup' && purpose !== 'login') {
      throw Errors.validation([{ field: 'purpose', rule: 'not_allowed' }]);
    }

    if (purpose === 'signup') {
      const fields: Array<{ field: string; rule: string }> = [];
      // Registration requires BOTH email and mobile, whichever
      // channel proves possession now.
      if (!input.phone || normalizeNepaliPhone(input.phone) === null) {
        fields.push({ field: 'phone', rule: input.phone ? 'phone_invalid' : 'required' });
      }
      if (!input.email || normalizeEmail(input.email) === null) {
        fields.push({ field: 'email', rule: input.email ? 'email_invalid' : 'required' });
      }
      const fullName = input.fullName?.trim() ?? '';
      if (fullName.length < 2 || fullName.length > 100) {
        fields.push({
          field: 'fullName',
          rule: fullName.length === 0 ? 'required' : 'invalid',
        });
      }
      if (input.role === undefined) {
        fields.push({ field: 'role', rule: 'required' });
      } else if (!surface.roles.has(input.role)) {
        // `admin`, `store_owner`, `store_staff`: never self-registered here.
        // On the web surface `rider` is refused the same way (T8.02).
        fields.push({ field: 'role', rule: 'not_allowed' });
      }
      if (fields.length > 0) throw Errors.validation(fields);
      return;
    }

    const fields: Array<{ field: string; rule: string }> = (
      ['fullName', 'role', 'preferredLanguage'] as const
    )
      .filter((field) => input[field] !== undefined)
      .map((field) => ({ field, rule: 'not_allowed' }));
    const channel: OtpChannel = input.channel ?? (input.email ? 'email' : 'sms');
    if (channel === 'email' && (!input.email || normalizeEmail(input.email) === null)) {
      fields.push({ field: 'email', rule: input.email ? 'email_invalid' : 'required' });
    }
    if (channel === 'sms' && (!input.phone || normalizeNepaliPhone(input.phone) === null)) {
      fields.push({ field: 'phone', rule: input.phone ? 'phone_invalid' : 'required' });
    }
    if (fields.length > 0) throw Errors.validation(fields);
  }

  /**
   * The phone in the canonical form the database stores.
   *
   * `OtpService.verify` has already accepted the number, so normalization
   * cannot fail here in practice; if it somehow does, the answer is the same
   * `OTP_INVALID` as a wrong code rather than a 422 that distinguishes the
   * branch.
   */
  private normalizedPhone(phone: string): string {
    const normalized = normalizeNepaliPhone(phone);
    if (normalized === null) throw Errors.otpInvalid();
    return normalized;
  }

  /**
   * Creates the account, or logs into the one that won the race.
   *
   * The insert and its `auth.login` audit row commit together, with the new
   * user as the actor. `last_login_at` is set by the insert itself, so the
   * "always touch the login" step of the login path has no separate update
   * to do here.
   */
  private async signupOrLogin(
    input: MobileOtpVerifyInput,
    channel: OtpChannel,
    context: MobileAuthContext,
    surface: OtpAuthSurface,
  ): Promise<MobileUserRow> {
    const phone = this.normalizedPhone(input.phone as string);
    const email = normalizeEmail(input.email as string) as string;
    const id = randomUUID();
    // Shape was asserted before the OTP was spent, so these are present.
    const fullName = (input.fullName as string).trim();
    const role = input.role as 'customer' | 'rider';
    const preferredLanguage = input.preferredLanguage ?? 'ne';

    try {
      return await this.db.withTx(id, async (client) => {
        const user = await this.repo.insertUser(client, {
          id,
          phone,
          email,
          verifiedChannel: channel,
          fullName,
          role,
          preferredLanguage,
        });
        await this.audit.record(client, {
          actorUserId: user.id,
          action: AUDIT_ACTIONS.login,
          entityType: 'user',
          entityId: user.id,
          data: {
            method: 'otp',
            channel,
            purpose: 'signup',
            role: user.role,
            client: surface.client,
          },
          ip: context.ip,
        });
        return user;
      });
    } catch (error) {
      if (
        !(error instanceof AppError) ||
        (error.code !== 'PHONE_TAKEN' && error.code !== 'EMAIL_TAKEN')
      ) {
        throw error;
      }
      // The account appeared between the OTP request and this verify. The
      // caller proved possession of the verified identifier, so this is a
      // login — with the existing account's role, not the requested one.
      // Only log in when the raced account matches BOTH identifiers;
      // otherwise the other identifier belongs to someone else.
      const existing =
        channel === 'email'
          ? await this.repo.findByEmail(email)
          : await this.repo.findByPhone(phone);
      if (!existing || existing.phone !== phone || existing.email?.toLowerCase() !== email) {
        throw error;
      }
      this.logger.log(`Signup for ${maskPhone(phone)} raced an existing account; logging in`);
      return this.login(existing, channel, context, surface);
    }
  }

  /**
   * Logs an existing account in, after the OTP has been consumed.
   *
   * Every refusal except suspension is `OTP_INVALID`: not found, a role
   * outside the surface (console roles sign in through the console, riders
   * through mobile only, and
   * confirming that a phone belongs to one would be a targeting hint), and
   * any non-active status other than suspended. Suspension alone is named,
   * because the spec requires it and the caller has just proved the phone
   * is theirs.
   *
   * Rider KYC is deliberately not consulted: a rider must be able to sign
   * in to submit KYC in the first place.
   */
  private async loginByIdentifier(
    input: MobileOtpVerifyInput,
    channel: OtpChannel,
    context: MobileAuthContext,
    surface: OtpAuthSurface,
  ): Promise<MobileUserRow> {
    const user =
      channel === 'email'
        ? await this.repo.findByEmail(normalizeEmail(input.email as string) as string)
        : await this.repo.findByPhone(this.normalizedPhone(input.phone as string));
    if (user === null) throw Errors.otpInvalid();
    return this.login(user, channel, context, surface);
  }

  private async login(
    user: MobileUserRow,
    channel: OtpChannel,
    context: MobileAuthContext,
    surface: OtpAuthSurface,
  ): Promise<MobileUserRow> {
    // The OTP was proved, so a refusal on account state is attributable and
    // audited `auth.login_blocked` (T2.18) — the mobile mirror of the
    // console login's blocked rows. The answer to the caller does not
    // change: only the trail learns the reason.
    if (!surface.roles.has(user.role)) {
      await this.auditBlocked(user, surface.blockedRoleReason, context, surface);
      throw Errors.otpInvalid();
    }
    if (user.status === 'suspended') {
      await this.auditBlocked(user, 'suspended', context, surface);
      throw Errors.accountSuspended();
    }
    if (user.status !== 'active') {
      await this.auditBlocked(user, `status_${user.status}`, context, surface);
      throw Errors.otpInvalid();
    }

    await this.db.withTx(user.id, async (client) => {
      const touched = await this.repo.touchLogin(client, user.id);
      if (!touched) {
        // Deleted between the lookup and the update. Refuse inside the
        // transaction so no audit row claims a login that did not happen.
        throw Errors.otpInvalid();
      }
      await this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.login,
        entityType: 'user',
        entityId: user.id,
        data: { method: 'otp', channel, purpose: 'login', role: user.role, client: surface.client },
        ip: context.ip,
      });
    });

    return user;
  }

  /** Records an `auth.login_blocked` row for a proved-OTP refusal (T2.18). */
  private async auditBlocked(
    user: MobileUserRow,
    reason: string,
    context: MobileAuthContext,
    surface: OtpAuthSurface,
  ): Promise<void> {
    await this.db.withTx(user.id, (client) =>
      this.audit.record(client, {
        actorUserId: user.id,
        action: AUDIT_ACTIONS.loginBlocked,
        entityType: 'user',
        entityId: user.id,
        data: { method: 'otp', reason, role: user.role, client: surface.client },
        ip: context.ip,
      }),
    );
  }
}

/** Trims a device label, treating an empty one as absent. */
function cleanDeviceInfo(deviceInfo: string | undefined): string | null {
  const trimmed = deviceInfo?.trim() ?? '';
  return trimmed.length > 0 ? trimmed.slice(0, 255) : null;
}

/**
 * The row as the client may see it.
 *
 * Role and language are checked against their enums rather than cast: a
 * value outside them means the schema and the code have drifted, and putting
 * it in a response (or a token) would defer the failure to somewhere it
 * looks like a client bug.
 */
function toMobileAuthUser(user: MobileUserRow): MobileAuthUser {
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
    preferredLanguage: user.preferred_language,
    status: user.status as MobileAuthUser['status'],
  };
}
