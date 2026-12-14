import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../../common/audit/audit-catalog.js';

/**
 * Pure decisions for audit browsing (T7.05): which filter
 * values exist, and what a stored payload may show on the way
 * out. Kept free of SQL and Nest so both policies are
 * unit-testable without a database (the admin-queues.rules
 * pattern).
 *
 * ## Two vocabularies, one trail
 *
 * API-written rows use the catalog (`AUDIT_ACTIONS`, singular
 * entity types). DB-trigger rows (`audit_row_change()`, 0001)
 * use the table name as both the action prefix and the entity
 * type (`stores.update`, entity `stores`). A browsing filter
 * that only knew the catalog could never find the trigger half
 * of the trail — the half that snapshots every store approval
 * and price change — so both vocabularies are allowlisted
 * here, derived from the catalog so a future action is
 * filterable the day its first writer lands.
 *
 * Unknown filter values are a 422 at the schema (these lists
 * are the query enums), not an empty page: the vocabulary is
 * closed, every historical row is in it (the catalog adopted
 * the pre-catalog spellings rather than renaming them, T2.18),
 * and a typo'd action silently answering "nothing happened"
 * is the worst answer an audit surface can give.
 */

/**
 * Actions only the DB triggers write: `<table>.insert` /
 * `<table>.update` for every table carrying an
 * `audit_row_change()` trigger (0001; redaction lists amended
 * by 0014/0015/0017, the trigger set itself never grew).
 * `product_variants` and `users` have update triggers only.
 */
export const TRIGGER_AUDIT_ACTIONS = [
  'stores.insert',
  'stores.update',
  'riders.insert',
  'riders.update',
  'offers.insert',
  'offers.update',
  'product_variants.update',
  'platform_settings.insert',
  'platform_settings.update',
  'rider_payouts.insert',
  'rider_payouts.update',
  'store_payouts.insert',
  'store_payouts.update',
  'users.update',
] as const;

/** Entity types only the DB triggers write (the table names). */
export const TRIGGER_AUDIT_ENTITY_TYPES = [
  'stores',
  'riders',
  'offers',
  'product_variants',
  'platform_settings',
  'rider_payouts',
  'store_payouts',
  'users',
] as const;

/**
 * Every `?action=` value the browsing endpoints accept: the
 * API catalog plus the trigger actions, sorted for a stable
 * OpenAPI enum. No overlap exists today (`store.approve` vs
 * `stores.update`); the `Set` keeps that true by construction
 * if one ever appears.
 */
export const AUDIT_FILTER_ACTIONS: readonly [string, ...string[]] = [
  ...new Set([...Object.values(AUDIT_ACTIONS), ...TRIGGER_AUDIT_ACTIONS]),
].sort() as [string, ...string[]];

/** Every `?entityType=` value: API singulars plus trigger table names. */
export const AUDIT_FILTER_ENTITY_TYPES: readonly [string, ...string[]] = [
  ...new Set([...AUDIT_ENTITY_TYPES, ...TRIGGER_AUDIT_ENTITY_TYPES]),
].sort() as [string, ...string[]];

/**
 * Entity types the store-scoped read can return — the ones
 * whose entity row belongs to a store (the repository's scope
 * predicate is this list made SQL; keep the two in step).
 * Everything else (users, sessions, uploads, categories,
 * riders, rider payouts, settings, banners, support reports)
 * is platform history an owner has no claim on, and filtering
 * the store read by one of those types answers an empty page,
 * not an error: the filter is valid, the scope contains none.
 */
export const STORE_AUDIT_ENTITY_TYPES = [
  'store',
  'stores',
  'product',
  'variant',
  'product_variants',
  'inventory',
  'batch',
  'offer',
  'offers',
  'order',
  'payment',
  'refund',
  'return',
  'review',
  'assignment',
  'settlement',
  'store_payouts',
] as const;

