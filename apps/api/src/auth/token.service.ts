import { Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify, errors as joseErrors, type JWTPayload } from 'jose';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
import { AppConfig } from '../config/config.module.js';
import { AppError } from '../common/errors/app-error.js';

/**
 * Signing, verifying and reading access tokens.
 *
 * ## Why `jose` and not `@nestjs/jwt`
 *
 * `@nestjs/jwt` wraps `jsonwebtoken`, which is CommonJS and reaches for Node's
 * `crypto` in ways that work but drag a second JWT implementation into an ESM
 * project (ADR 0002). `jose` is ESM-native and built on WebCrypto, and it pins
 * the algorithm explicitly on both sign and verify — which is the one thing this
 * file must not get wrong.
 *
 * ## The algorithm is pinned, never read from the token
 *
 * `jwtVerify(..., { algorithms: ['HS256'] })` refuses `alg: none` and refuses an
 * RSA public key offered as an HMAC secret (the classic "alg confusion" attack:
 * a server that trusts the header's `alg` will verify an HS256 token using its
 * own RSA *public* key as the shared secret, which an attacker also has). The
 * algorithm is a property of this deployment, not of the message.
 *
 * ## Every rejection is the same answer
 *
 * Expired, tampered, wrong issuer, wrong audience, wrong algorithm and
 * unparseable all become `UNAUTHORIZED`. A client cannot act on the difference,
 * and a distinction here is an oracle that tells an attacker how close a forgery
 * was. The reason is logged once, at debug, with the token's id — never the
 * token.
 */

/** The claims this API puts in an access token. */
export interface AccessTokenClaims {
  /** `sub`: the user id. */
  userId: string;
  role: UserRole;
  /** `sid`: the refresh-token family. Revoking a family invalidates its tokens. */
  sessionId: string;
}

/** What a verified token reveals. */
export interface VerifiedAccessToken extends AccessTokenClaims {
  /** Token id, for correlating a rejection with a log line without the token. */
  jti: string;
  issuedAt: Date;
  expiresAt: Date;
}

/**
 * The two short-lived console-login tokens that are not sessions (T2.13).
 *
 * `mfa` proves the password step passed and a second factor is owed;
 * `mfa_enroll` proves the password step passed for an admin who has no
 * confirmed second factor yet and must enroll one before any session exists.
 * Both are signed with the same key and issuer/audience as access tokens and
 * are separated by the `purpose` claim alone — which is why `verify` refuses
 * any token carrying a `purpose`, and `verifyPurposeToken` refuses any token
 * whose purpose is not exactly the one expected. An access token presented
 * as an MFA token (no purpose) and an MFA token presented as an access token
 * (a purpose, and no `role`/`sid`) are both refused, and the tests forge
 * both directions.
 */
export type TokenPurpose = 'mfa' | 'mfa_enroll';

/** What a verified purpose token reveals: whose login it belongs to. */
export interface VerifiedPurposeToken {
  userId: string;
  purpose: TokenPurpose;
  jti: string;
  expiresAt: Date;
}

@Injectable()
export class TokenService {
  constructor(private readonly config: AppConfig) {}

  /** Seconds an access token is valid for. The response's `expiresIn`. */
  get accessTtlSeconds(): number {
    return this.config.JWT_ACCESS_TTL_SECONDS;
  }

