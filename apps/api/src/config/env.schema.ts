import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseSentryDsn } from '../observability/sentry-dsn.js';

/**
 * Environment schema. The API refuses to boot with bad config (Playbook 0.5):
 * missing or malformed variables stop the process with a readable message
 * instead of failing at the first customer request.
 *
 * Two rules hold for everything in this file:
 *
 *   1. A message names the variable and the rule it broke, never its value.
 *      Configuration carries secrets, and a boot log is the easiest place to
 *      leak one. Tests assert this.
 *   2. Cross-field rules live in `superRefine` at the bottom, not in the
 *      services that read the variables, so a broken deployment fails at boot
 *      rather than at the first request that happens to use the feature.
 */

/** Coerces "true"/"false" and rejects anything else, rather than treating every string as true. */
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const port = z.coerce.number().int().min(1).max(65535);

/**
 * An optional provider variable: templates ship `NAME=` empty for
 * "not configured yet", so empty reads as unset (the required-when-
 * enabled rules below then name it at boot). A present value must
 * be non-empty.
 */
const optionalNonEmpty = z
  .union([z.literal(''), z.string().min(1)])
  .optional()
  .transform((v) => (v === '' ? undefined : v));

/** `optionalNonEmpty` for URLs. */
const optionalUrl = z
  .union([z.literal(''), z.string().url()])
  .optional()
  .transform((v) => (v === '' ? undefined : v));

/** A base64 secret that must decode to exactly this many bytes. */
const base64Key = (bytes: number) =>
  z
    .string()
    .refine((v) => {
      // Buffer.from(..., 'base64') never throws: it silently skips invalid
      // characters, so length alone is the only reliable check.
      try {
        return Buffer.from(v, 'base64').length === bytes;
      } catch {
        return false;
      }
    }, `must be ${bytes} bytes, base64-encoded`)
    .refine(
      (v) =>
        Buffer.from(v, 'base64').toString('base64').replace(/=+$/, '') === v.replace(/=+$/, ''),
      'must be valid base64',
    );

/** Secrets that only need to be long enough to be worth brute-forcing. */
const longSecret = z.string().min(32);

/**
 * An IANA timezone the runtime actually knows.
 *
 * A misspelled `Asia/Kathmandoo` is accepted by no formatter and would throw at
 * the first `Intl.DateTimeFormat` call, which for the SMS budget is inside a
 * request. Validating with the constructor here means a typo stops the boot
 * instead.
 *
 * The check accepts anything ICU accepts, which includes the legacy alias
 * `Asia/Katmandu` and offset zones such as `+05:45`. Both are meaningful to the
 * runtime, so refusing them would be gate-keeping rather than safety.
 */
const timeZone = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'must be a valid IANA timezone, e.g. Asia/Kathmandu');

