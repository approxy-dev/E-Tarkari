import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  ConsoleEmptyBodySchema,
  ConsoleLoginBodySchema,
  ConsoleLoginResponseSchema,
  ConsoleLoginTotpBodySchema,
  ConsolePasswordChangeBodySchema,
  ConsolePasswordResetBodySchema,
  ConsoleRegisterBodySchema,
  ConsoleSessionResponseSchema,
  TotpEnrollConfirmBodySchema,
  TotpEnrollConfirmResponseSchema,
  TotpEnrollStartBodySchema,
  TotpEnrollStartResponseSchema,
} from '../schemas/console-auth.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the console auth operations (T2.13).
 *
 * The `x-roles` values duplicate `@ApiRoles` on `ConsoleAuthController`;
 * `compareRoutes` checks the two agree at boot. Paths go through
 * `servedPath` so the `/api/v1` prefix lives in one place.
 *
 * Cookie behaviour is described in prose on each operation because the
 * session tokens deliberately never appear in a body schema: `et_at` and
 * `et_rt` are httpOnly, `et_csrf` is readable and must be echoed in
 * `X-CSRF-Token` on cookie-authenticated unsafe requests.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const SESSION_COOKIES =
  'Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, ' +
  'scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; ' +
  'echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). ' +
  'All three are `SameSite=Strict`.';

const CONSOLE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;

