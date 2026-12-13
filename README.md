# E-Tarkari

Hyperlocal vegetable delivery for Nepal. One platform, four surfaces:
customer web store, admin console, customer mobile app, rider app.

Everything is bilingual (English + Nepali) by rule, not by feature flag:
no user-visible string may be hardcoded in a component.

## What exists today: Phase 0

Phase 0 is the foundation only. There is no business logic yet; there is a
monorepo that builds, lints, type-checks and tests, connects to a PostGIS
database, and ships a health-checked API.

| Package           | What it is                                                            | Status                     |
| ----------------- | --------------------------------------------------------------------- | -------------------------- |
| `apps/api`        | NestJS REST API, ESM, Zod env validation, pino logs, health + Swagger | boots, 12 tests            |
| `apps/admin`      | Next.js admin console                                                 | builds                     |
| `apps/web`        | Next.js customer store                                                | builds                     |
| `apps/mobile`     | Expo (React Native) customer + rider app                              | bundles for web and native |
| `packages/shared` | enums, i18n, money, quantities, error codes, phone/geo                | 40 tests                   |
| `db/`             | PostGIS schema baseline, seeds, SQL test suite                        | 139 assertions             |

## Requirements

- **Node 26** (see `.nvmrc`) and **pnpm 9**
- **PostgreSQL 18 with PostGIS 3.6**, or Docker Desktop if you prefer Compose
- No Git Bash required: the concurrency suite runs on Node and drives `psql` directly

## Install

```powershell
pnpm install
```

`pnpm install` also installs the git hooks (husky). No separate step.

## Environment

Each surface has its own example file. Copy the ones you need and fill them in.

```powershell
Copy-Item .env.example .env                     # database tooling only
Copy-Item apps/api/.env.example apps/api/.env
```

Real `.env` files are gitignored. Only `*.example` files belong in the repo, and
they must never hold a working credential.

### Root `.env` (database tooling)

| Variable                              | Purpose                                                     |
| ------------------------------------- | ----------------------------------------------------------- |
| `PGHOST` / `PGPORT` / `PGDATABASE`    | target database                                             |
| `PGSUPERUSER` / `PGSUPERPASSWORD`     | creates the DB, roles and extensions. Never used by the API |
| `DB_OWNER_USER` / `DB_OWNER_PASSWORD` | runs migrations, owns the schema                            |
| `DB_APP_USER` / `DB_APP_PASSWORD`     | the API's least-privilege runtime role                      |

### `apps/api/.env`

The API validates every variable below at boot (`src/config/env.schema.ts`) and
refuses to start if any is missing or malformed. It prints the **names** of the
bad variables, never their values.

| Variable                        | Default                             | Notes                                                                                 |
| ------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------- |
| `NODE_ENV`                      | `development`                       | `development` / `test` / `staging` / `production`                                     |
| `PORT`                          | `4000`                              |                                                                                       |
| `APP_URL`                       | `http://localhost:4000`             | public base URL                                                                       |
| `DATABASE_URL`                  | —                                   | must connect as `app_backend`                                                         |
| `MIGRATION_DATABASE_URL`        | —                                   | owner role. Must differ from `DATABASE_URL`                                           |
| `DB_POOL_MAX`                   | `10`                                |                                                                                       |
| `DB_SSL`                        | `false`                             |                                                                                       |
| `DB_STATEMENT_TIMEOUT_MS`       | `10000`                             | `0` disables                                                                          |
| `DB_IDLE_TX_TIMEOUT_MS`         | `15000`                             | kills a transaction left open by a bug                                                |
| `REDIS_URL`                     | —                                   | **required in production**; without it the cache is per-process                       |
| `JWT_ACCESS_SECRET`             | —                                   | ≥32 chars, distinct from every other secret                                           |
| `JWT_REFRESH_SECRET`            | —                                   | ≥32 chars                                                                             |
| `JWT_ACCESS_TTL_SECONDS`        | `900`                               |                                                                                       |
| `JWT_REFRESH_TTL_DAYS`          | `30`                                |                                                                                       |
| `JWT_ISSUER` / `JWT_AUDIENCE`   | `etarkari-api` / `etarkari-clients` | checked on every token                                                                |
| `ENCRYPTION_KEY`                | —                                   | exactly 32 bytes, base64. AES-256-GCM for TOTP secrets and KYC                        |
| `ENCRYPTION_KEY_VERSION`        | `1`                                 | bump on rotation                                                                      |
| `HMAC_KEY`                      | —                                   | ≥32 chars. OTP and recovery-code hashing                                              |
| `CORS_ORIGINS`                  | `http://localhost:3000,3001`        | no wildcard in production or staging                                                  |
| `SMS_PROVIDER`                  | `log`                               | `log` only; `sparrow`/`aakash` are not implemented yet. Refused in production/staging |
| `SMS_API_KEY` / `SMS_SENDER_ID` | —                                   | provider credentials                                                                  |
| `SMS_DAILY_BUDGET`              | `500`                               | global daily send cap                                                                 |
| `DEV_FIXED_OTP`                 | —                                   | 6 digits. Refused outside development and test                                        |
| `OTP_TTL_SECONDS`               | `300`                               |                                                                                       |
| `OTP_RESEND_COOLDOWN_SECONDS`   | `60`                                |                                                                                       |
| `OTP_MAX_VERIFY_ATTEMPTS`       | `5`                                 | must stay ≤10: the database has `CHECK (attempts <= 10)`                              |
| `OTP_DAILY_CAP_PER_PHONE`       | `10`                                |                                                                                       |
| `OTP_DAILY_CAP_PER_IP`          | `30`                                |                                                                                       |
| `COOKIE_DOMAIN`                 | —                                   | console cookies                                                                       |
| `COOKIE_SECURE`                 | `false`                             | **required `true` in production**                                                     |
| `TRUST_PROXY_HOPS`              | `0`                                 | `0` means do not trust `X-Forwarded-*`                                                |
| `PHONE_ALLOWED_REGEX`           | `^\+9779[6-8][0-9]{8}$`             | app-side phone gate; must stay a subset of the DB `CHECK`                             |
| `RUN_JOBS`                      | `true`                              | `true` on exactly one instance                                                        |
| `TOTP_ISSUER`                   | `E-Tarkari`                         | label in the authenticator app                                                        |
| `LOG_LEVEL`                     | `info`                              |                                                                                       |
| `SENTRY_DSN`                    | —                                   | optional                                                                              |
| `SWAGGER_ENABLED`               | `true`                              | **must be `false` in production**                                                     |

