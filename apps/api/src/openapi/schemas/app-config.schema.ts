import type { AppConfigResponse } from '@etarkari/shared/api-types';
import { registry, z } from '../registry.js';

/**
 * `GET /app/config` — startup configuration for the mobile apps.
 *
 * Versions are strings, not a parsed semver: the server states the minimum and
 * the client compares, so the format is whatever the client stores. Documenting
 * them as strings keeps the API from implying it enforces a comparison it does
 * not perform.
 */
export const AppConfigSchema = registry.register(
  'AppConfig',
  z
    .object({
      minAppVersion: z
        .object({
          android: z.string().describe('Lowest supported Android version, e.g. "1.2.0".'),
          ios: z.string().describe('Lowest supported iOS version, e.g. "1.2.0".'),
        })
        .openapi({ additionalProperties: false }),
      maintenance: z
        .boolean()
        .describe('When true the apps show a maintenance screen and stop all requests.'),
    })
    .openapi({
      description: 'Configuration a client reads before authenticating.',
      additionalProperties: false,
    }),
);

/**
 * Compile-time proof the document matches the shared response type.
 *
 * The client compiles against `AppConfigResponse`, so a handler that changes
 * shape without changing this schema would document something no client expects.
 */
type AssertSame<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const appConfigMatchesSharedType: AssertSame<
  z.infer<typeof AppConfigSchema>,
  AppConfigResponse
> = true;