export function registerConsoleAuthPaths(registry: OpenAPIRegistry): void {
  registry.registerComponent('securitySchemes', 'consoleCookieAuth', {
    type: 'apiKey',
    in: 'cookie',
    name: 'et_at',
    description:
      'Console access-token cookie from register/login/refresh. A bearer ' +
      'access token is also accepted. Cookie-authenticated unsafe requests ' +
      'must send `X-CSRF-Token` equal to the `et_csrf` cookie.',
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'register'),
    operationId: 'registerStoreOwner',
    summary: 'Register a store owner',
    description:
      'Verifies a `signup` OTP for the phone (request one via ' +
      '`POST /auth/otp/request`), validates the password policy, and creates ' +
      'an active `store_owner`. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ConsoleRegisterBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Registered and signed in. Session in cookies; phone masked in the body.',
        content: { 'application/json': { schema: ConsoleSessionResponseSchema } },
      },
      401: errorResponse('`OTP_INVALID`: the code is wrong, expired, exhausted or already used.'),
      409: errorResponse('`PHONE_TAKEN` or `EMAIL_TAKEN`: a live account already uses it.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'login'),
    operationId: 'consoleLogin',
    summary: 'Sign in to the console with a password',
    description:
      'Identifier is an email or Nepali mobile. Unknown identifier, wrong ' +
      'password and a locked account are the same 401 `INVALID_CREDENTIALS` ' +
      '(five failures lock the account for 15 minutes). Admins must have ' +
      'TOTP: without a confirmed factor the answer is ' +
      '`mfaEnrollmentRequired`, with one it is `mfaRequired` — in both ' +
      'cases no session or cookie is issued yet. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ConsoleLoginBodySchema } },
      },
    },
    responses: {
      200: {
        description:
          'Either a session (cookies set), `mfaRequired`, or ' +
          '`mfaEnrollmentRequired` (no cookies in the MFA shapes).',
        content: { 'application/json': { schema: ConsoleLoginResponseSchema } },
      },
      401: errorResponse('`INVALID_CREDENTIALS`: see the operation description.'),
      403: errorResponse('`ACCOUNT_SUSPENDED`: correct password, suspended account.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'login/totp'),
    operationId: 'consoleLoginTotp',
    summary: 'Complete a console login with a second factor',
    description:
      'Presents the `mfaToken` from login plus exactly one of a TOTP ' +
      '`code` or a single-use `recoveryCode`. A replayed TOTP code (same ' +
      '30-second step spent twice) is refused. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ConsoleLoginTotpBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Signed in. Session in cookies.',
        content: { 'application/json': { schema: ConsoleSessionResponseSchema } },
      },
      401: errorResponse(
        '`MFA_INVALID`: wrong/replayed code, spent recovery code, or an ' +
          'expired/wrong-purpose `mfaToken`.',
      ),
      403: errorResponse('`ACCOUNT_SUSPENDED`: the account was suspended after the password step.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'totp/enroll/start'),
    operationId: 'startTotpEnrollment',
    summary: 'Start TOTP enrollment',
    description:
      'Callable with an `enrollToken` (admin first login) or an existing ' +
      'console session. First-time enrollment creates or replaces the ' +
      'unconfirmed secret and returns it exactly once. Rotating an ' +
      'already-enabled factor additionally requires `password` plus a ' +
      'current `code` or `recoveryCode`; the new secret stays pending ' +
      'and the existing factor keeps working until confirm swaps it in. ' +
      'Cookie-authenticated calls need `X-CSRF-Token`.',
    tags: ['auth'],
    'x-roles': [...CONSOLE_ROLES],
    security: [{ consoleCookieAuth: [] }, { bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: TotpEnrollStartBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The `otpauth://` URI and base32 secret, shown once.',
        content: { 'application/json': { schema: TotpEnrollStartResponseSchema } },
      },
      401: errorResponse(
        '`UNAUTHORIZED` (no session/token), `INVALID_CREDENTIALS` (rotation ' +
          'password missing/wrong) or `MFA_INVALID` (bad/stale enroll token, ' +
          'or rotation factor proof missing/wrong/replayed).',
      ),
      403: errorResponse('`FORBIDDEN` (non-console role) or `CSRF_INVALID` (missing CSRF header).'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'totp/enroll/confirm'),
    operationId: 'confirmTotpEnrollment',
    summary: 'Confirm TOTP enrollment and sign in',
    description:
      'Verifies a code against the pending secret (for rotation, the ' +
      'pending secret replaces the enabled one only here), enables MFA, mints ten ' +
      'single-use recovery codes (shown once; only HMAC hashes are stored) ' +
      'and completes the login. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': [...CONSOLE_ROLES],
    security: [{ consoleCookieAuth: [] }, { bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: TotpEnrollConfirmBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'MFA enabled, session in cookies, recovery codes in the body (once).',
        content: { 'application/json': { schema: TotpEnrollConfirmResponseSchema } },
      },
      401: errorResponse('`UNAUTHORIZED` or `MFA_INVALID`: wrong code or bad/stale enroll token.'),
      403: errorResponse('`FORBIDDEN`, `ACCOUNT_SUSPENDED`, or `CSRF_INVALID`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'refresh'),
    operationId: 'consoleRefresh',
    summary: 'Rotate the console session',
    description:
      'Reads the `et_rt` cookie, rotates it (each refresh token is ' +
      'single-use; presenting a rotated one revokes the whole session ' +
      'family as suspected theft) and resets all three cookies. Exempt ' +
      'from CSRF: no access cookie is involved and `SameSite=Strict` ' +
      'withholds `et_rt` cross-site. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: ConsoleEmptyBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'A fresh session in cookies. The presented refresh token is now revoked.',
        content: { 'application/json': { schema: ConsoleSessionResponseSchema } },
      },
      401: errorResponse('`REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'logout'),
    operationId: 'consoleLogout',
    summary: 'End the console session',
    description:
      'Revokes the session family and clears all three cookies. ' +
      'Cookie-authenticated calls need `X-CSRF-Token`.',
    tags: ['auth'],
    'x-roles': [...CONSOLE_ROLES],
    security: [{ consoleCookieAuth: [] }, { bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: ConsoleEmptyBodySchema } },
      },
    },
    responses: {
      204: { description: 'The session is ended and the cookies are cleared. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (non-console role) or `CSRF_INVALID`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'password/reset'),
    operationId: 'consolePasswordReset',
    summary: 'Reset a console password with an SMS code',
    description:
      'Verifies a `reset_password` OTP (request one via ' +
      '`POST /auth/otp/request`), sets the new password, clears any ' +
      'lockout and revokes every session. Console accounts only; a ' +
      'customer/rider phone is the same `OTP_INVALID` as a wrong code. ' +
      'No session is issued — sign in with the new password.',
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ConsolePasswordResetBodySchema } },
      },
    },
    responses: {
      204: { description: 'Password reset; all sessions revoked and cookies cleared. No body.' },
      401: errorResponse('`OTP_INVALID`: the code or the account cannot reset this way.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/console', 'password/change'),
    operationId: 'consolePasswordChange',
    summary: 'Change the signed-in console password',
    description:
      'Verifies the current password, sets the new one, and revokes every ' +
      'other session; this session continues. Cookie-authenticated calls ' +
      'need `X-CSRF-Token`.',
    tags: ['auth'],
    'x-roles': [...CONSOLE_ROLES],
    security: [{ consoleCookieAuth: [] }, { bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ConsolePasswordChangeBodySchema } },
      },
    },
    responses: {
      204: { description: 'Password changed; other sessions revoked. No body.' },
      401: errorResponse('`UNAUTHORIZED`, or `INVALID_CREDENTIALS` for a wrong current password.'),
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
