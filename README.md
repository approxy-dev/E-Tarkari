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

| Variable                              | Where                         | Purpose                                                     |
| ------------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| `PGHOST` / `PGPORT` / `PGDATABASE`    | root `.env`                   | target database                                             |
| `PGSUPERUSER` / `PGSUPERPASSWORD`     | root `.env`                   | creates the DB, roles and extensions. Never used by the API |
| `DB_OWNER_USER` / `DB_OWNER_PASSWORD` | root `.env`                   | runs migrations, owns the schema                            |
| `DB_APP_USER` / `DB_APP_PASSWORD`     | root `.env` + `apps/api/.env` | the API's least-privilege runtime role                      |
| `ENCRYPTION_KEY` / `HMAC_KEY`         | `apps/api/.env`               | 32-byte base64 keys for KYC encryption and OTP hashing      |
| `CORS_ORIGINS`                        | `apps/api/.env`               | comma-separated allowed origins                             |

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
