import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import {
  PlatformSettingsResponseSchema,
  UpdatePlatformSettingsBodySchema,
} from '../schemas/admin-settings.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the platform-settings admin operations (T7.02). The
 * `x-roles` values duplicate `AdminSettingsController`'s
 * class-level `@Roles('admin')`; `compareRoutes` checks the two
 * agree at boot.
 */
export function registerAdminSettingsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/settings', ''),
    operationId: 'getAdminSettings',
    summary: 'List platform settings (admin)',
    description:
      'Admin only. Every allowlisted setting with its current value, seeded ' +
      'default, description and last-writer provenance, in catalog order. ' +
      'Internal platform_settings rows are never included.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The allowlisted settings.',
        content: { 'application/json': { schema: PlatformSettingsResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/settings', ''),
    operationId: 'updateAdminSettings',
    summary: 'Patch platform settings (admin)',
    description:
      'Admin only. A partial map of allowlisted key to new value, each value ' +
      'judged by its per-key schema (bounds mirror the consumers). An unknown ' +
      'key or invalid value is a 422 naming the key and nothing is written — ' +
      'the patch is all-or-nothing; an empty object and already-current values ' +
      'are no-op successes. A committed change is visible immediately: ' +
      'GET /app/config, order placement (cod_enabled, maintenance_mode) and ' +
      'the jobs read the table per request/run, with no cache to bust. ' +
      'Changed rows are snapshotted by the DB trigger ' +
      '(`platform_settings.update`) beside one API `settings.update` audit ' +
      'row carrying every changed key old → new. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: UpdatePlatformSettingsBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The full allowlisted list as committed.',
        content: { 'application/json': { schema: PlatformSettingsResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
