import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  WebEmptyBodySchema,
  WebOtpVerifyBodySchema,
  WebSessionResponseSchema,
} from '../schemas/web-auth.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the customer web auth operations (T8.02).
 *
 * The `x-roles` values duplicate `@ApiRoles` on `WebAuthController`;
 * `compareRoutes` checks the two agree at boot. Cookie behaviour is
 * described in prose because the session tokens deliberately never appear
 * in a body schema — the console pattern.
 *
 * There is no web OTP *request* operation: codes are requested from
 * `POST /auth/otp/request` (purpose `signup` or `login`), so the cooldown
 * and daily caps are one budget across surfaces.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const SESSION_COOKIES =
  'Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, ' +
  'scoped to the web auth routes) and `et_csrf` (readable CSRF cookie; ' +
  'echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). ' +
  'All three are `SameSite=Strict`.';

export function registerWebAuthPaths(registry: OpenAPIRegistry): void {
  registry.registerComponent('securitySchemes', 'webCookieAuth', {
    type: 'apiKey',
    in: 'cookie',
    name: 'et_at',
    description:
      'Customer web access-token cookie from OTP verify/refresh. A bearer ' +
      'access token is also accepted. Cookie-authenticated unsafe requests ' +
      'must send `X-CSRF-Token` equal to the `et_csrf` cookie.',
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/web', 'otp/verify'),
    operationId: 'verifyWebOtp',
    summary: 'Sign in to the web store with a one-time code',
    description:
      'Verifies a `signup` or `login` code requested via ' +
      '`POST /auth/otp/request`. Signup creates a customer account; login ' +
      'signs an existing customer in. Customer only: a rider or console ' +
      'account presenting a valid code gets the same `OTP_INVALID` as a ' +
      'wrong code. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: WebOtpVerifyBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Signed in. Session in cookies; phone masked in the body.',
        content: { 'application/json': { schema: WebSessionResponseSchema } },
      },
      401: errorResponse('`OTP_INVALID`: the code is wrong, expired, exhausted or already used.'),
      403: errorResponse('`ACCOUNT_SUSPENDED`: correct code, suspended account.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/web', 'refresh'),
    operationId: 'webRefresh',
    summary: 'Rotate the customer web session',
    description:
      'Reads the `et_rt` cookie, rotates it (each refresh token is ' +
      'single-use; presenting a rotated one revokes the whole session ' +
      'family as suspected theft) and resets all three cookies. Only a ' +
      'customer web session rotates here: a mobile or console refresh ' +
      'token is `REFRESH_INVALID` and its family is left untouched. ' +
      'Exempt from CSRF: no access cookie is involved and ' +
      '`SameSite=Strict` withholds `et_rt` cross-site. ' +
      SESSION_COOKIES,
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: WebEmptyBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'A fresh session in cookies. The presented refresh token is now revoked.',
        content: { 'application/json': { schema: WebSessionResponseSchema } },
      },
      401: errorResponse('`REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth/web', 'logout'),
    operationId: 'webLogout',
    summary: 'End the customer web session',
    description:
      'Revokes the session family and clears all three cookies. ' +
      'Cookie-authenticated calls need `X-CSRF-Token`.',
    tags: ['auth'],
    'x-roles': ['customer'],
    security: [{ webCookieAuth: [] }, { bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: WebEmptyBodySchema } },
      },
    },
    responses: {
      204: { description: 'The session is ended and the cookies are cleared. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (non-customer role) or `CSRF_INVALID`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
