/**
 * The platform-settings allowlist (T7.02): every key an admin may
 * read or write through `/admin/settings`, its seeded default and
 * its description, in the order the console lists them.
 *
 * This catalog is the single source the admin read, the PATCH
 * schema's key set and the upsert's insert description all derive
 * from. A `platform_settings` row whose key is not here is
 * internal: it is never returned by the admin read, never accepted
 * by the PATCH (unknown key → 422), and never published on
 * `GET /app/config` (which names its own five keys).
 *
 * Defaults are the migration seeds (0001, 0007, 0012, 0016) and
 * match each consumer's malformed-value fallback, so "row absent"
 * and "row present at default" mean the same thing everywhere.
 * Bounds live in the Zod schema
 * (`openapi/schemas/admin-settings.schema.ts`) and mirror the
 * consumers' own judged ranges where a consumer exists.
 */

/** One setting value as stored JSONB and as it crosses the wire. */
export type PlatformSettingValue = boolean | number | string | { android: string; ios: string };

export interface PlatformSettingDefinition {
  key: string;
  defaultValue: PlatformSettingValue;
  description: string;
}

export const PLATFORM_SETTINGS_CATALOG: readonly PlatformSettingDefinition[] = [
  {
    key: 'cod_enabled',
    defaultValue: true,
    description: 'Cash on delivery available',
  },
  {
    key: 'maintenance_mode',
    defaultValue: false,
    description:
      'Apps show a maintenance screen; new order placement is refused (503 MAINTENANCE_MODE) while in-flight work drains',
  },
  {
    key: 'default_store_commission_pct',
    defaultValue: 10,
    description: 'Default commission % copied to new stores',
  },
  {
    key: 'default_rider_commission_pct',
    defaultValue: 100,
    description: 'Default % of the delivery fee a new rider keeps',
  },
  {
    key: 'weight_tolerance_pct',
    defaultValue: 5,
    description: 'COD items may be packed up to this % above the ordered quantity (prepaid: 0)',
  },
  {
    key: 'order_accept_timeout_minutes',
    defaultValue: 30,
    description:
      'Minutes a store has to accept a pending order before the order-expiry job auto-cancels it (store_timeout)',
  },
  {
    key: 'dispatch_radius_m',
    defaultValue: 5000,
    description:
      'Metres from the store within which online KYC riders are offered a ready order (push dispatch)',
  },
  {
    key: 'stale_ready_order_alert_minutes',
    defaultValue: 15,
    description:
      'Minutes an order may sit ready_for_pickup with no accepted rider assignment before the stale-ready-order-alert job alerts operations and re-dispatches',
  },
  {
    key: 'support_phone',
    defaultValue: '',
    description: 'Shown in the apps',
  },
  {
    key: 'default_language',
    defaultValue: 'ne',
    description: 'Language for new users',
  },
  {
    key: 'min_app_version',
    defaultValue: { android: '1.0.0', ios: '1.0.0' },
    description: 'Force-update gate for the mobile apps',
  },
] as const;

/** The allowlisted keys, in catalog order. */
export const PLATFORM_SETTING_KEYS: readonly string[] = PLATFORM_SETTINGS_CATALOG.map(
  (definition) => definition.key,
);

/**
 * Structural equality for setting values, insensitive to object
 * key order: JSONB does not preserve the order a console sent, so
 * `{ios, android}` stored and `{android, ios}` patched are the
 * same value and must be a no-op, not a write plus an audit row.
 */
export function settingValuesEqual(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`);
  return `{${entries.join(',')}}`;
}

/**
 * The value as it may appear in the API-written `settings.update`
 * audit row. Roadmap §3 rule 8 keeps full phone numbers out of
 * audit payloads, so `support_phone` is masked to its last four
 * digits there (the DB trigger's snapshot row carries the stored
 * value as-is; that number is the published support line, not a
 * personal number — see phase7-notes §2). Every other setting is
 * operational policy and is recorded verbatim, old and new.
 */
export function auditSettingValue(key: string, value: unknown): unknown {
  if (key !== 'support_phone' || typeof value !== 'string' || value === '') return value;
  return `+977******${value.slice(-4)}`;
}
