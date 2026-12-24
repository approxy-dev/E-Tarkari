import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { Errors } from '../common/errors/app-error.js';
import { maskPhone } from '../common/logging/mask.js';
import type { WebAuthUser, WebOtpVerifyBody } from '../openapi/schemas/web-auth.schema.js';
import { MobileAuthRepository, type MobileUserRow } from './mobile-auth.repository.js';
import {
  MobileAuthService,
  WEB_OTP_SURFACE,
  type MobileAuthContext,
} from './mobile-auth.service.js';
import { SessionService, type TokenPair } from './session.service.js';
import { TokenService } from './token.service.js';

/**
 * Customer web authentication over OTP (T8.02, closing G15).
 *
 * This service is deliberately thin: the OTP exchange itself — validation
 * before the code is spent, anti-enumeration answers, signup racing an
 * existing phone, audit — is `MobileAuthService.verifyOtp` run on the web
 * surface (`WEB_OTP_SURFACE`: sessions issued with `client='web'`, customer
 * role only). What lives here is only what differs from mobile:
 *
 *   - signup always creates a `customer` (the schema has no role field);
 *   - refresh reads the refresh *cookie* (the controller extracts it) and
 *     rotates through `SessionService` bound to the customer audience, so
 *     a console session — also `client='web'` — cannot rotate here, and a
 *     customer session cannot rotate through the console endpoint;
 *   - logout revokes the caller's session family; the controller clears
 *     the cookies.
 *
 * A non-customer account (rider, store owner, admin) presenting a valid
 * code gets `OTP_INVALID`, the same answer as a wrong code: the caller
 * proved the phone, but confirming which kind of account the number
 * belongs to would be a targeting hint, and each such surface already has
 * its own door. Suspension alone is named (`ACCOUNT_SUSPENDED`), as on
 * mobile. The refusal is audited `auth.login_blocked` with reason
 * `role_not_web` by the shared service.
 */

/** A completed login or refresh: the pair for the cookies, the user for the body. */
export interface WebSessionResult {
  pair: TokenPair;
  user: WebAuthUser;
}

@Injectable()
export class WebAuthService {
  constructor(
    private readonly otpAuth: MobileAuthService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly repo: MobileAuthRepository,
  ) {}

  /** Verifies a code and returns a cookie session for the controller to set. */
  async verifyOtp(body: WebOtpVerifyBody, context: MobileAuthContext): Promise<WebSessionResult> {
    const result = await this.otpAuth.verifyOtp(
      {
        identifier: body.identifier,
        phone: body.phone,
        email: body.email,
        channel: body.channel,
        purpose: body.purpose,
        code: body.code,
        fullName: body.fullName,
        // Signup on this surface is a customer by definition; login carries
        // no role (the shared shape check rejects one there).
        role: body.purpose === 'signup' ? 'customer' : undefined,
        preferredLanguage: body.preferredLanguage,
      },
      context,
      WEB_OTP_SURFACE,
    );
    const { accessToken, refreshToken, expiresIn, user } = result;
    return {
      pair: { accessToken, refreshToken, expiresIn },
      user: toWebAuthUser(user),
    };
  }

  /**
   * Rotates the refresh cookie into a fresh session. Rotation semantics —
   * reuse detection, family revocation, account state, and the
   * client/role audience binding — are `SessionService.rotate`'s; the user
   * object is read back for the response body, as on the console surface.
   */
  async refresh(
    refreshToken: string | null,
    context: MobileAuthContext,
  ): Promise<WebSessionResult> {
    if (!refreshToken) throw Errors.refreshInvalid();
    const pair = await this.sessions.rotate(
      refreshToken,
      { client: 'web', ip: context.ip },
      { roles: ['customer'] },
    );
    const verified = await this.tokens.verify(pair.accessToken);
    const user = await this.repo.findById(verified.userId);
    if (user === null) throw Errors.accountUnavailable();
    return { pair, user: toWebAuthUserFromRow(user) };
  }

  /**
   * Ends the caller's web session. The role check duplicates `RolesGuard`
   * on purpose, mirroring the console logout: the guard protects the
   * route, this protects the method for any future internal caller.
   */
  async logout(caller: AuthenticatedUser, context: MobileAuthContext): Promise<void> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    await this.sessions.revokeSessionForUser(caller.id, caller.sessionId, {
      client: 'web',
      ip: context.ip,
    });
  }
}

/**
 * The verified user as the web store may see them. The shared service has
 * already refused every non-customer, so the role narrowing here is a
 * checked assertion, not a cast: if it ever fires, the surface wiring —
 * not the user — is wrong, and no session body should be shaped from it.
 */
function toWebAuthUser(user: {
  id: string;
  role: string;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLanguage: 'en' | 'ne';
  status: WebAuthUser['status'];
}): WebAuthUser {
  if (user.role !== 'customer') {
    throw Errors.internal(`web session issued for role ${JSON.stringify(user.role)}`);
  }
  return { ...user, role: 'customer' };
}

/** The refresh read-back row as the web store may see it; phone masked. */
function toWebAuthUserFromRow(row: MobileUserRow): WebAuthUser {
  if (row.preferred_language !== 'en' && row.preferred_language !== 'ne') {
    throw Errors.internal(
      `user ${row.id} has preferred_language ${JSON.stringify(row.preferred_language)}`,
    );
  }
  const statuses = ['pending_verification', 'active', 'suspended', 'deleted'] as const;
  if (!statuses.includes(row.status as (typeof statuses)[number])) {
    throw Errors.internal(`user ${row.id} has status ${JSON.stringify(row.status)}`);
  }
  return toWebAuthUser({
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    phone: maskPhone(row.phone),
    email: row.email,
    preferredLanguage: row.preferred_language,
    status: row.status as WebAuthUser['status'],
  });
}