/**
 * Read-side redaction, defence in depth (T7.05).
 *
 * Redaction at write is the real control: API writers never
 * put secrets in payloads (§3 rule 8) and the triggers redact
 * their columns (0017 widened the lists to PII). But three
 * gaps remain that only the read can close:
 *
 *   - historical trigger rows written before 0017 still carry
 *     full name/email/phone/address/registration/vehicle
 *     values, and the append-only trigger refuses rewriting
 *     them — the browsing surface must not become the way
 *     that history is read back;
 *   - trigger rows copy whole rows, including columns no API
 *     writer would audit (`offers.code`, the coupon value;
 *     `product_variants.barcode`);
 *   - a future writer bug (or a planted row) must not turn a
 *     read endpoint into a secret leak: whatever the key
 *     names, known secret-bearing keys never cross the wire.
 *
 * Matching is by key name, deep through objects and arrays:
 * an exact deny-list for PII/column names, plus substrings
 * for the secret families (`password`, `token`, `secret`,
 * `otp`, `hash`, `citizenship`, `license`, `account_ref`,
 * `credential`, `idempotency`, …) so `refreshToken`,
 * `citizenship_no_enc` and `providerSecret` all fall without
 * enumerating spellings. Values are replaced with
 * `'[redacted]'`, not removed: the reader sees the field was
 * there and was withheld, which is itself audit information.
 * Two exact exemptions keep deliberate, safe payloads legible:
 * `support_phone` (the published support line, already masked
 * last-4 in the `settings.update` payload, T7.02) and the
 * licence-expiry dates (`license_expiry` and spellings — a
 * date, not a number; the `license` substring would otherwise
 * eat the `rider.license_expired` record).
 *
 * This is key-name matching, not content scanning: a secret
 * stored under an innocuous key (`note`) still crosses. That
 * is why write-side discipline stays the control and this is
 * only the second net.
 */
export const REDACTED_VALUE = '[redacted]';

const REDACT_EXACT_KEYS = new Set([
  // PII the pre-0017 triggers copied (and 0017 now redacts).
  'phone',
  'email',
  'full_name',
  'fullname',
  'address_text',
  'address_text_ne',
  'registration_number',
  'location',
  'home_location',
  'current_location',
  'vehicle_number',
  'kyc_rejection_reason',
  'recipient_phone',
  // Whole-row trigger columns no API writer audits.
  'code',
  'barcode',
  // Secret columns by their exact names.
  'account_ref',
  'idempotency_key',
  'secret_enc',
  'code_hash',
  'token_hash',
  'delivery_code',
  'verification_code',
  'recovery_code',
  'private_key',
  'api_key',
]);

const REDACT_KEY_SUBSTRINGS = [
  'password',
  'passwd',
  'secret',
  'token',
  'otp',
  'hash',
  'citizenship',
  'license',
  'licence',
  'account_ref',
  'credential',
  'idempotency',
  'private_key',
  'api_key',
  'recovery_code',
  'delivery_code',
] as const;

const REDACT_EXEMPT_KEYS = new Set([
  'support_phone',
  'license_expiry',
  'licence_expiry',
  'licenseexpiry',
  'licenceexpiry',
]);

/** Whether one payload key names secret or PII material. */
export function isRedactedAuditKey(key: string): boolean {
  const normalized = key.toLowerCase();
  if (REDACT_EXEMPT_KEYS.has(normalized)) return false;
  if (REDACT_EXACT_KEYS.has(normalized)) return true;
  return REDACT_KEY_SUBSTRINGS.some((part) => normalized.includes(part));
}

/**
 * How deep the redaction walk goes before giving up and
 * withholding the rest. Stored payloads are shallow row
 * snapshots and decision records; anything nested deeper is
 * not a shape a writer produces, and withholding beats
 * recursing on a planted structure.
 */
const MAX_REDACTION_DEPTH = 20;

function redactValue(value: unknown, depth: number): unknown {
  if (depth > MAX_REDACTION_DEPTH) return REDACTED_VALUE;
  if (Array.isArray(value)) {
    return value.map((entry) => redactValue(entry, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = isRedactedAuditKey(key) ? REDACTED_VALUE : redactValue(entry, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * One stored `old_data`/`new_data` payload as it may cross
 * the wire: a redacted record, or null when nothing was
 * stored. Writers store objects; a non-object payload (only
 * a planted or hand-written row can hold one) is wrapped as
 * `{ value }` after the same walk, so the wire shape is
 * always a record and nothing stored is silently dropped.
 */
export function redactAuditData(data: unknown): Record<string, unknown> | null {
  if (data === null || data === undefined) return null;
  const redacted = redactValue(data, 0);
  if (typeof redacted === 'object' && redacted !== null && !Array.isArray(redacted)) {
    return redacted as Record<string, unknown>;
  }
  return { value: redacted };
}
