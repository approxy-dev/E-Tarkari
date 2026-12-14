import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  MarkAllReadResponseSchema,
  NotificationItemSchema,
  NotificationsQuerySchema,
  NotificationsResponseSchema,
  UnreadCountResponseSchema,
} from '../schemas/notifications.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the notification inbox operations (T7.07). The
 * `x-roles` values duplicate the controller's class-level
 * `@AnyRole()`; `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const CSRF_RESPONSE = errorResponse('`CSRF_INVALID`: cookie session without the CSRF header.');
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such notification in the caller’s inbox. Another user’s ' +
    'notification, a push/SMS delivery copy and a malformed id answer the same.',
);

export function registerNotificationsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me/notifications', ''),
    operationId: 'listNotifications',
    summary: 'List my notification inbox',
    description:
      'The caller’s in-app notifications, newest first, keyset-paginated ' +
      '(`cursor`/`limit`, limit clamped to 1–100). `unread=true` lists only ' +
      'unread rows. Push/SMS delivery copies of the same events never appear. ' +
      'Each item carries the rendered title/body snapshot plus `templateKey` ' +
      'and `params` so a client can re-render after a language switch, and ' +
      '`data` deep-link ids.',
    tags: ['notifications'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: { query: NotificationsQuerySchema },
    responses: {
      200: {
        description: 'One page of the caller’s inbox.',
        content: { 'application/json': { schema: NotificationsResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/notifications', 'unread-count'),
    operationId: 'getUnreadNotificationCount',
    summary: 'Count my unread notifications',
    description:
      'The exact number of unread in-app notifications in the caller’s ' +
      'inbox — the badge count. Delivery copies never count.',
    tags: ['notifications'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The unread count.',
        content: { 'application/json': { schema: UnreadCountResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/notifications', 'read-all'),
    operationId: 'markAllNotificationsRead',
    summary: 'Mark all my notifications read',
    description:
      'Marks every unread in-app notification in the caller’s inbox read ' +
      'and answers how many flipped; a repeat call answers 0. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['notifications'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'How many notifications were marked read.',
        content: { 'application/json': { schema: MarkAllReadResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/notifications', '{id}/read'),
    operationId: 'markNotificationRead',
    summary: 'Mark one notification read',
    description:
      'Idempotent: marking an already-read notification answers the same ' +
      'item with its first `readAt`. Another user’s notification, a ' +
      'delivery copy, a missing or malformed id are the same 404. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['notifications'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The notification id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The notification, now read.',
        content: { 'application/json': { schema: NotificationItemSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
