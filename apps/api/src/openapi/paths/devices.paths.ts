import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  DeviceResponseSchema,
  RegisterDeviceBodySchema,
  UnregisterDeviceBodySchema,
} from '../schemas/devices.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the device-token operations (T2.16). The `x-roles` values
 * duplicate the controller's class-level `@AnyRole()`; `compareRoutes`
 * checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const CSRF_RESPONSE = errorResponse('`CSRF_INVALID`: cookie session without the CSRF header.');

export function registerDevicesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'put',
    path: servedPath('me/devices', ''),
    operationId: 'registerDevice',
    summary: 'Register this device for push notifications',
    description:
      'Idempotent upsert keyed by the push token: registering the same ' +
      'token again refreshes its platform and last-seen time, and a ' +
      'token previously registered to another user on a shared device ' +
      'is reassigned to the caller. Answers 200 for both a first ' +
      'registration and a refresh, so the response never reveals ' +
      'whether the token was already registered. At most 20 devices ' +
      'per user; registering beyond that prunes the least recently ' +
      'seen. The token is never echoed back. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['devices'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: RegisterDeviceBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The registered device (platform and last-seen time; never the token).',
        content: { 'application/json': { schema: DeviceResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me/devices', ''),
    operationId: 'unregisterDevice',
    summary: 'Unregister this device from push notifications',
    description:
      'Removes only the caller’s own registration of the token in the ' +
      'request body. Answers 204 whether or not a row was removed — a ' +
      'token belonging to another user and a token registered to ' +
      'nobody are indistinguishable, so the endpoint cannot probe ' +
      'registrations. The token travels in the body, never the URL, ' +
      'where it would land in logs. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['devices'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: UnregisterDeviceBodySchema } },
      },
    },
    responses: {
      204: { description: 'The device is unregistered (or never was the caller’s). No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
