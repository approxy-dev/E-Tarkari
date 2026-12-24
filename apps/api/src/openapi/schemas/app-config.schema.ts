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
        .describe(
          'When true the apps show a maintenance screen; new order placement is ' +
            'refused (503 MAINTENANCE_MODE) while in-flight work drains.',
        ),
      maintenanceMode: z
        .boolean()
        .describe('The same value as `maintenance`, under the setting’s own name (T7.02).'),
      supportPhone: z
        .string()
        .describe('Published support number (E.164), or "" when none is configured.'),
      defaultLanguage: z.enum(['en', 'ne']).describe('Language for new users / first launch.'),
      codEnabled: z
        .boolean()
        .describe('Whether cash on delivery is offered; checkout hides COD when false.'),
      esewaEnabled: z
        .boolean()
        .describe(
          'Whether eSewa is enabled with merchant credentials (T11.05); ' +
            'clients offer eSewa checkout only when true.',
        ),
      khaltiEnabled: z
        .boolean()
        .describe('Whether Khalti is enabled with merchant credentials (T11.05).'),
      emailVerificationEnabled: z.boolean().describe('Whether email OTP verification is enabled.'),
      whatsappVerificationEnabled: z
        .boolean()
        .describe(
          'Whether WhatsApp OTP verification is configured; clients offer ' +
            'the phone identifier only when true.',
        ),
      smsVerificationEnabled: z.boolean().describe('Whether SMS OTP verification is enabled.'),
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