  /**
   * Mints an access token.
   *
   * `jti` is a fresh random id per token even though two tokens for the same
   * user and second are otherwise identical: a deny-list keyed by `jti` needs
   * them to be distinguishable, and a log line that says "this token" needs a
   * name that is not the token.
   */
  async sign(claims: AccessTokenClaims): Promise<{ token: string; expiresIn: number }> {
    const secret = this.secret();
    const now = Math.floor(Date.now() / 1000);
    const expiresIn = this.accessTtlSeconds;

    const token = await new SignJWT({
      role: claims.role,
      sid: claims.sessionId,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.userId)
      .setIssuer(this.config.JWT_ISSUER)
      .setAudience(this.config.JWT_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + expiresIn)
      .setJti(crypto.randomUUID())
      .sign(secret);

    return { token, expiresIn };
  }

  /**
   * Verifies a token and returns its claims.
   *
   * Throws `UNAUTHORIZED` for every failure. Callers never see why, and the
   * distinction never reaches the client — but it is kept in the log, because an
   * operator debugging "everyone is logged out" needs to know whether the clock
   * or the secret is wrong.
   */
  async verify(token: string): Promise<VerifiedAccessToken> {
    const secret = this.secret();

    let payload: JWTPayload;
    try {
      const result = await jwtVerify(token, secret, {
        // Pinned. A token that says `alg: none` or `alg: RS256` is rejected
        // before its signature is even considered.
        algorithms: ['HS256'],
        issuer: this.config.JWT_ISSUER,
        audience: this.config.JWT_AUDIENCE,
        // A token without `exp` is a permanent credential, and `jose` does not
        // require one by default — measured: a correctly signed token with no
        // `exp` verified successfully. `requiredClaims` makes every claim this
        // API depends on mandatory *before* the signature result is used, so a
        // token minted by some other service that shares the secret, or by a
        // future version that stops setting `exp`, cannot authenticate.
        requiredClaims: ['sub', 'role', 'sid', 'jti', 'exp', 'iat'],
        // A small allowance for clock skew between instances. `jose` defaults
        // to zero, which makes two servers a second apart disagree about a
        // token that is otherwise valid.
        clockTolerance: 5,
      });
      payload = result.payload;
    } catch (error) {
      throw this.rejection(error);
    }

    // A purpose token is not a session. It carries no `role`/`sid`, so
    // `requiredClaims` already refuses it; this explicit check keeps that
    // true if a future purpose token grows those claims for another reason.
    if (payload.purpose !== undefined) {
      throw this.rejection(new Error('purpose token presented as an access token'));
    }

    // `requiredClaims` proved presence; this proves type. A token with
    // `role: 42` would otherwise reach the authorization guard as a truthy
    // number that matches no role, which is a confusing 403 rather than a
    // rejection.
    const userId: unknown = payload.sub;
    const role: unknown = payload.role;
    const sessionId: unknown = payload.sid;
    const jti: unknown = payload.jti;
    const issuedAt: unknown = payload.iat;
    const expiresAt: unknown = payload.exp;

    if (
      typeof userId !== 'string' ||
      typeof role !== 'string' ||
      typeof sessionId !== 'string' ||
      typeof jti !== 'string' ||
      typeof issuedAt !== 'number' ||
      typeof expiresAt !== 'number'
    ) {
      throw this.rejection(new Error('access token claims have the wrong types'));
    }
    if (!USER_ROLES.includes(role as UserRole)) {
      // A role this API does not define. Casting it would defer the mistake to
      // the guard, where it looks like an authorization bug.
      throw this.rejection(new Error(`unknown role ${JSON.stringify(role)}`));
    }

    return {
      userId,
      role: role as UserRole,
      sessionId,
      jti,
      issuedAt: new Date(issuedAt * 1000),
      expiresAt: new Date(expiresAt * 1000),
    };
  }

  /**
   * Mints a purpose token (see `TokenPurpose`).
   *
   * Deliberately minimal claims — `sub` and `purpose`, no role and no
   * session id: the token authorizes exactly one next step for exactly one
   * user, and every extra claim is a thing a future verifier might start
   * trusting. The caller sets the lifetime (5 minutes for `mfa`, 10 for
   * `mfa_enroll`, per the spec); there is no default to get wrong.
   */
  async signPurposeToken(input: {
    userId: string;
    purpose: TokenPurpose;
    ttlSeconds: number;
  }): Promise<{ token: string; expiresIn: number }> {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ purpose: input.purpose })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(input.userId)
      .setIssuer(this.config.JWT_ISSUER)
      .setAudience(this.config.JWT_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + input.ttlSeconds)
      .setJti(crypto.randomUUID())
      .sign(this.secret());
    return { token, expiresIn: input.ttlSeconds };
  }

  /**
   * Verifies a purpose token for exactly one expected purpose.
   *
   * Every failure — expired, tampered, wrong purpose, an access token (which
   * has no purpose claim at all) — is the same `MFA_INVALID`. The caller is
   * mid-login and already proved the password; what it must not learn is
   * which part of the second step it got wrong.
   */
  async verifyPurposeToken(
    token: string,
    expectedPurpose: TokenPurpose,
  ): Promise<VerifiedPurposeToken> {
    let payload: JWTPayload;
    try {
      const result = await jwtVerify(token, this.secret(), {
        algorithms: ['HS256'],
        issuer: this.config.JWT_ISSUER,
        audience: this.config.JWT_AUDIENCE,
        requiredClaims: ['sub', 'purpose', 'jti', 'exp', 'iat'],
        clockTolerance: 5,
      });
      payload = result.payload;
    } catch (error) {
      throw this.purposeRejection(error);
    }

    const userId: unknown = payload.sub;
    const purpose: unknown = payload.purpose;
    const jti: unknown = payload.jti;
    const expiresAt: unknown = payload.exp;
    if (
      typeof userId !== 'string' ||
      purpose !== expectedPurpose ||
      typeof jti !== 'string' ||
      typeof expiresAt !== 'number'
    ) {
      throw this.purposeRejection(
        new Error(`purpose token is not a ${expectedPurpose} token for a user`),
      );
    }

    return { userId, purpose: expectedPurpose, jti, expiresAt: new Date(expiresAt * 1000) };
  }

  /** The one answer to a bad purpose token, with the reason kept for the log. */
  private purposeRejection(error: unknown): AppError {
    const reason =
      error instanceof joseErrors.JWTExpired
        ? 'expired'
        : error instanceof Error
          ? error.message
          : 'unknown';
    return new AppError('MFA_INVALID', undefined, {
      cause: `purpose token rejected: ${reason}`,
    });
  }

  /**
   * Reads the secret, refusing to run without one.
   *
   * `requireSecret` rather than the raw getter: `JWT_ACCESS_SECRET` is optional
   * in the schema so the API can boot before auth is configured, but signing
   * with `undefined` would produce tokens signed with the string `"undefined"` —
   * forgeable by anyone who guessed the default. Failing here names the variable
   * instead.
   */
  private secret(): Uint8Array {
    return new TextEncoder().encode(this.config.requireSecret('JWT_ACCESS_SECRET'));
  }

  /** Turns a `jose` failure into the one answer, keeping the reason for the log. */
  private rejection(error: unknown): AppError {
    // `errors.JWTExpired` and friends are the only distinction kept, and only
    // for the log message; the thrown error is always UNAUTHORIZED.
    const reason =
      error instanceof joseErrors.JWTExpired
        ? 'expired'
        : error instanceof joseErrors.JWTClaimValidationFailed
          ? `claim ${error.claim}`
          : error instanceof joseErrors.JWSSignatureVerificationFailed
            ? 'bad signature'
            : error instanceof Error
              ? error.message
              : 'unknown';

    // `cause` reaches the log through the exception filter and is never
    // serialised into the response, so an operator can tell a failed forgery
    // apart without the client learning anything.
    return new AppError('UNAUTHORIZED', undefined, {
      cause: `access token rejected: ${reason}`,
    });
  }
}
