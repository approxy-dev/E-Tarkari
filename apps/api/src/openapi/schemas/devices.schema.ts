import { registry, z } from '../registry.js';

/**
 * Device-token schemas (T2.16).
 *
 * These objects are both the runtime validation (the controller passes them
 * to `ZodValidationPipe`) and the published document (ADR 0005), so a field
 * the API rejects cannot be documented as accepted, or the reverse.
 *
 * The platform values mirror the `device_tokens.platform` CHECK in migration
 * `0001` exactly, lowercase included: `'Android'` is a 422, not a value to
 * guess at, because the column would refuse it anyway.
 */

export const DEVICE_PLATFORMS = ['ios', 'android', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/** Spec T2.16: a push token is at most 4096 characters. */
export const MAX_PUSH_TOKEN_LENGTH = 4096;

/**
 * Whitespace or a control character anywhere in the token. No push provider
 * issues a token containing either (FCM, APNs, Expo and web-push endpoints
 * are all whitespace-free), so one present means the value was truncated,
 * wrapped or pasted with prose around it — storing it would register a
 * device that can never be reached, and the failure would only surface when
 * a notification silently went nowhere.
 */
function hasWhitespaceOrControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || /\s/.test(char)) return true;
  }
  return false;
}

/**
 * A device push token.
 *
 * Leading/trailing whitespace is trimmed, matching the `pushToken` field on
 * `POST /auth/logout` (T2.12), so the three endpoints that accept a token
 * agree on the stored form. What remains must be non-empty, at most
 * {@link MAX_PUSH_TOKEN_LENGTH} characters, and free of whitespace/control
 * characters. There is deliberately no minimum beyond non-empty and no
 * character whitelist: token formats are provider-owned (Expo tokens carry
 * brackets, web-push tokens are URLs), and inventing a shape here would
 * reject a legitimate provider the day one is added.
 */
const pushTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_PUSH_TOKEN_LENGTH)
  .superRefine((value, ctx) => {
    if (hasWhitespaceOrControl(value)) {
      ctx.addIssue({ code: 'custom', params: { rule: 'push_token_invalid' } });
    }
  })
  .openapi({
    description:
      'The provider-issued push token for this device installation. ' +
      '1–4096 characters, no whitespace or control characters. It is ' +
      'treated as a secret: it is never echoed back or logged.',
    example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
  });

const platformSchema = z.enum(DEVICE_PLATFORMS).openapi({
  description: 'The platform the token was issued for.',
  example: 'android',
});

export const RegisterDeviceBodySchema = registry.register(
  'RegisterDeviceBody',
  z
    .object({
      pushToken: pushTokenSchema,
      platform: platformSchema,
    })
    .strict()
    .openapi({
      description:
        'Register (or refresh) this device for push notifications. ' +
        'Idempotent: registering the same token again updates its ' +
        'platform and last-seen time, and a token previously registered ' +
        'to another user on a shared device is reassigned to the caller.',
      additionalProperties: false,
    }),
);
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceBodySchema>;

export const UnregisterDeviceBodySchema = registry.register(
  'UnregisterDeviceBody',
  z
    .object({
      pushToken: pushTokenSchema,
    })
    .strict()
    .openapi({
      description:
        'Unregister this device. Only the caller’s own registration is ' +
        'removed; a token belonging to another user, or to nobody, is ' +
        'the same 204, so the answer never reveals whether a token is ' +
        'registered or to whom.',
      additionalProperties: false,
    }),
);
export type UnregisterDeviceBody = z.infer<typeof UnregisterDeviceBodySchema>;

export const DeviceResponseSchema = registry.register(
  'DeviceResponse',
  z
    .object({
      platform: platformSchema,
      lastSeenAt: z
        .string()
        .datetime()
        .describe('When this device last registered, as an ISO 8601 timestamp.'),
    })
    .openapi({
      description:
        'The registered device. The push token itself is deliberately ' +
        'not echoed back: the caller already holds it, and a secret ' +
        'that never travels in a response cannot leak from one.',
      additionalProperties: false,
    }),
);
export type DeviceResponse = z.infer<typeof DeviceResponseSchema>;
