import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  LogoutAllBodySchema,
  LogoutBodySchema,
  MobileAuthResponseSchema,
  OtpRequestBodySchema,
  OtpRequestResponseSchema,
  OtpVerifyBodySchema,
  RefreshBodySchema,
  TokenPairResponseSchema,
} from '../schemas/mobile-auth.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the mobile auth operations (T2.12).
 *
 * The `x-roles` values duplicate `@ApiRoles` on `MobileAuthController`; that
 * duplication is what `compareRoutes` checks at boot, so the document and
 * the served routes cannot drift silently. Paths go through `servedPath`
 * so the `/api/v1` prefix lives in one place.
 *
 * The bearer scheme is registered here because these are the first
 * authenticated operations. It describes the access token the logout routes
 * require, as does every `any`/role route under the global guards (T2.14).
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerMobileAuthPaths(registry: OpenAPIRegistry): void {
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from `POST /auth/otp/verify` or `POST /auth/refresh`.',
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth', 'otp/request'),
    operationId: 'requestOtp',
    summary: 'Request a one-time code by SMS',
    description:
      'The response is identical whether or not an account exists for the phone, ' +
      'whether a code was sent, and whether the resend cooldown is active.',
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: OtpRequestBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The request was accepted. A code may or may not have been sent.',
        content: { 'application/json': { schema: OtpRequestResponseSchema } },
      },
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth', 'otp/verify'),
    operationId: 'verifyOtp',
    summary: 'Exchange a one-time code for a session (signup or login)',
    description:
      'Signup requires `fullName` and a `role` of `customer` or `rider`; other ' +
      'roles are a 422 and no account is created. A suspended account is refused ' +
      'with 403 only after a correct code. Every other failure — wrong, expired ' +
      'or exhausted code, unknown phone, console-role account — is the same 401 ' +
      '`OTP_INVALID`.',
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: OtpVerifyBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'A session and the signed-in user (phone masked).',
        content: { 'application/json': { schema: MobileAuthResponseSchema } },
      },
      401: errorResponse('`OTP_INVALID`: the code or the account cannot sign in this way.'),
      403: errorResponse('`ACCOUNT_SUSPENDED`: correct code, suspended account.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth', 'refresh'),
    operationId: 'refreshSession',
    summary: 'Rotate a refresh token',
    description:
      'Each refresh token is single-use. Presenting an already-rotated token is ' +
      'treated as theft: the whole session family is revoked and the answer is ' +
      '401 `REFRESH_REUSED`. Clients must serialize refresh calls.',
    tags: ['auth'],
    'x-roles': ['public'],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: RefreshBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'A fresh token pair. The presented refresh token is now revoked.',
        content: { 'application/json': { schema: TokenPairResponseSchema } },
      },
      401: errorResponse('`REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth', 'logout'),
    operationId: 'logout',
    summary: 'End the current session',
    description:
      'Always ends the session named by the access token. A presented ' +
      '`refreshToken` belonging to the caller ends that session too; a ' +
      'presented `pushToken` is unregistered for the caller. Idempotent.',
    tags: ['auth'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: LogoutBodySchema } },
      },
    },
    responses: {
      204: { description: 'The session is ended. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('auth', 'logout-all'),
    operationId: 'logoutAll',
    summary: 'End every session of the caller',
    description:
      'Revokes every refresh-token family of the caller and deny-lists their ' +
      'live access tokens, including the one making this request.',
    tags: ['auth'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: { 'application/json': { schema: LogoutAllBodySchema } },
      },
    },
    responses: {
      204: { description: 'Every session is ended. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
