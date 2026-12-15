# E-Tarkari API

NestJS REST API (ES modules, ADR 0002) for the customer app, rider app,
admin/store console and web store. Phases 2–7 are complete: identity and
access (mobile OTP, console password + TOTP, rotating refresh sessions,
role/ownership authorization), stores/catalog/inventory, discovery, cart,
checkout, orders and offers, payments/wallet/refunds/returns/reviews,
rider dispatch/delivery/payouts and store settlement, and
owner/admin management with notifications, reports and support basics.
Provider integrations that need real credentials (SMS, eSewa/Khalti,
push, S3) are fail-loud stubs until Phase 11 — the API refuses to fake
them. The client apps are Phases 8–10.

The machine-readable contract is [`openapi.json`](openapi.json) (OpenAPI
3.1, 170 paths, 221 operations), generated from the same Zod schemas the
routes validate with (ADR 0005). Every operation carries a summary, a
description, an illustrative schema-generated example for each JSON body
(values are placeholders, not real data), and an `x-roles` extension
naming its audience; the guards enforce that same declaration (ADR
0017). Which database tables each endpoint family exposes — and which
are deliberately internal — is audited in
[`docs/api-completeness.md`](../../docs/api-completeness.md).

## Run

Prerequisites are in the [root README](../../README.md#requirements). From
the repository root:

```bash
pnpm install
cp .env.example .env                 # database tooling (roles, passwords)
cp apps/api/.env.example apps/api/.env
pnpm db:up                           # roles + database + extensions
pnpm db:migrate                      # applies db/migrations in order
pnpm db:seed                         # demo data (dev only)
pnpm dev:api                         # nest start --watch, http://localhost:4000
```

Other ways to run the same build:

```bash
pnpm --filter @etarkari/api build    # nest build -> apps/api/dist
pnpm --filter @etarkari/api start    # node dist/main.js
```

Surfaces once it is up:

| URL                                           | What                                                  |
| --------------------------------------------- | ----------------------------------------------------- |
| `GET http://localhost:4000/health`            | liveness; no dependencies checked                     |
| `GET http://localhost:4000/ready`             | readiness (database, cache); 503 when not ready       |
| `http://localhost:4000/docs`                  | Swagger UI (only when `SWAGGER_ENABLED`, never prod)  |
| `GET http://localhost:4000/api/v1/...`        | the versioned API; everything below is under it       |
| `GET http://localhost:4000/api/v1/app/config` | public client config (flags, support phone, language) |
| `GET http://localhost:4000/api/v1/banners`    | public home-screen banners (active, in window)        |
| `GET http://localhost:4000/api/v1/categories` | public category tree                                  |

Boot is fail-fast: the environment is validated before Nest is constructed
and a bad deployment exits naming the offending variables — never their
values. With Swagger enabled the generated OpenAPI document is also verified
against the routes actually served, so an undocumented route or a route
whose declared audience disagrees with the document fails the boot.

## Environment

Validated at startup by `src/config/env.schema.ts` (57 variables;
`.env.example` lists exactly the same set, pinned by a test). "Required"
below means the schema refuses to boot without it in that environment;
several secrets are optional in development so the API can boot before auth
is configured, and the feature that needs one then fails loudly instead.

| Variable                                                                 | Default                                       | Notes                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                               | `development`                                 | `development` / `test` / `staging` / `production`                                                                                                                                                     |
| `PORT`                                                                   | `4000`                                        | 1–65535                                                                                                                                                                                               |
| `APP_URL`                                                                | `http://localhost:4000`                       | public base URL                                                                                                                                                                                       |
| `DATABASE_URL`                                                           | —                                             | runtime connection as `app_backend` (least privilege). Required in staging/production                                                                                                                 |
| `MIGRATION_DATABASE_URL`                                                 | —                                             | owner role, for migration/test tooling and `create-admin` only. Must differ from `DATABASE_URL`; the API never serves traffic with it                                                                 |
| `DB_POOL_MAX`                                                            | `10`                                          | 1–100                                                                                                                                                                                                 |
| `DB_SSL`                                                                 | `false`                                       | `true`/`false` only                                                                                                                                                                                   |
| `DB_STATEMENT_TIMEOUT_MS`                                                | `10000`                                       | Postgres `statement_timeout`; `0` disables                                                                                                                                                            |
| `DB_IDLE_TX_TIMEOUT_MS`                                                  | `15000`                                       | kills a transaction left open by a bug; `0` disables                                                                                                                                                  |
| `REDIS_URL`                                                              | —                                             | **required in production**. Unset = in-process memory cache (one instance only, ADR 0013)                                                                                                             |
| `REDIS_KEY_PREFIX`                                                       | `etarkari:`                                   | namespace for every Redis key; empty string disables it                                                                                                                                               |
| `JWT_ACCESS_SECRET`                                                      | —                                             | ≥32 chars, must differ from the other secrets. Required in staging/production                                                                                                                         |
| `JWT_REFRESH_SECRET`                                                     | —                                             | ≥32 chars, distinct. Required in staging/production                                                                                                                                                   |
| `JWT_ACCESS_TTL_SECONDS`                                                 | `900`                                         | access-token lifetime (15 min)                                                                                                                                                                        |
| `JWT_REFRESH_TTL_DAYS`                                                   | `30`                                          | refresh-token family lifetime                                                                                                                                                                         |
| `JWT_ISSUER`                                                             | `etarkari-api`                                | checked on every token; differ per environment                                                                                                                                                        |
| `JWT_AUDIENCE`                                                           | `etarkari-clients`                            | checked on every token                                                                                                                                                                                |
| `ENCRYPTION_KEY`                                                         | —                                             | exactly 32 bytes, base64. AES-256-GCM for TOTP secrets/KYC (ADR 0006). Required in staging/production                                                                                                 |
| `ENCRYPTION_KEY_VERSION`                                                 | `1`                                           | 1–255; bump on rotation, old ciphertext keeps its version byte                                                                                                                                        |
| `ENCRYPTION_KEY_PREVIOUS`                                                | empty                                         | comma-separated previous keys kept only to decrypt pre-rotation rows                                                                                                                                  |
| `ENCRYPTION_KEY_PREVIOUS_VERSIONS`                                       | empty                                         | their versions, same order; a misaligned keyring refuses to boot                                                                                                                                      |
| `HMAC_KEY`                                                               | —                                             | ≥32 chars, distinct. HMAC-SHA256 for OTP and recovery-code hashes. Required in staging/production                                                                                                     |
| `CORS_ORIGINS`                                                           | `http://localhost:3000,http://localhost:3001` | comma-separated allowlist; no `*` in staging/production                                                                                                                                               |
| `CONSOLE_ORIGINS`                                                        | `http://localhost:3001`                       | subset of `CORS_ORIGINS` that may send cookies; only these get `Access-Control-Allow-Credentials`                                                                                                     |
| `WEB_ORIGINS`                                                            | `http://localhost:3000`                       | customer web store subset of `CORS_ORIGINS` that may send cookies (T8.02)                                                                                                                             |
| `SMS_PROVIDER`                                                           | `log`                                         | `log` records in memory and never delivers (refused in staging/production). `sparrow`/`aakash` are stubs that throw `NOT_IMPLEMENTED` until a vendor is chosen                                        |
| `SMS_API_KEY`                                                            | —                                             | provider credential (unused while `log`)                                                                                                                                                              |
| `SMS_SENDER_ID`                                                          | —                                             | provider sender id (unused while `log`)                                                                                                                                                               |
| `SMS_DAILY_BUDGET`                                                       | `500`                                         | global daily send cap; warns at 80 %, stops at 100 %                                                                                                                                                  |
| `TZ`                                                                     | `Asia/Kathmandu`                              | IANA zone for day boundaries the API computes (SMS budget, OTP caps)                                                                                                                                  |
| `DEV_FIXED_OTP`                                                          | —                                             | exactly 6 digits; refused in staging/production                                                                                                                                                       |
| `OTP_TTL_SECONDS`                                                        | `300`                                         | code lifetime                                                                                                                                                                                         |
| `OTP_RESEND_COOLDOWN_SECONDS`                                            | `60`                                          | per phone + purpose                                                                                                                                                                                   |
| `OTP_MAX_VERIFY_ATTEMPTS`                                                | `5`                                           | 1–10; the database has `CHECK (attempts <= 10)`                                                                                                                                                       |
| `OTP_DAILY_CAP_PER_PHONE`                                                | `10`                                          | issued codes per phone per local day                                                                                                                                                                  |
| `OTP_DAILY_CAP_PER_IP`                                                   | `30`                                          | issued codes per IP per local day                                                                                                                                                                     |
| `COOKIE_DOMAIN`                                                          | —                                             | session cookie domain; unset = host-only (safer default)                                                                                                                                              |
| `COOKIE_SECURE`                                                          | `false`                                       | **must be `true` in production**                                                                                                                                                                      |
| `TRUST_PROXY_HOPS`                                                       | `0`                                           | reverse proxies in front of the API; `0` = do not trust `X-Forwarded-*`                                                                                                                               |
| `PHONE_ALLOWED_REGEX`                                                    | `^\+9779[6-8][0-9]{8}$`                       | app-side phone gate; must stay a subset of the DB `CHECK`                                                                                                                                             |
| `STORAGE_PROVIDER`                                                       | `local`                                       | `local` = disk under `STORAGE_LOCAL_DIR`, served by the API (refused in staging/production). `s3` = S3-compatible stub throwing `NOT_IMPLEMENTED` until T11.04; requires the full `S3_*` set below    |
| `STORAGE_LOCAL_DIR`                                                      | `.local-storage`                              | local adapter root; relative to the working directory, gitignored. Point it outside the repo on a long-lived dev box                                                                                  |
| `S3_ENDPOINT`                                                            | —                                             | S3-compatible endpoint from the provider account; required when `STORAGE_PROVIDER=s3`, never guessed                                                                                                  |
| `S3_REGION`                                                              | —                                             | required when `STORAGE_PROVIDER=s3`                                                                                                                                                                   |
| `S3_BUCKET`                                                              | —                                             | required when `STORAGE_PROVIDER=s3`                                                                                                                                                                   |
| `S3_ACCESS_KEY_ID`                                                       | —                                             | required when `STORAGE_PROVIDER=s3`                                                                                                                                                                   |
| `S3_SECRET_ACCESS_KEY`                                                   | —                                             | required when `STORAGE_PROVIDER=s3`                                                                                                                                                                   |
| `S3_PUBLIC_BASE_URL`                                                     | —                                             | optional CDN/public base for public-purpose images; private purposes never use it                                                                                                                     |
| `ESEWA_ENABLED`                                                          | `false`                                       | eSewa adapter is a fail-loud stub until T11.05 (initiation/webhook 501, rollback whole); enabling requires the full `ESEWA_*` set below                                                               |
| `ESEWA_MERCHANT_ID`                                                      | —                                             | merchant id from the eSewa account; required when `ESEWA_ENABLED=true`, never guessed                                                                                                                 |
| `ESEWA_SECRET_KEY`                                                       | —                                             | signing secret from the eSewa account; required when `ESEWA_ENABLED=true`                                                                                                                             |
| `ESEWA_BASE_URL`                                                         | —                                             | provider base URL from eSewa's docs for the account; required + https when enabled                                                                                                                    |
| `ESEWA_CALLBACK_URL`                                                     | —                                             | callback URL registered with eSewa; required + https when enabled                                                                                                                                     |
| `KHALTI_ENABLED`                                                         | `false`                                       | Khalti adapter is a fail-loud stub until T11.05; enabling requires the full `KHALTI_*` set below                                                                                                      |
| `KHALTI_MERCHANT_ID`                                                     | —                                             | merchant id from the Khalti account; required when `KHALTI_ENABLED=true`, never guessed                                                                                                               |
| `KHALTI_SECRET_KEY`                                                      | —                                             | signing secret from the Khalti account; required when `KHALTI_ENABLED=true`                                                                                                                           |
| `KHALTI_BASE_URL`                                                        | —                                             | provider base URL from Khalti's docs for the account; required + https when enabled                                                                                                                   |
| `KHALTI_CALLBACK_URL`                                                    | —                                             | callback URL registered with Khalti; required + https when enabled                                                                                                                                    |
| `PUSH_PROVIDER`                                                          | `log`                                         | `log` records in memory and never delivers (refused in staging/production). `expo`/`fcm` are stubs that throw `NOT_IMPLEMENTED` until T11.05; queued pushes park `failed` with `push_not_implemented` |
| `RUN_JOBS`                                                               | `true`                                        | `true` on exactly one instance (see Jobs)                                                                                                                                                             |
| `TOTP_ISSUER`                                                            | `E-Tarkari`                                   | label in the authenticator app                                                                                                                                                                        |
| `LOG_LEVEL`                                                              | `info`                                        | pino level: `trace`…`fatal`                                                                                                                                                                           |
| `SENTRY_DSN`                                                             | —                                             | optional; error reporting (T11.07). Unset disables, malformed refuses boot. See `docs/runbooks/observability.md`                                                                                      |
| `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE` / `SENTRY_SAMPLE_RATE`           | NODE_ENV / — / `1`                            | event tags + sampling                                                                                                                                                                                 |
| `ALERT_WEBHOOK_URL` / `ALERT_WEBHOOK_TOKEN`                              | —                                             | operational alert routing; unset = error-log fallback                                                                                                                                                 |
| `ALERT_COOLDOWN_MINUTES` / `ALERT_LOW_STOCK_COUNT` / `ALERT_QUEUE_DEPTH` | `60` / `10` / `50`                            | alert thresholds                                                                                                                                                                                      |
| `SWAGGER_ENABLED`                                                        | `true`                                        | **must be `false` in production**                                                                                                                                                                     |

Cross-field boot refusals, all in the schema: staging/production require
`DATABASE_URL`, both JWT secrets, `ENCRYPTION_KEY` and `HMAC_KEY`, and refuse
`DEV_FIXED_OTP`, `SMS_PROVIDER=log`, `PUSH_PROVIDER=log`,
`STORAGE_PROVIDER=local` and CORS
wildcards; `STORAGE_PROVIDER=s3` requires the full `S3_*` set in every
environment, and `ESEWA_ENABLED`/`KHALTI_ENABLED` each require their full
credential set (with https provider URLs) in every environment; production
additionally requires `REDIS_URL`, `COOKIE_SECURE=true` and
`SWAGGER_ENABLED=false`; `CONSOLE_ORIGINS`/`WEB_ORIGINS` must be subsets of
`CORS_ORIGINS` everywhere; the three long secrets must be pairwise distinct;
`MIGRATION_DATABASE_URL` must differ from `DATABASE_URL`; the encryption
keyring must be internally consistent.

## API surface (Phases 3–7)

Representative families; `openapi.json` is exhaustive and every
operation's `x-roles` names its audience. Ownership is separate from
role and answers 404 by default, so existence is not an oracle.

| Phase                          | Surface                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3 — stores, catalog, inventory | Store lifecycle + staff provisioning, hours/delivery tiers/zones, categories, products/variants, inventory positions/movements/thresholds, stock batches, upload grants, admin store approval |
| 4 — discovery to orders        | Public store discovery + catalog, favorites, cart, checkout quote, offers (store/platform, admin approval), order placement (idempotency-key replay), customer/store order operations         |
| 5 — money                      | Order payments + provider webhooks, wallet balance/ledger/topup, refunds, returns, reviews, admin payments report                                                                             |
| 6 — rider & settlement         | Rider onboarding/KYC/documents, availability + location, dispatch offers + pull claiming, delivery execution with handover code, earnings/payouts/COD remittance, store settlement            |
| 7 — management                 | Admin users/settings/banners/queues/audit, notification inbox (push/SMS dispatched by job), admin + store reports, public support info + order issue reporting                                |

### Pagination

Unbounded lists are keyset-paginated: `?cursor=&limit=` with `limit`
defaulting to 20 and clamped to 1–100, answering `{ items, nextCursor }`
(`nextCursor: null` ends the walk). The cursor is opaque — pass back
exactly what the previous response returned, never construct one. There
is no offset pagination on append-heavy tables.

## Auth flows

Five roles, three surfaces (ADR 0014, ADR 0015). Customers and riders sign
in with a phone OTP on mobile and hold tokens in the JSON body; customers
sign in with the same OTP on the web store and hold httpOnly cookies.
Store owners, store staff and admins sign in with a password on the
console surface and hold httpOnly cookies. Admins must additionally enroll TOTP; store owners/staff
may. Public signup can only ever create `customer`, `rider` (OTP) or
`store_owner` (console register); `admin` exists only via the
[create-admin CLI](#create-an-admin), `store_staff` is created by a store
owner (`POST /stores/{id}/staff`).

Access tokens are HS256 JWTs (`jose`, ADR 0010) with claims
`sub, role, sid, jti, iss, aud, iat, exp`, 15 minutes by default. `sid` is
the refresh-token family id, which is what makes logout and suspension take
effect immediately: ending a session deny-lists its family (or the whole
user, for logout-all) in the cache until the access token would have
expired anyway.

### Mobile OTP (customer / rider)

`POST /auth/otp/request` always answers the same
`{ ok: true, resendAfterSeconds }` whether or not the phone is registered,
suspended, on cooldown, or the send was suppressed — the response is not an
enumeration oracle. Codes are 6 digits, stored only as
`HMAC-SHA256(HMAC_KEY, phone|purpose|code)` (ADR 0006), single-use, with a
per-code attempt budget enforced in the database.

```mermaid
sequenceDiagram
    participant App as Mobile app
    participant API
    participant DB as PostgreSQL
    participant SMS as SMS provider
    App->>API: POST /auth/otp/request {phone, purpose: signup|login}
    API->>API: cooldown + daily caps (phone, IP) + SMS budget
    API->>DB: store HMAC(phone|purpose|code), replacing any active code
    API->>SMS: send code (log provider in dev; DEV_FIXED_OTP pins it)
    API-->>App: 200 {ok: true, resendAfterSeconds} (identical in every branch)
    App->>API: POST /auth/otp/verify {phone, purpose, code, fullName?, role?}
    API->>API: shape first (422 burns nothing), then verify + consume code
    API->>DB: create account (signup: customer|rider only) or load it
    Note over API,DB: suspended is named (403) only after the code is proved;<br/>unknown/console-role/non-active are one 401 OTP_INVALID
    API->>DB: insert refresh-token family (SHA-256 hash only), audit auth.login
    API-->>App: 200 {accessToken, refreshToken, expiresIn, user} (phone masked)
    App->>API: GET /me  Authorization: Bearer <accessToken>
    API-->>App: 200 profile
```

`reset_password` codes are requestable here but verifiable only by the
console password reset; a mobile verify naming that purpose is a 422 before
the code is touched, so a reset credential can never become a login
credential.

### Console password + MFA (admin / store owner / store staff)

Login answers exactly one of three shapes, all `200`: a session
(`{user, expiresIn}` plus cookies), `{mfaRequired: true, mfaToken}` (5-minute
purpose token, no session yet), or
`{mfaEnrollmentRequired: true, enrollToken}` (10-minute purpose token, for
an admin with no confirmed second factor). Purpose tokens carry no role or
session id and are refused as access tokens, and vice versa. Unknown
identifier, wrong password, locked account (5 failures → 15 minutes) and a
missing password hash are indistinguishable in body and timing — every
branch spends an Argon2id verification (ADR 0006). Suspension is named only
after a correct password.

```mermaid
sequenceDiagram
    participant Web as Console (browser)
    participant API
    participant DB as PostgreSQL
    Web->>API: POST /auth/console/login {identifier, password}
    API->>DB: load account, Argon2id verify (dummy verify if unknown/locked)
    alt admin without confirmed TOTP
        API-->>Web: 200 {mfaEnrollmentRequired: true, enrollToken} (no cookies)
        Web->>API: POST /auth/console/totp/enroll/start {enrollToken}
        API->>DB: store pending secret AES-256-GCM-encrypted
        API-->>Web: 200 {otpauthUri, secretBase32} (shown once)
        Web->>API: POST /auth/console/totp/enroll/confirm {enrollToken, code}
        API->>DB: enable MFA, mint 10 recovery codes (HMAC hashes only), audit
        API-->>Web: 200 {user, expiresIn, recoveryCodes} + Set-Cookie et_at/et_rt/et_csrf
    else MFA enabled
        API-->>Web: 200 {mfaRequired: true, mfaToken} (no cookies)
        Web->>API: POST /auth/console/login/totp {mfaToken, code|recoveryCode}
        API->>DB: verify TOTP (replay-guarded) or consume recovery code, audit
        API-->>Web: 200 {user, expiresIn} + Set-Cookie et_at/et_rt/et_csrf
    else no MFA (store owner/staff)
        API-->>Web: 200 {user, expiresIn} + Set-Cookie et_at/et_rt/et_csrf
    end
    Web->>API: PATCH /api/v1/...  Cookie: et_at=...  X-CSRF-Token: <et_csrf value>
    API-->>Web: 200 (403 CSRF_INVALID without the matching header)
```

Cookies: `et_at` (access, httpOnly, path `/`), `et_rt` (refresh, httpOnly,
path `/api/v1/auth/console` so it is sent only to the console auth routes)
and `et_csrf` (readable, path `/`); all `SameSite=Strict`, `Secure` from
`COOKIE_SECURE`. Unsafe cookie-authenticated requests must echo `et_csrf` in
the `X-CSRF-Token` header; bearer-authenticated requests are exempt.
Store-owner registration (`POST /auth/console/register`) proves the phone
with a `signup` OTP first, then sets the password; password reset consumes a
`reset_password` OTP, revokes every session and issues none; password change
keeps the current session and revokes the others.

### Customer web OTP (T8.02)

The web store requests codes from the shared `POST /auth/otp/request`
(one cooldown/cap budget across surfaces) and verifies at
`POST /auth/web/otp/verify` — customer only; a rider or console account
presenting a valid code gets the same `401 OTP_INVALID` as a wrong code.
The session is the console cookie shape with `et_rt` scoped to
`/api/v1/auth/web`; `POST /auth/web/refresh` rotates it and
`POST /auth/web/logout` (CSRF-guarded) ends it. Refresh rotation is bound
to the presenting surface (stored `client` plus role audience), so a
mobile or console refresh token presented here — or a web token presented
there — is `401 REFRESH_INVALID` and its family is left alive. The web
origin must be in `WEB_ORIGINS` to receive credentialled CORS responses.

### Refresh rotation

All surfaces rotate on every use (ADR 0011). The refresh token is 32 random
bytes, base64url; only its SHA-256 hex is stored, in a family row chain.

```mermaid
sequenceDiagram
    participant Client
    participant API
    participant DB as PostgreSQL
    Client->>API: POST /auth/refresh {refreshToken}  (console/web: et_rt cookie)
    API->>DB: lock family row, check hash, expiry, account still active
    alt token already rotated (reuse)
        API->>DB: revoke the whole family, audit auth.refresh_reuse
        API-->>Client: 401 REFRESH_REUSED (every session in the family is dead)
    else valid
        API->>DB: mark presented token used, insert successor in same family
        API-->>Client: 200 new access + refresh pair (console/web: fresh cookies + CSRF)
    end
    Client->>API: POST /auth/logout  (or /auth/console/logout, /auth/web/logout)
    API->>DB: revoke family, deny-list sid until access expiry
    API-->>Client: 204 (console/web also clear all three cookies)
```

`POST /auth/logout-all` ends every family of the caller and deny-lists the
user, so live access tokens die on their next request rather than at expiry.

## Rate limits

Policy lives in `src/cache/rate-limit.rules.ts`; OTP/SMS numbers come from
the environment. Exceeding a limit answers `429 RATE_LIMITED` with
`Retry-After`. The coarse global limit is Express middleware (so unmatched
paths count too); narrower limits are guards or service checks where the key
needs a normalized identifier or a verified identity. /health`and`/ready`are exempt from the global limit — a 429 there would read as "not ready".
Every mutating or enumerable route family has its own named bucket (101
in`rate-limit.rules.ts` — per user where identity is known, per IP
otherwise); the table below lists the auth-critical ones, and the rules
file is the exhaustive policy.

| Route / action                                     | Key                 | Limit (default)                                                                                            |
| -------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Global (every route except health/ready)           | IP                  | 120 / min                                                                                                  |
| `POST /auth/otp/request`                           | phone + purpose     | 1 per `OTP_RESEND_COOLDOWN_SECONDS` (60 s); a resend inside cooldown sends nothing and answers identically |
| `POST /auth/otp/request`                           | phone               | `OTP_DAILY_CAP_PER_PHONE` (10) issued / local day                                                          |
| `POST /auth/otp/request`                           | IP                  | `OTP_DAILY_CAP_PER_IP` (30) issued / local day                                                             |
| SMS sends (all purposes)                           | global              | `SMS_DAILY_BUDGET` (500) / local day; warn 80 %, stop 100 %                                                |
| `POST /auth/otp/verify`                            | phone               | 10 / 15 min, plus `OTP_MAX_VERIFY_ATTEMPTS` (5) per code in the DB                                         |
| `POST /auth/console/login`                         | IP                  | 20 / 15 min                                                                                                |
| `POST /auth/console/login`                         | identifier (hashed) | 10 / 15 min, plus account lockout: 5 failures → 15 min                                                     |
| `POST /auth/console/login/totp`                    | user                | 5 / 5 min                                                                                                  |
| `POST /auth/console/totp/enroll/start`             | user                | 10 / 15 min                                                                                                |
| `POST /auth/console/totp/enroll/confirm`           | user                | 5 / 5 min (shares the MFA bucket)                                                                          |
| `POST /auth/console/password/reset`                | phone               | 5 / hour                                                                                                   |
| `POST /auth/console/password/change`               | user                | 10 / 15 min (failed attempts do not feed the login lockout)                                                |
| `POST /auth/refresh`, `POST /auth/console/refresh` | IP                  | 60 / min                                                                                                   |
| `PUT`/`DELETE /me/devices`                         | user                | 30 / 15 min, one shared bucket for both verbs                                                              |
| `GET /app/config`                                  | IP                  | 60 / min                                                                                                   |

`TRUST_PROXY_HOPS` decides whose IP these keys see: `0` ignores
`X-Forwarded-For` entirely, so set it to the real proxy count in deployment
or per-IP limits key on the proxy (or on a spoofed header).

## Errors

Every error uses one envelope:
`{ statusCode, code, messageKey, params?, requestId }`. `messageKey` is
`errors.<CODE>`; clients render text from their own English/Nepali
dictionary (`packages/shared`), never from the API. The status is derived
from the code via `API_ERROR_STATUS` in `packages/shared` — the single
source of truth — so code and status cannot disagree. Validation failures
are **422** `VALIDATION_ERROR` (with `params.fields: [{field, rule}]` naming
fields and rules, never submitted values); 400 is reserved for syntactically
unparseable bodies.

All 90 codes in `ERROR_CODES`, with the English string clients show
(every code also has a Nepali string; `pnpm shared:check-i18n` enforces
both). The table is generated from the shared codes, statuses and
English dictionary — regenerate with `pnpm docs:error-codes` after
adding a code (`pnpm docs:error-codes:check` fails when it is stale).

<!-- error-codes:start -->

| Code                                 | HTTP | messageKey                                  | English string                                                                                                          |
| ------------------------------------ | ---- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `INTERNAL_ERROR`                     | 500  | `errors.INTERNAL_ERROR`                     | Something went wrong. Please try again.                                                                                 |
| `VALIDATION_ERROR`                   | 422  | `errors.VALIDATION_ERROR`                   | Please check the details you entered.                                                                                   |
| `UNAUTHORIZED`                       | 401  | `errors.UNAUTHORIZED`                       | Please log in to continue.                                                                                              |
| `FORBIDDEN`                          | 403  | `errors.FORBIDDEN`                          | You do not have permission to do that.                                                                                  |
| `NOT_FOUND`                          | 404  | `errors.NOT_FOUND`                          | We could not find that.                                                                                                 |
| `RATE_LIMITED`                       | 429  | `errors.RATE_LIMITED`                       | Too many attempts. Please wait and try again.                                                                           |
| `OUT_OF_STOCK`                       | 409  | `errors.OUT_OF_STOCK`                       | Not enough stock for this item.                                                                                         |
| `STORE_CLOSED`                       | 409  | `errors.STORE_CLOSED`                       | This store is closed right now.                                                                                         |
| `STORE_NOT_APPROVED`                 | 409  | `errors.STORE_NOT_APPROVED`                 | This store is not accepting orders yet.                                                                                 |
| `OUT_OF_RANGE`                       | 422  | `errors.OUT_OF_RANGE`                       | This address is outside the delivery area.                                                                              |
| `MIN_ORDER_NOT_MET`                  | 422  | `errors.MIN_ORDER_NOT_MET`                  | Your order is below the store minimum.                                                                                  |
| `QTY_STEP_INVALID`                   | 422  | `errors.QTY_STEP_INVALID`                   | Choose a valid quantity for this item.                                                                                  |
| `QTY_MIN_INVALID`                    | 422  | `errors.QTY_MIN_INVALID`                    | Quantity is below the minimum.                                                                                          |
| `QTY_MAX_INVALID`                    | 422  | `errors.QTY_MAX_INVALID`                    | Quantity is above the maximum.                                                                                          |
| `PRICE_CHANGED`                      | 409  | `errors.PRICE_CHANGED`                      | A price changed. Please review your cart.                                                                               |
| `COUPON_INVALID`                     | 422  | `errors.COUPON_INVALID`                     | This coupon cannot be used.                                                                                             |
| `COUPON_EXPIRED`                     | 422  | `errors.COUPON_EXPIRED`                     | This coupon has expired.                                                                                                |
| `COUPON_LIMIT_REACHED`               | 409  | `errors.COUPON_LIMIT_REACHED`               | This coupon has reached its limit.                                                                                      |
| `PAYMENT_FAILED`                     | 402  | `errors.PAYMENT_FAILED`                     | Payment failed. Please try again.                                                                                       |
| `PAYMENT_AMOUNT_MISMATCH`            | 409  | `errors.PAYMENT_AMOUNT_MISMATCH`            | Payment amount did not match the order.                                                                                 |
| `ORDER_NOT_PAYABLE`                  | 409  | `errors.ORDER_NOT_PAYABLE`                  | This order cannot be paid now.                                                                                          |
| `INVALID_ORDER_STATE`                | 409  | `errors.INVALID_ORDER_STATE`                | This order cannot change to that state.                                                                                 |
| `WEIGHT_TOLERANCE_EXCEEDED`          | 422  | `errors.WEIGHT_TOLERANCE_EXCEEDED`          | The entered weight is outside the allowed range.                                                                        |
| `DELIVERY_CODE_INVALID`              | 422  | `errors.DELIVERY_CODE_INVALID`              | The delivery code is not correct.                                                                                       |
| `ACCOUNT_SUSPENDED`                  | 403  | `errors.ACCOUNT_SUSPENDED`                  | Your account is suspended. Contact support.                                                                             |
| `OTP_LOCKED`                         | 429  | `errors.OTP_LOCKED`                         | Too many wrong codes. Request a new one shortly.                                                                        |
| `KYC_REQUIRED`                       | 403  | `errors.KYC_REQUIRED`                       | Your rider account is not approved yet.                                                                                 |
| `EMAIL_TAKEN`                        | 409  | `errors.EMAIL_TAKEN`                        | That email is already in use.                                                                                           |
| `PHONE_TAKEN`                        | 409  | `errors.PHONE_TAKEN`                        | That phone number is already in use.                                                                                    |
| `INVALID_CREDENTIALS`                | 401  | `errors.INVALID_CREDENTIALS`                | The phone/email or password is not correct.                                                                             |
| `OTP_INVALID`                        | 401  | `errors.OTP_INVALID`                        | That code is not correct or has expired.                                                                                |
| `REFRESH_INVALID`                    | 401  | `errors.REFRESH_INVALID`                    | Your session has ended. Please log in again.                                                                            |
| `REFRESH_REUSED`                     | 401  | `errors.REFRESH_REUSED`                     | Your session was ended for security. Please log in again.                                                               |
| `ACCOUNT_UNAVAILABLE`                | 401  | `errors.ACCOUNT_UNAVAILABLE`                | This account is no longer available.                                                                                    |
| `MFA_REQUIRED`                       | 401  | `errors.MFA_REQUIRED`                       | Enter your authenticator code to continue.                                                                              |
| `MFA_INVALID`                        | 401  | `errors.MFA_INVALID`                        | That authenticator or recovery code is not correct.                                                                     |
| `CSRF_INVALID`                       | 403  | `errors.CSRF_INVALID`                       | Your session could not be verified. Please reload and try again.                                                        |
| `ACCOUNT_HAS_ACTIVE_ORDERS`          | 409  | `errors.ACCOUNT_HAS_ACTIVE_ORDERS`          | You still have orders in progress. Please wait until they finish.                                                       |
| `ACCOUNT_STATUS_CONFLICT`            | 409  | `errors.ACCOUNT_STATUS_CONFLICT`            | This account cannot change to that status.                                                                              |
| `ADDRESS_LIMIT_REACHED`              | 409  | `errors.ADDRESS_LIMIT_REACHED`              | You have reached the maximum number of saved addresses.                                                                 |
| `ADDRESS_DEFAULT_CONFLICT`           | 409  | `errors.ADDRESS_DEFAULT_CONFLICT`           | Another address was set as default at the same time. Please retry.                                                      |
| `ROLE_IMMUTABLE`                     | 409  | `errors.ROLE_IMMUTABLE`                     | An account role cannot be changed.                                                                                      |
| `ROLE_MISMATCH`                      | 409  | `errors.ROLE_MISMATCH`                      | This account type cannot be used here.                                                                                  |
| `RELATED_RECORD_NOT_FOUND`           | 409  | `errors.RELATED_RECORD_NOT_FOUND`           | Something this refers to no longer exists.                                                                              |
| `DB_TIMEOUT`                         | 503  | `errors.DB_TIMEOUT`                         | The server is busy. Please try again.                                                                                   |
| `SERVICE_UNAVAILABLE`                | 503  | `errors.SERVICE_UNAVAILABLE`                | The service is temporarily unavailable. Please try again in a moment.                                                   |
| `NOT_IMPLEMENTED`                    | 501  | `errors.NOT_IMPLEMENTED`                    | This feature is not available yet.                                                                                      |
| `SLUG_TAKEN`                         | 409  | `errors.SLUG_TAKEN`                         | That slug is already in use.                                                                                            |
| `STORE_HAS_OPEN_ORDERS`              | 409  | `errors.STORE_HAS_OPEN_ORDERS`              | This store still has orders in progress and cannot be deleted yet.                                                      |
| `STORE_STAFF_EXISTS`                 | 409  | `errors.STORE_STAFF_EXISTS`                 | This person is already staff of this store.                                                                             |
| `PRODUCT_NAME_TAKEN`                 | 409  | `errors.PRODUCT_NAME_TAKEN`                 | This store already has a product with that name.                                                                        |
| `VARIANT_NAME_TAKEN`                 | 409  | `errors.VARIANT_NAME_TAKEN`                 | This product already has an option with that name.                                                                      |
| `VARIANT_SKU_TAKEN`                  | 409  | `errors.VARIANT_SKU_TAKEN`                  | This product already has an option with that SKU.                                                                       |
| `STORE_STATUS_CONFLICT`              | 409  | `errors.STORE_STATUS_CONFLICT`              | This store's current status does not allow that change.                                                                 |
| `FAVORITE_LIMIT_REACHED`             | 409  | `errors.FAVORITE_LIMIT_REACHED`             | You have reached the maximum number of saved favorites. Remove one to save another.                                     |
| `CART_LIMIT_REACHED`                 | 409  | `errors.CART_LIMIT_REACHED`                 | Your cart is full. Remove an item to add another.                                                                       |
| `COUPON_NOT_APPLICABLE`              | 422  | `errors.COUPON_NOT_APPLICABLE`              | This coupon does not apply to the items in your cart.                                                                   |
| `COUPON_FIRST_ORDER_ONLY`            | 422  | `errors.COUPON_FIRST_ORDER_ONLY`            | This coupon is for your first order only.                                                                               |
| `COUPON_MIN_ORDER_NOT_MET`           | 422  | `errors.COUPON_MIN_ORDER_NOT_MET`           | Your order is below this coupon's minimum.                                                                              |
| `ITEM_UNAVAILABLE`                   | 409  | `errors.ITEM_UNAVAILABLE`                   | An item in your cart is no longer available.                                                                            |
| `DELIVERY_UNAVAILABLE`               | 422  | `errors.DELIVERY_UNAVAILABLE`               | Delivery is not available to this address right now.                                                                    |
| `INSUFFICIENT_WALLET_BALANCE`        | 402  | `errors.INSUFFICIENT_WALLET_BALANCE`        | Your wallet balance is not enough for this payment.                                                                     |
| `COUPON_CODE_TAKEN`                  | 409  | `errors.COUPON_CODE_TAKEN`                  | That coupon code is already in use.                                                                                     |
| `OFFER_STATUS_CONFLICT`              | 409  | `errors.OFFER_STATUS_CONFLICT`              | This offer's current status does not allow that change.                                                                 |
| `PAYMENT_METHOD_UNAVAILABLE`         | 422  | `errors.PAYMENT_METHOD_UNAVAILABLE`         | This payment method is not available right now. Please choose another.                                                  |
| `IDEMPOTENCY_CONFLICT`               | 409  | `errors.IDEMPOTENCY_CONFLICT`               | This order request was already used for a different order. Please try placing the order again.                          |
| `ORDER_ITEMS_UNWEIGHED`              | 409  | `errors.ORDER_ITEMS_UNWEIGHED`              | Weigh or confirm every item before marking this order ready.                                                            |
| `PAYMENT_STATUS_CONFLICT`            | 409  | `errors.PAYMENT_STATUS_CONFLICT`            | This payment's current status does not allow that change.                                                               |
| `REFUND_STATUS_CONFLICT`             | 409  | `errors.REFUND_STATUS_CONFLICT`             | This refund's current status does not allow that change.                                                                |
| `PAYMENT_PROVIDER_UNAVAILABLE`       | 502  | `errors.PAYMENT_PROVIDER_UNAVAILABLE`       | The payment provider could not be reached. Please try again in a moment.                                                |
| `RETURN_NOT_ELIGIBLE`                | 422  | `errors.RETURN_NOT_ELIGIBLE`                | This item cannot be returned or refunded. The claim window may have closed, or the quantity may exceed what you bought. |
| `RETURN_STATUS_CONFLICT`             | 409  | `errors.RETURN_STATUS_CONFLICT`             | This return's current status does not allow that change.                                                                |
| `REVIEW_ALREADY_EXISTS`              | 409  | `errors.REVIEW_ALREADY_EXISTS`              | You have already reviewed this order.                                                                                   |
| `CITIZENSHIP_TAKEN`                  | 409  | `errors.CITIZENSHIP_TAKEN`                  | That citizenship number is already registered. Check the number and try again.                                          |
| `DRIVING_LICENSE_TAKEN`              | 409  | `errors.DRIVING_LICENSE_TAKEN`              | That driving license number is already registered. Check the number and try again.                                      |
| `VEHICLE_NUMBER_TAKEN`               | 409  | `errors.VEHICLE_NUMBER_TAKEN`               | That vehicle number is already registered. Check the number and try again.                                              |
| `RIDER_ALREADY_ONBOARDED`            | 409  | `errors.RIDER_ALREADY_ONBOARDED`            | You already have a rider profile. You can update it instead.                                                            |
| `KYC_STATUS_CONFLICT`                | 409  | `errors.KYC_STATUS_CONFLICT`                | This rider's current KYC status does not allow that change.                                                             |
| `KYC_DOCUMENTS_INCOMPLETE`           | 422  | `errors.KYC_DOCUMENTS_INCOMPLETE`           | The required KYC documents are not all present and accepted yet.                                                        |
| `RIDER_BUSY`                         | 409  | `errors.RIDER_BUSY`                         | You cannot change availability while a delivery is in progress. Finish or drop the delivery first.                      |
| `LOCATION_REQUIRED`                  | 422  | `errors.LOCATION_REQUIRED`                  | A current location is required to go online. Turn on location and try again.                                            |
| `ASSIGNMENT_NOT_AVAILABLE`           | 409  | `errors.ASSIGNMENT_NOT_AVAILABLE`           | This delivery offer is no longer available. It may have expired or another rider took it.                               |
| `RIDER_OFFLINE`                      | 409  | `errors.RIDER_OFFLINE`                      | That rider is offline and cannot be assigned. Ask them to go online first.                                              |
| `DELIVERY_CODE_NOT_VERIFIED`         | 409  | `errors.DELIVERY_CODE_NOT_VERIFIED`         | Ask the customer for the delivery code and verify it before completing this delivery.                                   |
| `DELIVERY_CODE_LOCKED`               | 429  | `errors.DELIVERY_CODE_LOCKED`               | Too many incorrect delivery codes for this order. Verification is locked; contact the store for help.                   |
| `PAYOUT_EXCEEDS_BALANCE`             | 422  | `errors.PAYOUT_EXCEEDS_BALANCE`             | This payout is more than your available balance. Hand in any cash you collected, then try again.                        |
| `PAYOUT_STATUS_CONFLICT`             | 409  | `errors.PAYOUT_STATUS_CONFLICT`             | This payout cannot be changed in its current state.                                                                     |
| `COD_REMITTANCE_EXCEEDS_OUTSTANDING` | 422  | `errors.COD_REMITTANCE_EXCEEDS_OUTSTANDING` | This amount is more than the cash this rider still has to hand in.                                                      |
| `SETTLEMENT_CONFLICT`                | 409  | `errors.SETTLEMENT_CONFLICT`                | Some of these orders are already settled and cannot be settled again.                                                   |
| `SETTLEMENT_STATUS_CONFLICT`         | 409  | `errors.SETTLEMENT_STATUS_CONFLICT`         | This settlement cannot be changed in its current state.                                                                 |
| `ACCOUNT_ANONYMISATION_BLOCKED`      | 409  | `errors.ACCOUNT_ANONYMISATION_BLOCKED`      | This account still has open orders or unsettled money and cannot be anonymised yet.                                     |
| `MAINTENANCE_MODE`                   | 503  | `errors.MAINTENANCE_MODE`                   | We are doing maintenance right now and cannot take new orders. Please try again shortly.                                |
| `REGISTRATION_INCOMPLETE`            | 422  | `errors.REGISTRATION_INCOMPLETE`            | Your rider registration is not complete yet. Finish the missing steps and documents, then submit again.                 |
| `REGISTRATION_STATUS_CONFLICT`       | 409  | `errors.REGISTRATION_STATUS_CONFLICT`       | Your registration cannot be changed in its current state.                                                               |
| `PACKAGE_RESERVATION_EXPIRED`        | 409  | `errors.PACKAGE_RESERVATION_EXPIRED`        | Your hold on this package has expired. It is back in the available list.                                                |
| `PACKAGE_LIMIT_REACHED`              | 409  | `errors.PACKAGE_LIMIT_REACHED`              | You already hold the maximum number of packages. Finish or release one first.                                           |
| `COD_OVERDUE`                        | 403  | `errors.COD_OVERDUE`                        | Cash you collected is overdue for deposit. Deposit it before going online or taking new packages.                       |
| `COD_DEPOSIT_STATUS_CONFLICT`        | 409  | `errors.COD_DEPOSIT_STATUS_CONFLICT`        | This COD deposit has already been decided.                                                                              |

<!-- error-codes:end -->

## Create an admin

Admins are created only by CLI — there is no signup path (ADR 0015):

```bash
pnpm --filter @etarkari/api create-admin -- \
  --phone +97798XXXXXXXX --email admin@example.com --name "Full Name"
```

It prompts for the password with echo disabled (plus confirmation), or reads
the first stdin line when piped, for provisioning automation. It refuses
`--password` outright (argv is visible in process listings and shell
history — treat a typed one as exposed), never reads the password from the
environment, enforces the password policy with the phone in context,
connects only via `MIGRATION_DATABASE_URL` (never falling back to
`DATABASE_URL`), refuses `NODE_ENV=production` without
`--confirm-production` before reading any password, and inserts an active,
phone-verified admin with an `auth.admin_created` audit row. It prints the
new id with the phone masked, never the password. The admin's first console
login then requires TOTP enrollment before any session is issued (see the
console flow above) — hand the authenticator enrollment over in person.

## Tests

Vitest + Supertest against real PostgreSQL; no database mocks for
integration tests (ADR 0016).

```bash
pnpm --filter @etarkari/api test        # unit + integration + e2e files (vitest.config.ts)
pnpm --filter @etarkari/api test:unit   # src/ only, no database needed
pnpm --filter @etarkari/api test:e2e    # test/*.e2e.test.ts, sequential, 30 s timeouts
pnpm --filter @etarkari/api test:db     # db:test-create, then the whole test/ tree
```

Database suites run against `etarkari_test`, never the dev database:

```bash
pnpm db:test-create                     # fresh schema-only etarkari_test (no seed)
pnpm --filter @etarkari/api test:e2e
pnpm db:test-drop
```

The helper (`test/db-test-helper.ts`) reads `TEST_DATABASE_URL`
(`app_backend` role) and `TEST_MIGRATION_DATABASE_URL` (owner, for fixtures
the app role must not create), falling back to URLs built from the root
`.env` (`PGHOST`/`PGPORT`, role names/passwords, `TEST_DATABASE` defaulting
to `etarkari_test`). Suites arrange their own fixtures; nothing assumes seed
data.

Skip behaviour is deliberate and visible in the counts:

- **No test database reachable:** DB suites skip (`describe.skip`) instead of
  failing, so `pnpm test` works on a machine that has only built the
  TypeScript. A green run with skips is not proof the DB behaviour holds —
  check the skipped count.
- **No Redis reachable:** the Redis cache adapter's contract suite skips
  (19 tests); the memory adapter runs the same contract. Set `REDIS_URL` to
  a reachable Redis to run both halves.
- The role-matrix suite's deny side runs even without a database (guards
  never read the user row); its allowed-role and audit sides need one.

Counts move every task; the phase notes record them exactly. At T7.09
(the last task before this README refresh), with PostgreSQL reachable
and Redis absent: the serial e2e gate was 63 files, **1564 passed**,
and the best parallel full run 235 files, **3453 passed, 19 skipped**
(the Redis contract). Parallel runs share one database, so suites that
flip global state (settings, maintenance) can interfere; the serial
e2e run is the exact-count authority. See `docs/phase7-notes.md`.

## Jobs

Maintenance jobs run inside the API process when `RUN_JOBS=true` — on
**exactly one** instance. With `REDIS_URL` they are BullMQ repeatable
schedulers on the `maintenance` queue; without it, in-process timers calling
the same definitions (ADR 0019). Production cannot be in timer mode: the env
schema refuses production without `REDIS_URL`.

| Job                        | Cadence      | Work                                                              |
| -------------------------- | ------------ | ----------------------------------------------------------------- |
| `otp-cleanup`              | daily        | delete `otp_codes` older than 1 day                               |
| `refresh-cleanup`          | daily        | delete `refresh_tokens` expired over 7 days ago                   |
| `drift-check`              | every 15 min | count `v_inventory_drift`; non-zero logs at `error` (the alert)   |
| `upload-cleanup`           | hourly       | delete unconfirmed upload grants past their 1-hour window + bytes |
| `batch-expiry`             | daily        | flip stock batches past their expiry date                         |
| `cart-cleanup`             | daily        | abandon active carts untouched for seven days                     |
| `order-expiry`             | every minute | auto-cancel pending orders past the accept timeout                |
| `assignment-expiry`        | every 15 s   | expire stale dispatch offers and re-offer                         |
| `rider-location-staleness` | every minute | force online riders silent over 10 minutes offline                |
| `stale-ready-order-alert`  | every 5 min  | alert + re-dispatch ready orders waiting past the threshold       |
| `rider-licence-expiry`     | daily        | approved riders past licence expiry go offline + `expired`        |
| `money-reconciliation`     | daily        | payments/refunds/wallet reconciliation; mismatch logs at `error`  |
| `notification-dispatch`    | every 15 s   | claim queued push/SMS notifications and send via the adapters     |

There is no HTTP endpoint to trigger a job. Partition maintenance for
`rider_location_history` is deliberately **not** an API job — it needs DDL
the runtime role does not have, and runs monthly as the owner role from ops
cron. Full details: [`docs/ops-jobs.md`](../../docs/ops-jobs.md).

## OpenAPI and the typed client

```bash
pnpm --filter @etarkari/api openapi:export   # regenerate apps/api/openapi.json (no listener, no DB)
pnpm --filter @etarkari/api openapi:check    # fail if the committed document is stale
pnpm --filter @etarkari/shared generate:api-types  # regenerate the typed client from openapi.json
pnpm --filter @etarkari/shared check:api-types     # fail if generated.ts is stale
pnpm shared:check-i18n                       # every error code has en + ne strings
pnpm docs:error-codes                        # regenerate the error table above
pnpm docs:error-codes:check                  # fail if that table is stale
pnpm smoke:api                               # HTTP smoke against a running API
```

After changing a route or schema, run `openapi:export` then
`generate:api-types` and commit both generated files with the change; CI
regenerates both and fails on a dirty diff. Descriptions and examples
are layered over the generated document in `src/openapi/examples.ts`
(request examples show required fields only, response examples the full
shape, error examples the real envelope with a status-matching code);
`src/openapi/examples.test.ts` asserts every operation keeps a summary,
a description, described parameters and a schema-shaped example, so
coverage cannot silently rot. `pnpm smoke:api`
(`scripts/smoke-api.mjs`, plain Node, no Postman) checks health,
readiness, config, categories, banners and support against
`SMOKE_API_BASE_URL` (default `http://localhost:4000`), plus an optional
store/catalog leg (`SMOKE_STORE_SLUG`) and an optional OTP-authenticated
leg (`SMOKE_PHONE` + `SMOKE_OTP`, development/staging only). The client
(`@etarkari/shared/api-types`, `createApiClient`) is generated by a vendored
generator, not `openapi-typescript` (ADR 0018). Adding an endpoint means
declaring its audience (`@Public()` / `@Roles(...)` / `@AnyRole()`), its Zod
schemas and its OpenAPI path registration together — the drift test and the
boot-time verification fail if any one of the three is missing or disagrees.

## Layout

```
src/
  config/     env schema + AppConfig (fail-fast boot)
  db/         pg pool, withTx (actor + audit), DB error mapping (ADR 0007)
  cache/      CacheStore port, memory/Redis adapters, rate-limit policy
  crypto/     Argon2id, AES-256-GCM keyring, HMAC, password policy (ADR 0006)
  auth/       OTP, tokens/sessions, mobile + console auth, TOTP
  common/     guards, decorators, error envelope, pino logging, validation pipe
  modules/    users, addresses, devices, admin, ownership, health, app-config,
              stores, categories, products, inventory, batches, favorites, cart,
              checkout, offers, orders, payments, returns, reviews, riders,
              settlements, banners, audit, notifications, reports, support,
              uploads, jobs
  storage/    object-storage port, local-disk adapter, S3 stub, upload policy
  openapi/    Zod registry, path registrations, document build, examples, verification
  sms/        provider port, log provider, budget guard, bilingual templates
  push/       push provider port, log provider, fail-loud stubs
scripts/      create-admin CLI, openapi-export
test/         e2e + integration suites and the test-database helper
```