Production boot additionally refuses: a `DEV_FIXED_OTP`, `SMS_PROVIDER=log`, a
CORS wildcard, `COOKIE_SECURE` false, no `REDIS_URL`, Swagger enabled, and any
two secrets sharing a value.

Details and the two-role model: `docs/runbooks/local-database.md`.

## Database

The tooling supports a local PostgreSQL server **and** Docker Compose. It
detects which is available; you use the same commands either way.

```powershell
pnpm db:up         # roles + database + extensions
pnpm db:status     # proves the app role can connect
pnpm db:migrate    # applies db/migrations in order
pnpm db:seed       # demo data; refuses when NODE_ENV=production
pnpm db:test       # SQL assertions; must report "0 failed"
pnpm db:verify     # rebuild from scratch, then all checks (dev only)
```

With Docker installed, `pnpm db:up` prefers Compose and runs
`db/init/01-extensions.sql` on first boot. Without Docker it provisions the
local server. See `docs/runbooks/local-database.md` if the `postgres`
superuser password is lost.

`pnpm db:verify` is the whole exit check in one command. It **rebuilds the
database** (drop schema, migrate, seed), so it is destructive by design and
refuses to run when `NODE_ENV=production`:

```
reset -> 2 migrations -> seed -> 135 SQL assertions
      -> 11 least-privilege checks -> 9 concurrency races
```

## Run

```powershell
pnpm dev           # API + admin, in parallel
pnpm dev:api       # API only, http://localhost:4000
pnpm dev:admin     # admin only, http://localhost:3000
pnpm dev:web       # customer store
pnpm dev:mobile    # Expo
```

API developer surfaces: `http://localhost:4000/health`, `/ready`, `/docs`.

## Quality gates

```powershell
pnpm check         # lint + typecheck + test
pnpm format        # Prettier write
pnpm secrets:scan  # gitleaks (falls back to a built-in pattern scan)
```

The same gates run in CI (`.github/workflows/ci.yml`): a quality job plus a
database job against PostGIS 15 and 16.

Commits are checked by commitlint (Conventional Commits) and staged files by
lint-staged. Both run from husky hooks.

## Layout

```
apps/
  api/       NestJS: config, health, error envelope, request ids, logging
  admin/     Next.js admin console
  web/       Next.js customer store
  mobile/    Expo: customer + rider
packages/
  shared/    the only place strings, money and enums may be defined
db/
  migrations/  numbering: 0001 baseline, then 0002+
  seeds/       demo data
  tests/       SQL assertions + hardening + concurrency races
scripts/     db tooling and secret scanning
docs/        roadmap, playbook, runbooks, decisions
```

## Ground rules

- **Bilingual always.** A new screen, notification or error adds both an `en`
  and a `ne` entry in `packages/shared/src/i18n/locales/`. `i18n.test.ts`
  fails if the key sets diverge.
- **Money is `NUMERIC(12,2)` NPR.** Format through `packages/shared/money`.
  Never do arithmetic on a formatted string.
- **The database owns the rules.** Stock, money and order state are enforced by
  SQL (triggers, constraints, functions). The API must not recompute them.
- **Done means** code + tests + migration + acceptance criteria. A green build
  is not done on its own.
