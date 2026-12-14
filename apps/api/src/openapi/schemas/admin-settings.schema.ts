import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import {
  STALE_READY_ORDER_ALERT_MAX_MINUTES,
  STALE_READY_ORDER_ALERT_MIN_MINUTES,
} from '../../modules/jobs/dispatch-ops.rules.js';
import {
  ORDER_ACCEPT_TIMEOUT_MAX_MINUTES,
  ORDER_ACCEPT_TIMEOUT_MIN_MINUTES,
} from '../../modules/jobs/order-expiry.rules.js';
import {
  DISPATCH_RADIUS_MAX_M,
  DISPATCH_RADIUS_MIN_M,
} from '../../modules/riders/dispatch.rules.js';
import { registry, z } from '../registry.js';

/**
 * Platform settings admin schemas (T7.02). The PATCH body is a
 * partial map of allowlisted key → new value, each key with its
 * own schema; `.strict()` makes an unknown (internal or typo'd)
 * key a 422 naming the key, and every value is judged before any
 * write, so a patch is all-or-nothing. An empty object is a no-op
 * success. Bounds mirror the consumers: the timeout/radius ranges
 * are imported from the rules that judge the stored value on
 * every run, so the console can never write a value a consumer
 * would treat as malformed and silently replace with its default.
 */

/**
 * A default commission percent, 0–100 with at most two decimals:
 * the value is copied into `NUMERIC(5,2)` columns on new
 * stores/riders, so a third decimal would be rounded away at copy
 * time and the setting would not mean what it says.
 */
const commissionPctSchema = z
  .number()
  .min(0)
  .max(100)
  .superRefine((value, ctx) => {
    if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-9) {
      ctx.addIssue({ code: 'custom', params: { rule: 'commission_precision' } });
    }
  });

/**
 * The support line: a Nepali mobile normalized to E.164 (the
 * `phoneSchema` rule, reused through the same normalizer), or
 * `''` to clear it — the seeded state, which clients read as
 * "no support number configured" and hide the call action.
 * Landlines are not accepted: every other phone in the system is
 * a mobile, and the support channel is call/WhatsApp on one.
 */
const supportPhoneSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (value !== '' && normalizeNepaliPhone(value) === null) {
      ctx.addIssue({ code: 'custom', params: { rule: 'phone_invalid' } });
    }
  })
  .transform((value) => (value === '' ? '' : (normalizeNepaliPhone(value) ?? value)));

/** A dotted version triple, e.g. `1.2.0`; the client compares. */
const versionSchema = z.string().superRefine((value, ctx) => {
  if (!/^\d+\.\d+\.\d+$/.test(value)) {
    ctx.addIssue({ code: 'custom', params: { rule: 'version_format' } });
  }
});

export const UpdatePlatformSettingsBodySchema = registry.register(
  'UpdatePlatformSettingsBody',
  z
    .object({
      cod_enabled: z
        .boolean()
        .optional()
        .describe('Cash on delivery offered. False refuses COD placement (422).'),
      maintenance_mode: z
        .boolean()
        .optional()
        .describe(
          'Maintenance switch: published on GET /app/config and refuses new order ' +
            'placement (503 MAINTENANCE_MODE) while in-flight work drains.',
        ),
      default_store_commission_pct: commissionPctSchema
        .optional()
        .describe('Default commission % copied to new stores (0–100, ≤2 decimals).'),
      default_rider_commission_pct: commissionPctSchema
        .optional()
        .describe('Default % of the delivery fee a new rider keeps (0–100, ≤2 decimals).'),
      weight_tolerance_pct: z
        .number()
        .min(0)
        .max(50)
        .optional()
        .describe(
          'COD items may be packed up to this % above the ordered quantity (0–50; prepaid: 0).',
        ),
      order_accept_timeout_minutes: z
        .number()
        .int()
        .min(ORDER_ACCEPT_TIMEOUT_MIN_MINUTES)
        .max(ORDER_ACCEPT_TIMEOUT_MAX_MINUTES)
        .optional()
        .describe('Minutes a store has to accept a pending order before auto-cancel.'),
      dispatch_radius_m: z
        .number()
        .int()
        .min(DISPATCH_RADIUS_MIN_M)
        .max(DISPATCH_RADIUS_MAX_M)
        .optional()
        .describe('Metres from the store within which riders are offered a ready order.'),
      stale_ready_order_alert_minutes: z
        .number()
        .int()
        .min(STALE_READY_ORDER_ALERT_MIN_MINUTES)
        .max(STALE_READY_ORDER_ALERT_MAX_MINUTES)
        .optional()
        .describe('Minutes a ready order may wait unassigned before operations is alerted.'),
      support_phone: supportPhoneSchema
        .optional()
        .describe('Published support number (Nepali mobile, stored E.164), or "" to clear.'),
      default_language: z
        .enum(['en', 'ne'])
        .optional()
        .describe('Language for new users / first launch.'),
      min_app_version: z
        .object({ android: versionSchema, ios: versionSchema })
        .strict()
        .optional()
        .describe(
          'Force-update gate per platform (dotted triples). Both platforms are ' +
            'required together so one cannot be reset by omission.',
        ),
    })
    .strict()
    .openapi({
      description:
        'A partial map of platform-setting key to new value. Only allowlisted keys; ' +
        'an unknown key or a value outside its per-key schema is a 422 naming the ' +
        'key, and nothing is written. An empty object is a no-op success.',
      additionalProperties: false,
    }),
);
export type UpdatePlatformSettingsBody = z.infer<typeof UpdatePlatformSettingsBodySchema>;

/** One setting's value on the wire: the stored JSON, typed by key. */
const settingValueSchema = z.union([
  z.boolean(),
  z.number(),
  z.string(),
  z.object({ android: z.string(), ios: z.string() }).openapi({ additionalProperties: false }),
]);

export const PlatformSettingSchema = registry.register(
  'PlatformSetting',
  z
    .object({
      key: z.string().describe('The allowlisted setting key.'),
      value: settingValueSchema.describe(
        'The current value (the seeded default when no row exists yet).',
      ),
      defaultValue: settingValueSchema.describe('The seeded default for this key.'),
      description: z.string().describe('What the setting controls.'),
      updatedAt: z
        .string()
        .datetime()
        .nullable()
        .describe('When the row was last written, or null when never written.'),
      updatedBy: z
        .string()
        .uuid()
        .nullable()
        .describe('The admin who last wrote it, or null for a seed/never written.'),
    })
    .openapi({
      description: 'One allowlisted platform setting with its default and provenance.',
      additionalProperties: false,
    }),
);
export type PlatformSetting = z.infer<typeof PlatformSettingSchema>;

export const PlatformSettingsResponseSchema = registry.register(
  'PlatformSettingsResponse',
  z.object({ settings: z.array(PlatformSettingSchema) }).openapi({
    description:
      'Every allowlisted platform setting, in catalog order. Internal ' +
      'platform_settings rows are never included.',
    additionalProperties: false,
  }),
);
export type PlatformSettingsResponse = z.infer<typeof PlatformSettingsResponseSchema>;
