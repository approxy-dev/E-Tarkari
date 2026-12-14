import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { AppConfigSchema } from '../schemas/app-config.schema.js';
import { COMMON_ERROR_RESPONSES } from './health.paths.js';

/**
 * Registers `GET /app/config`.
 *
 * The path goes through `servedPath` rather than being written as
 * `/api/v1/app/config`, so the prefix lives in one place: a change there moves
 * the route and the document together, and `compareRoutes` would otherwise
 * report a phantom plus an undocumented route for a one-line prefix change.
 *
 * The audience is duplicated from `@ApiRoles('public')` on the controller; that
 * duplication is what `compareRoutes` checks, so the two cannot drift silently.
 */
export function registerAppConfigPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('app', 'config'),
    operationId: 'getAppConfig',
    summary: 'Startup configuration for mobile clients',
    description:
      'The force-update gate, maintenance switch, support phone, default language and ' +
      'COD availability. Public because a client must read this before it can authenticate. ' +
      'Reads the settings table per request, so an admin settings patch is visible immediately.',
    tags: ['app'],
    'x-roles': ['public'],
    responses: {
      200: {
        description: 'The current values.',
        content: { 'application/json': { schema: AppConfigSchema } },
      },
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
