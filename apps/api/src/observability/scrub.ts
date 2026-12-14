/**
 * Redaction for anything leaving the process to an observability
 * sink (Sentry event, alert webhook) — T11.07, extending ADR 0009.
 *
 * The pino pipeline redacts by enumerated path, which works for log
 * lines whose shape we control. An error event is the opposite: its
 * message, stack and context are assembled from whatever was thrown,
 * so the scrub here is by *key name at any depth* plus *value
 * patterns* for the secret shapes this system actually mints
 * (bearer/JWT tokens, signed-URL query capabilities, DSN public
 * keys, Nepali phone numbers, `key=value` fragments in free text).
 *
 * This is defence in depth, not a licence to attach secrets: callers
 * still pass only ids, counts, codes and paths (see
 * `error-reporter.ts`). The sentinel test in `scrub.test.ts` is the
 * ADR 0009 contract for this sink: a new secret-bearing field gets a
 * key here and a sentinel there in the same change.
 */

export const REDACTED = '[redacted]';

/**
 * Key names whose values never leave, compared after lower-casing
 * and stripping non-alphanumerics, so `account_ref`, `accountRef`
 * and `Account-Ref` are one entry. Mirrors the logger's redaction
 * list (`common/logging/logger.config.ts`) plus the observability
 * sink's own credentials (DSN, webhook URL/token).
 */
const SENSITIVE_KEYS = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'xapikey',
  'xcsrftoken',
  'xsentryauth',
  'apikey',
  'password',
  'currentpassword',
  'newpassword',
  'code',
  'otp',
  'totp',
  'recoverycode',
  'refreshtoken',
  'accesstoken',
  'pushtoken',
  'token',
  'secret',
  'secretbase32',
  'signature',
  'signedurl',
  'uploadurl',
  'phone',
  'customerphone',
  'recipientphone',
  'identifier',
  'nid',
  'citizenshipno',
  'citizenshipnumber',
  'licensenumber',
  'vehiclenumber',
  'accountref',
  'latitude',
  'longitude',
  'dsn',
  'sentrydsn',
  'webhookurl',
  'alertwebhookurl',
  'alertwebhooktoken',
  'expoaccesstoken',
  'privatekey',
  'encryptionkey',
  'hmackey',
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** True when a field name alone condemns its value. Exported for tests. */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalizeKey(key));
}

/**
 * Query parameter names that turn a URL into a capability. Their
 * values are redacted in place so the path — the diagnostically
 * useful part — survives.
 */
const SENSITIVE_QUERY_PARAMS =
  'signature|x-amz-signature|x-amz-credential|x-amz-security-token|token|access_token|refresh_token|api_key|apikey|secret|password|otp|code|auth|key';

/**
 * Scrubs one free-text string: error messages and stack lines are
 * where a secret ends up when nobody meant to log it (a provider
 * error echoing the request, a signed URL in a fetch failure).
 */
export function scrubString(input: string): string {
  let out = input;
  // Authorization schemes: `Bearer <token>`, `Basic <base64>`.
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`);
  // JWTs (three base64url segments, header starts `eyJ`).
  out = out.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED);
  // DSN-shaped URLs: `https://<public-key>@host/<project>` — the key
  // is a write capability for the error project, never event data.
  out = out.replace(/(https?:\/\/)[^/@\s:]+(?::[^/@\s]*)?@/gi, `$1${REDACTED}@`);
  // Signed-URL / capability query parameters.
  out = out.replace(
    new RegExp(`([?&](?:${SENSITIVE_QUERY_PARAMS})=)[^&\\s"']+`, 'gi'),
    `$1${REDACTED}`,
  );
  // `key=value` / `key: value` fragments naming a sensitive field,
  // e.g. a provider body echoed into an exception message.
  out = out.replace(
    /\b(password|currentPassword|newPassword|otp|totp|recoveryCode|refreshToken|accessToken|pushToken|api[_-]?key|secret|account[_-]?ref|citizenship[_-]?(?:no|number)|license[_-]?number|vehicle[_-]?number|token)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi,
    `$1=${REDACTED}`,
  );
  // Nepali mobile numbers, with or without the country code: the
  // logger masks these, and an error sink is kept at least as long.
  out = out.replace(/\+?977[\s-]?9\d{9}\b/g, REDACTED);
  out = out.replace(/\b9[678]\d{8}\b/g, REDACTED);
  return out;
}

const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 50;
const MAX_STRING_LENGTH = 2000;

/**
 * Deep-scrubs an arbitrary context value for an outbound event:
 * sensitive keys lose their values at any depth, strings pass
 * through {@link scrubString} and are length-capped, and the walk
 * is bounded (depth, breadth, cycles) so a pathological context
 * cannot turn error reporting into a second incident.
 */
export function scrubValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    const scrubbed = scrubString(value);
    return scrubbed.length > MAX_STRING_LENGTH
      ? `${scrubbed.slice(0, MAX_STRING_LENGTH)}…[truncated]`
      : scrubbed;
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: scrubString(value.message) };
  }
  if (typeof value !== 'object') return undefined;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.slice(0, MAX_ARRAY_ITEMS).map((item) => scrubValue(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? REDACTED : scrubValue(entry, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}