/** Splits the comma-separated allowlist. Used by the schema and the service. */
export function parseCorsOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: port.default(4000),
    /** Public base URL, used in links and CORS defaults. */
    APP_URL: z.string().url().default('http://localhost:4000'),

    /**
     * DATABASE_URL is the app_backend role (least privilege).
     * MIGRATION_DATABASE_URL is the owner role and is only read by migration scripts.
     * They must never be the same role in production (Playbook 1.1).
     */
    DATABASE_URL: z.string().min(1).optional(),
    MIGRATION_DATABASE_URL: z.string().min(1).optional(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DB_SSL: bool.default(false),
    /** Postgres statement_timeout, milliseconds. 0 disables it. */
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(10_000),
    /** Kills a transaction left open by a buggy code path, milliseconds. */
    DB_IDLE_TX_TIMEOUT_MS: z.coerce.number().int().min(0).default(15_000),

    REDIS_URL: z.string().min(1).optional(),
    /**
     * Namespace for every key written to Redis. An empty string disables it,
     * which is what a dedicated instance wants. It exists because two
     * environments (or two apps) regularly share one managed Redis.
     */
    REDIS_KEY_PREFIX: z.string().default('etarkari:'),

    JWT_ACCESS_SECRET: longSecret.optional(),
    JWT_REFRESH_SECRET: longSecret.optional(),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** Validated on every token. Must differ per environment. */
    JWT_ISSUER: z.string().min(1).default('etarkari-api'),
    JWT_AUDIENCE: z.string().min(1).default('etarkari-clients'),

    /** 32 bytes, base64. AES-256-GCM for TOTP secrets and KYC numbers. */
    ENCRYPTION_KEY: base64Key(32).optional(),
    /** Bumped when ENCRYPTION_KEY is rotated; old ciphertext keeps its version. */
    ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).max(255).default(1),
    /**
     * Keys kept only to decrypt rows written before a rotation. Parallel to
     * `ENCRYPTION_KEY_PREVIOUS_VERSIONS`, comma-separated and in the same order.
     *
     * These are not "old secrets lying around": every ciphertext names its
     * version, and a read needs the key for that version. Dropping one
     * early makes those rows permanently unreadable, which for a TOTP secret
     * means the account cannot log in with MFA.
     */
    ENCRYPTION_KEY_PREVIOUS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),
    /** Versions of `ENCRYPTION_KEY_PREVIOUS`, same order, comma-separated. */
    ENCRYPTION_KEY_PREVIOUS_VERSIONS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
          .map((entry) => Number(entry)),
      ),
    /** HMAC-SHA256 key for OTP codes and recovery-code hashes. */
    HMAC_KEY: longSecret.optional(),

    CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),
    /**
     * The subset of `CORS_ORIGINS` that authenticates with cookies (the admin
     * and store consoles). Only these origins get
     * `Access-Control-Allow-Credentials`, because a credentialled response lets
     * any script on that origin read a cookie-authenticated reply.
     *
     * Defaults to the admin dev server. Must be a subset of `CORS_ORIGINS`:
     * an origin that is not allowed to call the API cannot be allowed to send
     * cookies to it, and allowing that combination would be a quiet hole.
     */
    CONSOLE_ORIGINS: z.string().default('http://localhost:3001'),
    /**
     * The customer web store origins that authenticate with cookies
     * (T8.02). Same rules as `CONSOLE_ORIGINS`: a subset of `CORS_ORIGINS`
     * receiving `Access-Control-Allow-Credentials`. Kept a separate
     * variable rather than folding the storefront into `CONSOLE_ORIGINS`:
     * the two surfaces have different audiences, and an operator must be
     * able to credential one without the other. Defaults to the web dev
     * server.
     */
    WEB_ORIGINS: z.string().default('http://localhost:3000'),

    /**
     * SMS gateway (T11.05). `log` is development only (refused in
     * production/staging below). `sparrow` is the live Sparrow SMS
     * adapter (`src/sms/adapters.ts`): selecting it requires
     * `SMS_API_KEY` (the dashboard API token) and `SMS_SENDER_ID`
     * (the NTA-approved sender identity), checked below so a
     * half-configured deployment refuses to boot instead of
     * failing at the first OTP. `aakash` remains a fail-loud stub:
     * no Aakash contract was documented for this account, so no
     * endpoint is invented for it.
     */
    SMS_PROVIDER: z.enum(['log', 'sparrow', 'aakash']).default('log'),
    /** Sparrow API token from the dashboard. A secret; never logged. */
    SMS_API_KEY: optionalNonEmpty,
    /** Sender identity registered with the gateway (Sparrow `from`). */
    SMS_SENDER_ID: optionalNonEmpty,
    /**
     * Sparrow send endpoint. Defaults to the endpoint in Sparrow's
     * public API guide (`http://api.sparrowsms.com/v2/sms/`).
     * Sparrow documents plain HTTP; if the account confirms an
     * HTTPS endpoint, set it here — OTPs and the token should not
     * travel plaintext when the provider offers TLS (runbook
     * `docs/runbooks/providers.md` §1). Boot warns in
     * production/staging while this is `http:`.
     */
    SPARROW_BASE_URL: z.string().url().default('http://api.sparrowsms.com/v2/sms/'),
    /** Global daily send cap, all phones. Warns at 80 %, stops at 100 %. */
    SMS_DAILY_BUDGET: z.coerce.number().int().positive().default(500),
    /**
     * Verification channels. Registration requires email + mobile
     * and the code goes to the email only (Gmail SMTP); login is by
     * email. Phone-code channels (WhatsApp below, SMS) stay dormant
     * behind config — no phone-code UI is selected now. SMS OTP
     * stays present but disabled until SMS_VERIFICATION_ENABLED=true
     * with a live SMS provider. At least one channel must be
     * enabled (below).
     */
    EMAIL_VERIFICATION_ENABLED: bool.default(true),
    SMS_VERIFICATION_ENABLED: bool.default(false),
    /**
     * Brevo transactional email over HTTPS (primary in production).
     * Render's free tier blocks outbound SMTP ports (587/465/25), so
     * Gmail SMTP there hangs until the provider timeout and no OTP
     * ever leaves; the Brevo API is plain HTTPS and unaffected.
     * Free plan: 300 emails/day, a single verified sender address is
     * enough (no domain needed). When BREVO_API_KEY is set it wins;
     * SMTP below is the fallback for hosts that allow SMTP (local,
     * a future VPS). Setup: docs/email-verification.md.
     */
    BREVO_API_KEY: optionalNonEmpty,
    /**
     * Sender for email OTP, `E-Tarkari <you@example.com>` or a bare
     * address. With Brevo it must be a verified sender in the Brevo
     * account. Falls back to SMTP_FROM when unset.
     */
    EMAIL_FROM: optionalNonEmpty,
    /** SMTP fallback for email OTP. Gmail: smtp.gmail.com:587 STARTTLS + app password. */
    SMTP_HOST: z.string().min(1).default('smtp.gmail.com'),
    SMTP_PORT: port.default(587),
    SMTP_SECURE: bool.default(false),
    SMTP_USER: optionalNonEmpty,
    SMTP_PASS: optionalNonEmpty,
    SMTP_FROM: optionalNonEmpty,
    /**
     * WhatsApp OTP (Meta WhatsApp Business Cloud API template
     * message; setup walkthrough docs/whatsapp-otp.md). Dormant:
     * no phone-code UI is selected now, so these are placeholders
     * for a later login option. All three are optional so the API
     * boots and serves email OTP without them; the whatsapp channel
     * is enabled only when all three are present. Partial config
     * is a boot error (below), like partial SMTP: a half-pasted
     * deployment must fail loudly naming the missing variables.
     */
    /** Phone number ID from Meta WhatsApp Manager (not the number itself). */
    WHATSAPP_PHONE_NUMBER_ID: optionalNonEmpty,
    /** Permanent system-user access token. A secret; never logged. */
    WHATSAPP_ACCESS_TOKEN: optionalNonEmpty,
    /** Approved authentication template name, e.g. `etarkari_otp`. */
    WHATSAPP_OTP_TEMPLATE_NAME: optionalNonEmpty,
    /** Template language code as approved in WhatsApp Manager. */
    WHATSAPP_OTP_TEMPLATE_LANG: z
      .union([z.literal(''), z.string().min(1)])
      .optional()
      .transform((v) => (v === '' || v === undefined ? 'en_US' : v)),
    /**
     * Timezone for the day boundaries the API computes itself: the SMS budget
     * counter, and later any daily report.
     *
     * Not the database's timezone and not the client's: it is the operator's,
     * because the bill and the counter must agree on what "today" means. Nepal
     * is UTC+05:45, so a UTC boundary falls at 05:45 local and a shifted one is
     * immediately visible as a mismatch.
     */
    TZ: timeZone.default('Asia/Kathmandu'),

    /** Dev/staging only. Production validation rejects any value here. */
    DEV_FIXED_OTP: z
      .string()
      .regex(/^[0-9]{6}$/, 'must be exactly 6 digits')
      .optional(),

    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(600).default(300),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(60),
    /** The database CHECK allows at most 10; stop before incrementing past it. */
    OTP_MAX_VERIFY_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_DAILY_CAP_PER_PHONE: z.coerce.number().int().positive().default(10),
    OTP_DAILY_CAP_PER_EMAIL: z.coerce.number().int().positive().default(10),
    OTP_DAILY_CAP_PER_IP: z.coerce.number().int().positive().default(30),

    /** Console session cookies (admin/store). */
    COOKIE_DOMAIN: z.string().optional(),
    COOKIE_SECURE: bool.default(false),
    /** Number of reverse proxies in front of the API; 0 means do not trust X-Forwarded-*. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

    /** Application-side gate. Must remain a subset of the database CHECK on users.phone. */
    PHONE_ALLOWED_REGEX: z
      .string()
      .default('^\\+9779[6-8][0-9]{8}$')
      .refine((v) => {
        try {
          new RegExp(v);
          return true;
        } catch {
          return false;
        }
      }, 'must be a valid regular expression'),

    /**
     * Object storage (T3.02, live at T11.04). `local` is the
     * development adapter: bytes on this machine's disk under
     * STORAGE_LOCAL_DIR, served back by the API itself. It is refused
     * in production/staging below, for the SMS_PROVIDER=log reason: a
     * fleet cannot share one disk, and a redeploy would orphan every
     * confirmed file. `s3` selects the S3-compatible adapter
     * (SigV4 presigned PUT/GET, `src/storage/`): selecting it
     * requires the full S3_* set (checked below) so the
     * missing-credentials failure is a boot error, not a first-upload
     * surprise. Bucket layout, policies and the owner checklist are
     * docs/runbooks/storage.md.
     */
    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    /**
     * Root of the local adapter. Relative paths resolve against the
     * process working directory. The default is a gitignored directory;
     * point it outside the repo (absolute) for a long-lived dev box so
     * `git clean` cannot take confirmed uploads with it.
     */
    STORAGE_LOCAL_DIR: z.string().min(1).default('.local-storage'),
    /** S3-compatible endpoint, supplied by the provider account. Never guessed. */
    S3_ENDPOINT: z.string().url().optional(),
    S3_REGION: z.string().min(1).optional(),
    /**
     * The private bucket: rider documents and return photos always
     * land here, and public purposes too unless S3_PUBLIC_BUCKET
     * splits them out. Never make this bucket public-read.
     */
    S3_BUCKET: z.string().min(1).optional(),
    /**
     * Optional second bucket for public purposes (catalog imagery),
     * so the public-read policy / CDN origin can never reach a
     * private object even by misconfiguration. Unset: one bucket,
     * and the runbook's prefix policy is the only wall between a
     * public image and a KYC document — the split is recommended.
     */
    S3_PUBLIC_BUCKET: z.string().min(1).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /**
     * Addressing style. `false` (default) is virtual-host style
     * (`<bucket>.<endpoint-host>/<key>`), what AWS S3 expects.
     * `true` is path style (`<endpoint>/<bucket>/<key>`), required
     * by MinIO and accepted by R2/B2. Wrong choice = provider 403s,
     * so it is explicit config, never guessed from the endpoint.
     */
    S3_FORCE_PATH_STYLE: bool.default(false),
    /**
     * Public base URL for public-purpose objects (CDN or bucket
     * public path), without a trailing key. Optional: without it
     * public files get no publicUrl from the S3 adapter and clients
     * fall back to the API public route. Private purposes never use
     * it, configured or not.
     */
    S3_PUBLIC_BASE_URL: z.string().url().optional(),
    /**
     * How long a minted private-document download URL lives. Capped
     * at 300 by the schema (roadmap §8: signed URLs expire ≤ 5 min)
     * so no deployment can quietly widen the window a leaked KYC
     * URL stays usable; the adapters enforce the same cap again.
     */
    S3_SIGNED_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(30).max(300).default(300),

    /**
     * Online payment providers (T5.03, live adapters T11.05). Each
     * provider is enabled separately and defaults to disabled:
     * initiation by a disabled provider answers 501
     * `NOT_IMPLEMENTED` before any state is written, while COD
     * and wallet keep working — the COD-only pilot is a valid
     * deployment. Enabling a provider requires its full
     * credential set (checked below) so a half-configured
     * deployment refuses to boot naming each missing variable,
     * instead of failing at the first checkout. The adapters
     * implement only the providers' public documented contracts
     * (eSewa ePay v2, Khalti ePayment; citations in
     * `docs/phase11-notes.md` §5); every value here still comes
     * from the actual merchant account — no credential is ever
     * guessed.
     */
    ESEWA_ENABLED: bool.default(false),
    /** eSewa product code issued for this merchant account (`product_code`). */
    ESEWA_MERCHANT_ID: optionalNonEmpty,
    /** eSewa HMAC signing secret for this account. Never logged. */
    ESEWA_SECRET_KEY: optionalNonEmpty,
    /**
     * ePay v2 form endpoint the customer's browser POSTs the
     * signed fields to. Documented: sandbox
     * `https://rc-epay.esewa.com.np/api/epay/main/v2/form`,
     * production `https://epay.esewa.com.np/api/epay/main/v2/form`.
     * Explicit config, not derived, so sandbox/production is a
     * deliberate deployment choice.
     */
    ESEWA_FORM_URL: optionalUrl,
    /**
     * ePay transaction-status endpoint (server-to-server
     * confirmation). Documented: sandbox
     * `https://rc.esewa.com.np/api/epay/transaction/status/`,
     * production `https://esewa.com.np/api/epay/transaction/status/`.
     * A different host from the form endpoint, hence its own
     * variable.
     */
    ESEWA_STATUS_URL: optionalUrl,
    /**
     * The success return URL sent as `success_url`: this API's
     * `GET /api/v1/webhooks/payments/esewa/return`. The failure
     * URL is derived by appending `/failure`. eSewa appends
     * `?data=<base64>` to the success URL, so it must carry no
     * query string of its own.
     */
    ESEWA_CALLBACK_URL: optionalUrl,
    KHALTI_ENABLED: bool.default(false),
    /**
     * Khalti live secret key from the merchant dashboard (sandbox
     * keys come from the test dashboard and are also labelled
     * "live"). Sent as `Authorization: Key <secret>`; never logged.
     */
    KHALTI_SECRET_KEY: optionalNonEmpty,
    /**
     * Khalti ePayment API base. Documented: sandbox
     * `https://dev.khalti.com/api/v2`, production
     * `https://khalti.com/api/v2`. The adapter appends the
     * documented `/epayment/initiate/` and `/epayment/lookup/`
     * paths; the refund endpoint lives outside `/v2` on the same
     * origin.
     */
    KHALTI_BASE_URL: optionalUrl,
    /**
     * The `return_url` sent at initiation: this API's
     * `GET /api/v1/webhooks/payments/khalti/return`. Khalti
     * redirects the customer there with query parameters; the
     * adapter then confirms by lookup, never by trusting them.
     */
    KHALTI_CALLBACK_URL: optionalUrl,
    /** Storefront URL sent as Khalti's required `website_url`. */
    KHALTI_WEBSITE_URL: optionalUrl,
    /**
     * Optional browser landing page for a finished provider
     * return (the web storefront). When set, the return routes
     * answer `302` here with `paymentId` and `outcome` query
     * parameters instead of the JSON acknowledgement. Unset, the
     * JSON ack is the answer (mobile WebViews can detect it).
     */
    PAYMENT_RETURN_REDIRECT_URL: optionalUrl,

    /**
     * Push provider (T7.07, Expo live at T11.05). `log` is the
     * development adapter: it records that a push would have been
     * sent and delivers nothing, so it is refused in
     * production/staging below, for the `SMS_PROVIDER=log`
     * reason. `expo` is the live Expo Push adapter
     * (`src/push/adapters.ts`) against Expo's documented public
     * API; it needs no credential by default, and
     * `EXPO_ACCESS_TOKEN` is sent when the project has enhanced
     * push security on. `fcm` remains a fail-loud stub: direct
     * FCM/APNs needs the Firebase/APNs credentials of an account
     * that does not exist yet, and Expo is the chosen route.
     */
    PUSH_PROVIDER: z.enum(['log', 'expo', 'fcm']).default('log'),
    /**
     * Expo access token for enhanced push security. Optional:
     * without it the documented API accepts sends for any Expo
     * push token; with enhanced security enabled on the project,
     * requests without it are refused. Never logged.
     */
    EXPO_ACCESS_TOKEN: optionalNonEmpty,

    /** Exactly one instance may run scheduled jobs. */
    RUN_JOBS: bool.default(true),
    /**
     * Which scheduler runs the maintenance jobs on the `RUN_JOBS` instance.
     *
     * `timer` (default): in-process `setInterval` timers. Redis is then used
     * only for OTP cooldowns, rate limits, the token deny-list and cache —
     * traffic-sized command volume. This is the right default for the
     * single-instance Render pilot: BullMQ's worker polling (blocking pop,
     * stalled checks, scheduler re-registration, per-iteration bookkeeping
     * for 15-second jobs) burned the whole 500k/month Upstash free quota in
     * about a day with almost no users (2026-12-26), and `RUN_JOBS` already
     * belongs on exactly one instance, so timers need no coordination.
     *
     * `bullmq`: opt-in for a deployment with a dedicated, non
     * command-metered Redis that wants queue-shared scheduling. Requires
     * `REDIS_URL` (superRefine below); never point it at a metered free
     * tier and expect the quota to survive.
     */
    JOB_RUNNER: z.enum(['timer', 'bullmq']).default('timer'),

    TOTP_ISSUER: z.string().min(1).default('E-Tarkari'),

    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

    /**
     * Error reporting (T11.07). `SENTRY_DSN` unset disables the
     * reporter cleanly; set, it must be a real DSN
     * (`https://<public-key>@<host>/<project-id>`) — validated by
     * the same parser the envelope adapter sends through, so a
     * pasted project URL refuses the boot instead of silently
     * dropping every event. Empty reads as unset (the optional-
     * provider pattern above).
     */
    SENTRY_DSN: optionalUrl.refine(
      (v) => v === undefined || parseSentryDsn(v) !== null,
      'must be a Sentry DSN: https://<public-key>@<host>/<project-id> ' +
        '(http is allowed only for a loopback ingest)',
    ),
    /** Sentry environment tag; defaults to NODE_ENV at the reporter. */
    SENTRY_ENVIRONMENT: optionalNonEmpty,
    /** Release tag (image tag / git SHA) stamped on every event. */
    SENTRY_RELEASE: optionalNonEmpty,
    /** Fraction of error events sent, 0..1. 1 = all (pilot default). */
    SENTRY_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1),

    /**
     * Operational alert routing (T11.07). The webhook receives the
     * JSON shape defined in `observability/alerts.ts`; point it at
     * a Slack/Telegram/email bridge. Unset, alerts fall back to
     * `error` log lines. The URL can itself be a capability
     * (bridge URLs embed tokens), so it is never logged, and
     * plaintext is refused outside loopback (superRefine below).
     */
    ALERT_WEBHOOK_URL: optionalUrl,
    /** Bearer token for the alert webhook, when the bridge checks one. */
    ALERT_WEBHOOK_TOKEN: optionalNonEmpty,
    /** Per-alert re-fire suppression window, minutes. */
    ALERT_COOLDOWN_MINUTES: z.coerce.number().int().min(1).max(1440).default(60),
    /** Low-stock product count that raises the warning alert. */
    ALERT_LOW_STOCK_COUNT: z.coerce.number().int().min(1).max(100_000).default(10),
    /** Single-queue depth that raises the warning alert. */
    ALERT_QUEUE_DEPTH: z.coerce.number().int().min(1).max(1_000_000).default(50),

    SWAGGER_ENABLED: bool.default(true),
  })
  .superRefine((value, ctx) => {
    const production = value.NODE_ENV === 'production';
    // Staging is production-shaped: it holds real customer data, so the same
    // unsafe-development settings must be refused there too.
    const productionLike = production || value.NODE_ENV === 'staging';
    // The whatsapp channel exists only fully configured (see the
    // WHATSAPP_* fields); partial config is refused below.
    const whatsappConfigured = Boolean(
      value.WHATSAPP_PHONE_NUMBER_ID &&
      value.WHATSAPP_ACCESS_TOKEN &&
      value.WHATSAPP_OTP_TEMPLATE_NAME,
    );

    if (productionLike) {
      const required: Array<keyof typeof value> = [
        'DATABASE_URL',
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'ENCRYPTION_KEY',
        'HMAC_KEY',
      ];
      for (const key of required) {
        if (!value[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when NODE_ENV is production or staging',
          });
        }
      }
      if (value.DEV_FIXED_OTP) {
        ctx.addIssue({
          code: 'custom',
          path: ['DEV_FIXED_OTP'],
          message: 'must never be set in production or staging',
        });
      }
      if (value.SMS_VERIFICATION_ENABLED && value.SMS_PROVIDER === 'log') {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_PROVIDER'],
          message:
            'log is not allowed in production or staging while SMS verification ' +
            'is enabled: OTPs would never be delivered',
        });
      }
      if (
        !value.EMAIL_VERIFICATION_ENABLED &&
        !value.SMS_VERIFICATION_ENABLED &&
        !whatsappConfigured
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_VERIFICATION_ENABLED'],
          message: 'at least one verification channel must be enabled',
        });
      }
      if (value.EMAIL_VERIFICATION_ENABLED) {
        // Either provider satisfies production email OTP: Brevo
        // HTTPS (BREVO_API_KEY + a sender) or full SMTP. Neither
        // complete = boot error naming both routes.
        const brevoReady = Boolean(value.BREVO_API_KEY && (value.EMAIL_FROM || value.SMTP_FROM));
        const smtpReady = Boolean(value.SMTP_USER && value.SMTP_PASS && value.SMTP_FROM);
        if (!brevoReady && !smtpReady) {
          if (!value.BREVO_API_KEY) {
            ctx.addIssue({
              code: 'custom',
              path: ['BREVO_API_KEY'],
              message:
                'is required when EMAIL_VERIFICATION_ENABLED=true in production or staging ' +
                'unless SMTP_USER/SMTP_PASS/SMTP_FROM are all set (Brevo HTTPS is the ' +
                'production route: free hosts such as Render block outbound SMTP)',
            });
          }
          if (!value.EMAIL_FROM && !value.SMTP_FROM) {
            ctx.addIssue({
              code: 'custom',
              path: ['EMAIL_FROM'],
              message:
                'is required when EMAIL_VERIFICATION_ENABLED=true in production or staging ' +
                '(the verified Brevo sender, or set SMTP_FROM)',
            });
          }
          for (const key of ['SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const) {
            if (!value[key]) {
              ctx.addIssue({
                code: 'custom',
                path: [key],
                message:
                  'is required when EMAIL_VERIFICATION_ENABLED=true in production or ' +
                  'staging unless BREVO_API_KEY + EMAIL_FROM are set',
              });
            }
          }
        }
      }
      if (value.PUSH_PROVIDER === 'log') {
        ctx.addIssue({
          code: 'custom',
          path: ['PUSH_PROVIDER'],
          message:
            'log is not allowed in production or staging: push notifications would ' +
            'never be delivered. Configure PUSH_PROVIDER=expo (the live Expo adapter) ' +
            'so the gap is visible, not silent.',
        });
      }
      if (value.STORAGE_PROVIDER === 'local') {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_PROVIDER'],
          message:
            'local is not allowed in production or staging: uploads would live on one ' +
            "instance's disk and vanish on redeploy. Configure STORAGE_PROVIDER=s3 with " +
            'the full S3_* set.',
        });
      }
      if (parseCorsOrigins(value.CORS_ORIGINS).includes('*')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'must not contain a wildcard in production or staging',
        });
      }
      for (const field of ['CONSOLE_ORIGINS', 'WEB_ORIGINS'] as const) {
        if (parseCorsOrigins(value[field]).includes('*')) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: 'must not contain a wildcard: credentials cannot be sent to a wildcard origin',
          });
        }
      }
    }

    // Selecting S3 without its full configuration is a boot error in
    // every environment, not only production: "which variables are
    // missing" must be answered by the schema (naming each one)
    // rather than rediscovered at the first upload.
    // S3_PUBLIC_BUCKET / S3_PUBLIC_BASE_URL stay optional (see their
    // fields). A plaintext endpoint is refused outside loopback:
    // presigned URLs are bearer capabilities and the secret-key
    // signatures deserve TLS; loopback stays allowed so a local
    // MinIO proof (docs/runbooks/storage.md) needs no certificate.
    if (value.STORAGE_PROVIDER === 's3') {
      const required: Array<keyof typeof value> = [
        'S3_ENDPOINT',
        'S3_REGION',
        'S3_BUCKET',
        'S3_ACCESS_KEY_ID',
        'S3_SECRET_ACCESS_KEY',
      ];
      for (const key of required) {
        if (!value[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when STORAGE_PROVIDER=s3',
          });
        }
      }
      if (value.S3_ENDPOINT) {
        // superRefine also runs when the field itself is malformed;
        // the url() check owns that error, so only parse what parses.
        let endpoint: URL | null = null;
        try {
          endpoint = new URL(value.S3_ENDPOINT);
        } catch {
          endpoint = null;
        }
        if (endpoint) {
          const loopback = ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
          if (endpoint.protocol !== 'https:' && !loopback) {
            ctx.addIssue({
              code: 'custom',
              path: ['S3_ENDPOINT'],
              message: 'must be https (http is allowed only for a loopback MinIO)',
            });
          }
        }
      }
      if (value.S3_PUBLIC_BUCKET && value.S3_PUBLIC_BUCKET === value.S3_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_PUBLIC_BUCKET'],
          message:
            'must differ from S3_BUCKET: naming the private bucket as the public ' +
            'bucket would put KYC documents behind the public-read policy',
        });
      }
    }

    // The alert webhook carries operational detail and its URL may
    // embed a bridge token: https everywhere except loopback, where
    // the fake-webhook proof (scripts/observability-smoke.mjs) runs.
    if (value.ALERT_WEBHOOK_URL) {
      let webhook: URL | null = null;
      try {
        webhook = new URL(value.ALERT_WEBHOOK_URL);
      } catch {
        webhook = null;
      }
      if (webhook) {
        const loopback = ['localhost', '127.0.0.1', '::1'].includes(webhook.hostname);
        if (webhook.protocol !== 'https:' && !loopback) {
          ctx.addIssue({
            code: 'custom',
            path: ['ALERT_WEBHOOK_URL'],
            message: 'must be https (http is allowed only for a loopback bridge)',
          });
        }
      }
    }

    if (
      !value.EMAIL_VERIFICATION_ENABLED &&
      !value.SMS_VERIFICATION_ENABLED &&
      !whatsappConfigured
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_VERIFICATION_ENABLED'],
        message: 'at least one verification channel must be enabled',
      });
    }
    // A Brevo key with no sender anywhere is a boot error: Brevo
    // rejects unverified/absent senders at send time, which would
    // surface as silent OTP failure instead of a named variable.
    if (value.BREVO_API_KEY && !value.EMAIL_FROM && !value.SMTP_FROM) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'is required when BREVO_API_KEY is set (the verified Brevo sender)',
      });
    }
    if (value.EMAIL_FROM && !/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/.test(value.EMAIL_FROM)) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'must contain an email address, e.g. "E-Tarkari <you@example.com>"',
      });
    }
    // Partial SMTP config is a boot error everywhere (unless Brevo
    // carries mail and SMTP is just leftover sender config): a
    // half-set mailer would fail at the first email OTP instead of
    // at boot.
    {
      const brevoReady = Boolean(value.BREVO_API_KEY && (value.EMAIL_FROM || value.SMTP_FROM));
      const smtpKeys = ['SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
      const set = smtpKeys.filter((key) => value[key]);
      if (!brevoReady && set.length > 0 && set.length < smtpKeys.length) {
        for (const key of smtpKeys) {
          if (!value[key]) {
            ctx.addIssue({
              code: 'custom',
              path: [key],
              message: 'is required when any SMTP_* credential is set',
            });
          }
        }
      }
    }

    // Partial WhatsApp config is a boot error everywhere, for the
    // SMTP reason above: phone verification would otherwise report
    // "not available" with no hint which variable was forgotten.
    // Absent entirely is fine — email OTP carries the pilot until
    // the Meta setup (docs/whatsapp-otp.md) is done.
    {
      const whatsappKeys = [
        'WHATSAPP_PHONE_NUMBER_ID',
        'WHATSAPP_ACCESS_TOKEN',
        'WHATSAPP_OTP_TEMPLATE_NAME',
      ] as const;
      const set = whatsappKeys.filter((key) => value[key]);
      if (set.length > 0 && set.length < whatsappKeys.length) {
        for (const key of whatsappKeys) {
          if (!value[key]) {
            ctx.addIssue({
              code: 'custom',
              path: [key],
              message: 'is required when any WHATSAPP_* variable is set',
            });
          }
        }
      }
    }

    // Selecting Sparrow without its token/sender identity is a
    // boot error in every environment (T11.05), for the S3
    // reason: OTP delivery is on the login path, and "which
    // variables are missing" must be answered by the schema, not
    // rediscovered as a failed login. `aakash` stays a stub and
    // requires nothing — it refuses loudly at send time instead.
    if (value.SMS_PROVIDER === 'sparrow') {
      for (const key of ['SMS_API_KEY', 'SMS_SENDER_ID'] as const) {
        if (!value[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when SMS_PROVIDER=sparrow',
          });
        }
      }
      // Plain HTTP is not a boot refusal: Sparrow's public guide
      // documents it, and refusing would make the documented
      // integration undeployable if the account has no HTTPS
      // endpoint. The module boot warning + runbook carry the
      // decision; see SPARROW_BASE_URL above.
      const base = new URL(value.SPARROW_BASE_URL);
      if (base.protocol !== 'https:' && base.protocol !== 'http:') {
        ctx.addIssue({
          code: 'custom',
          path: ['SPARROW_BASE_URL'],
          message: 'must be an http(s) URL',
        });
      }
    }

    // Enabling a payment provider without its full credential set is
    // a boot error in every environment (T5.03), for the S3 reason:
    // "which variables are missing" is answered by the schema,
    // naming each one, rather than rediscovered at the first
    // checkout. Credentials set while disabled are allowed
    // (pre-provisioning a deployment before the flip); the adapter
    // still refuses while disabled. Provider URLs must be https
    // when enabled — signed payment traffic and callback payloads
    // do not travel plaintext — except loopback, so a local sandbox
    // harness stays possible.
    const paymentRequirements = {
      ESEWA: [
        'ESEWA_MERCHANT_ID',
        'ESEWA_SECRET_KEY',
        'ESEWA_FORM_URL',
        'ESEWA_STATUS_URL',
        'ESEWA_CALLBACK_URL',
      ],
      KHALTI: ['KHALTI_SECRET_KEY', 'KHALTI_BASE_URL', 'KHALTI_CALLBACK_URL', 'KHALTI_WEBSITE_URL'],
    } as const;
    for (const provider of ['ESEWA', 'KHALTI'] as const) {
      if (!value[`${provider}_ENABLED`]) continue;
      for (const key of paymentRequirements[provider]) {
        if (!value[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `is required when ${provider}_ENABLED=true`,
          });
        }
      }
      for (const key of paymentRequirements[provider]) {
        if (!key.endsWith('_URL')) continue;
        const raw = value[key];
        if (!raw) continue;
        const url = new URL(raw);
        const loopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
        if (url.protocol !== 'https:' && !loopback) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `must use https when ${provider}_ENABLED=true (loopback excepted)`,
          });
        }
      }
    }

    // Structural, so it applies everywhere: a credentialled origin that is
    // not in the allowlist is never reachable, and silently having no
    // effect is worse than refusing to boot.
    {
      const allowedOrigins = new Set(parseCorsOrigins(value.CORS_ORIGINS));
      for (const field of ['CONSOLE_ORIGINS', 'WEB_ORIGINS'] as const) {
        for (const origin of parseCorsOrigins(value[field])) {
          if (!allowedOrigins.has(origin)) {
            ctx.addIssue({
              code: 'custom',
              path: [field],
              message: `contains "${origin}", which is not in CORS_ORIGINS`,
            });
          }
        }
      }
    }

    if (productionLike && !value.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message:
          'must be true in production and staging: session cookies would travel over plaintext HTTP',
      });
    }

    if (productionLike) {
      // Loopback defaults left in place mean the operator forgot to set
      // the public origins: credentialled browser calls would fail (or,
      // worse, a same-host attacker page would be trusted). Refuse.
      const loopback = (raw: string): boolean => {
        try {
          return ['localhost', '127.0.0.1', '::1'].includes(new URL(raw).hostname);
        } catch {
          return false;
        }
      };
      if (loopback(value.APP_URL)) {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_URL'],
          message: 'must not be a loopback URL in production or staging',
        });
      }
      for (const field of ['CORS_ORIGINS', 'CONSOLE_ORIGINS', 'WEB_ORIGINS'] as const) {
        if (parseCorsOrigins(value[field]).some(loopback)) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: 'must not contain loopback origins in production or staging',
          });
        }
      }
    }

    if (production) {
      // Production only: these are acceptable on a single-instance staging box
      // and unacceptable where real traffic runs.
      if (!value.REDIS_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['REDIS_URL'],
          message:
            'is required in production: the in-memory cache is per-process, so rate limits ' +
            'and token deny-lists would not hold across instances',
        });
      }
    }

    if (value.JOB_RUNNER === 'bullmq' && !value.REDIS_URL) {
      // Explicit opt-in with nowhere to queue: refuse the boot naming the
      // fix instead of silently falling back to timers, which would hide
      // that the deployment is not running the scheduler it asked for.
      ctx.addIssue({
        code: 'custom',
        path: ['JOB_RUNNER'],
        message:
          'JOB_RUNNER=bullmq requires REDIS_URL; set REDIS_URL or use ' +
          'JOB_RUNNER=timer (in-process timers, Redis only for OTP/rate-limit/cache)',
      });
    }

    if (value.REDIS_URL && !/^rediss?:\/\//.test(value.REDIS_URL)) {
      // Managed Redis consoles (Upstash) also show an https REST URL beside
      // the Redis connection string. Pasting that here boots fine and then
      // fails every cache call, which the fail-closed rate limiter turns
      // into 429 on all logins. Refuse it at boot with the fix named.
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_URL'],
        message:
          'must be a Redis connection string starting with redis:// or rediss://, ' +
          'not an https REST URL',
      });
    }

    if (value.SWAGGER_ENABLED && productionLike) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'must be false in production and staging: the API surface would be published',
      });
    }

    // Secrets that protect different things must not share a value. Sharing one
    // means a leak of either weakens both, and it usually comes from someone
    // copying a line in a deployment template.
    const secrets: Array<[keyof typeof value, string | undefined]> = [
      ['JWT_ACCESS_SECRET', value.JWT_ACCESS_SECRET],
      ['JWT_REFRESH_SECRET', value.JWT_REFRESH_SECRET],
      ['HMAC_KEY', value.HMAC_KEY],
    ];
    const seen = new Map<string, string>();
    for (const [name, secret] of secrets) {
      if (!secret) continue;
      const fingerprint = createHash('sha256').update(secret).digest('hex');
      const first = seen.get(fingerprint);
      if (first) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: `must differ from ${first}`,
        });
      } else {
        seen.set(fingerprint, name);
      }
    }

    // MIGRATION_DATABASE_URL is the owner role and must never be the runtime
    // role: that would silently hand the API DDL rights.
    if (
      value.DATABASE_URL &&
      value.MIGRATION_DATABASE_URL &&
      value.DATABASE_URL === value.MIGRATION_DATABASE_URL
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MIGRATION_DATABASE_URL'],
        message: 'must differ from DATABASE_URL: the API must not run with the migration role',
      });
    }

    // The keyring has to be co-consistent or a rotation silently strands rows.
    {
      const previousKeys = value.ENCRYPTION_KEY_PREVIOUS;
      const previousVersions = value.ENCRYPTION_KEY_PREVIOUS_VERSIONS;

      if (previousKeys.length !== previousVersions.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENCRYPTION_KEY_PREVIOUS'],
          message:
            'must list one key per version: ENCRYPTION_KEY_PREVIOUS and ' +
            `ENCRYPTION_KEY_PREVIOUS_VERSIONS have ${previousKeys.length} and ` +
            `${previousVersions.length} entries`,
        });
      }

      if (previousKeys.length > 0 && !value.ENCRYPTION_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENCRYPTION_KEY_PREVIOUS'],
          message: 'is set but ENCRYPTION_KEY is not: previous keys exist only to decrypt',
        });
      }

      const versionSet = new Set<number>();
      for (const [index, version] of previousVersions.entries()) {
        if (!Number.isInteger(version) || version < 1 || version > 255) {
          ctx.addIssue({
            code: 'custom',
            path: ['ENCRYPTION_KEY_PREVIOUS_VERSIONS'],
            message: `entry ${index + 1} is not an integer between 1 and 255`,
          });
          continue;
        }
        if (version === value.ENCRYPTION_KEY_VERSION) {
          ctx.addIssue({
            code: 'custom',
            path: ['ENCRYPTION_KEY_PREVIOUS_VERSIONS'],
            message: `contains the current version ${version}: a key cannot be both`,
          });
        }
        if (versionSet.has(version)) {
          ctx.addIssue({
            code: 'custom',
            path: ['ENCRYPTION_KEY_PREVIOUS_VERSIONS'],
            message: `lists version ${version} more than once`,
          });
        }
        versionSet.add(version);
      }

      // Previous keys are base64 32-byte values just like the current one. A
      // blank entry from a trailing comma would otherwise pass as "no key" and
      // fail only at the first decryption.
      for (const [index, raw] of previousKeys.entries()) {
        const decoded = Buffer.from(raw, 'base64');
        const canonical = decoded.toString('base64').replace(/=+$/, '');
        if (decoded.length !== 32 || canonical !== raw.replace(/=+$/, '')) {
          ctx.addIssue({
            code: 'custom',
            path: ['ENCRYPTION_KEY_PREVIOUS'],
            message: `entry ${index + 1} must be a 32-byte base64 key`,
          });
        }
      }
    }
  });

/**
 * The shape callers see. `CORS_ORIGINS` is a string on the way in and a parsed
 * array on the way out, which is why the output type cannot be inferred
 * directly from the input object.
 */
export type Env = z.infer<typeof envSchema> & {
  corsOrigins: string[];
  consoleOrigins: string[];
  webOrigins: string[];
};

/** Parses and validates the environment. Throws a readable, grouped error. */
export function validateEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (parsed.success) {
    return {
      ...parsed.data,
      corsOrigins: parseCorsOrigins(parsed.data.CORS_ORIGINS),
      consoleOrigins: parseCorsOrigins(parsed.data.CONSOLE_ORIGINS),
      webOrigins: parseCorsOrigins(parsed.data.WEB_ORIGINS),
    };
  }

  // Only the variable name and the rule are printed. issue.message comes from
  // our own schema definitions and never embeds the received value; issue.input
  // does, so it is deliberately not used.
  const details = parsed.error.issues
    .map((issue) => {
      const name = issue.path.join('.') || '(root)';
      return `  - ${name}: ${issue.message}`;
    })
    .join('\n');
  throw new Error(
    `Invalid environment configuration (${parsed.error.issues.length} problem(s)):\n${details}\n\nSee .env.example.`,
  );
}
