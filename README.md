# E-Tarkari

Hyperlocal vegetable delivery for Nepal. One platform, four surfaces:
customer web store, admin console, customer mobile app, rider app.

Everything is bilingual (English + Nepali) by rule, not by feature flag:
no user-visible string may be hardcoded in a component.

## What exists today: Phases 2–10 (backend, web store, admin console, mobile app)

Phases 2–10 are complete: the API covers identity, catalog, cart,
orders, payments, offers, delivery, rider operations, settlements,
refunds, notifications, audit and reports (176 paths / 227 operations
in `apps/api/openapi.json`); the customer web store (Phase 8), the
admin + store console (Phase 9, owner/staff/admin by role, console
cookie + MFA auth), and the customer + rider mobile app (Phase 10,
OTP auth, offline queue-and-confirm checkout, EAS profiles) are built
on it. Phase 10's exit is verified by proxy — scripted exact app
calls in Nepali plus the Android bundle export — because no real
device or EAS credentials exist in the build environment; the
real-device checklist and owner actions are phase10-notes §10.5–§10.6
and §11. Phase 11 (hardening/deployment/launch) is next.
Verification records: `docs/phase8-notes.md` §9 (web exit),
`docs/phase9-notes.md` §10 (console exit),
`docs/phase10-notes.md` §11 (mobile exit).

| Package           | What it is                                                                                        | Status                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`        | NestJS REST API, ESM: OTP + console/MFA auth, commerce, rider ops, money, audit, jobs, OpenAPI    | complete through Phase 10; 160 unit files, 1794 passed, 19 skipped (Redis contract, no Redis here); e2e 1588 passed                                                     |
| `apps/admin`      | Next.js admin + store console (bilingual, role-based)                                             | complete (T9.01–T9.09); 225 tests passed; notifications/profile still placeholder sections                                                                              |
| `apps/web`        | Next.js customer store (bilingual, `/en` + `/ne`)                                                 | complete (Phase 8); 247 tests passed                                                                                                                                    |
| `apps/mobile`     | Expo (React Native) customer + rider app                                                          | complete (T10.01–T10.10: customer + rider flows, offline, EAS profiles, store-listing draft); 283 tests; native deps + real-device sign-off pending (phase10-notes §11) |
| `packages/shared` | enums, i18n, money, quantities, error codes, phone/geo, generated API client + error dictionaries | 87 tests passed                                                                                                                                                         |
| `db/`             | PostGIS schema (migrations `0001`–`0020`), seeds, SQL test suite                                  | 370 SQL checks, 49 hardening, 13 concurrency (see `pnpm db:verify`)                                                                                                     |

What does **not** exist yet, so nobody goes looking for it:

- A real-device mobile sign-off or installable EAS preview build
  yet (no EAS account/device in the build environment; the smoke
  checklist and owner actions are phase10-notes §10), several native
  packages still to install (secure store, notifications, location,
  image picker, NetInfo, AsyncStorage — exact versions in
  phase10-notes §11.4), and no deployment/hardening pass
  yet (Phase 11): Nepali copy is machine-written and unreviewed
  (T11.08), and no real-browser sign-off pass has run.
- No real object storage: `STORAGE_PROVIDER=local` writes to disk in
  development; `s3` is a fail-loud stub until T11.04. Production boot
  refuses the local adapter.
- No real SMS delivery: `SMS_PROVIDER=log` records messages in memory;
  `sparrow`/`aakash` are stubs that throw `NOT_IMPLEMENTED` until a vendor
  is chosen. Production boot refuses the log provider.
- No push-notification sending (device tokens are registered and pruned;
  nothing sends to them), no Sentry wiring (`SENTRY_DSN` is validated but
  unused), and Redis-backed paths (cache adapter, BullMQ) are
  contract-tested but not yet verified against a live Redis.

Design decisions are recorded as ADRs in
[`docs/decisions/`](docs/README.md); the API's own guide (run, env, auth
flows, rate limits, error codes, tests) is
[`apps/api/README.md`](apps/api/README.md). Phase 2's final verification
record is `docs/phase2-notes.md` §25.

## Requirements

- **Node 26** (pinned in `.nvmrc` / `.node-version` 26.4.0; `engines`
  allows ≥20) and **pnpm 9.12.0** (pinned by `packageManager`)
- **PostgreSQL with PostGIS**: CI runs the database suite on PostgreSQL
  **15 and 16** (PostGIS 3.4); `docker-compose.yml` defaults to 16-3.4 with
  a 15 profile. A local PostgreSQL service works instead of Docker — the
  tooling detects which is available.
- **Redis**: optional in development/test (in-process memory cache and
  timer jobs), **required in production** — the API refuses to boot there
  without `REDIS_URL`.
- No Git Bash required: the concurrency suite runs on Node and drives `psql`
  directly.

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

Real `.env` files are gitignored. Only `*.example` files belong in the repo,
and they must never hold a working credential.

### Root `.env` (database tooling)

| Variable                              | Purpose                                                     |
| ------------------------------------- | ----------------------------------------------------------- |
| `PGHOST` / `PGPORT` / `PGDATABASE`    | target database                                             |
| `PGSUPERUSER` / `PGSUPERPASSWORD`     | creates the DB, roles and extensions. Never used by the API |
| `DB_OWNER_USER` / `DB_OWNER_PASSWORD` | runs migrations, owns the schema                            |
| `DB_APP_USER` / `DB_APP_PASSWORD`     | the API's least-privilege runtime role                      |

### `apps/api/.env`

The API validates all 52 variables at boot (`src/config/env.schema.ts`) and
refuses to start if any is missing or malformed, naming the variables, never
their values. The full table — defaults, production requirements and the
cross-field refusals (no `DEV_FIXED_OTP`, no `SMS_PROVIDER=log`, no CORS
wildcard, `COOKIE_SECURE` required, `REDIS_URL` required, Swagger off,
secrets pairwise distinct) — lives in
[`apps/api/README.md`](apps/api/README.md#environment), next to the code it
describes, so the two cannot drift apart in separate files.

Details and the two-role model: `docs/runbooks/local-database.md`.

## Database

The tooling supports a local PostgreSQL server **and** Docker Compose. It
detects which is available; you use the same commands either way.

```powershell
pnpm db:up            # roles + database + extensions
pnpm db:status        # proves the app role can connect
pnpm db:migrate       # applies db/migrations in order (0001-0003)
pnpm db:seed          # demo data; refuses when NODE_ENV=production
pnpm db:test          # SQL assertions; must report "0 failed"
pnpm db:verify        # rebuild from scratch, then all checks (dev only)
pnpm db:test-create   # fresh schema-only etarkari_test for the API suites
pnpm db:test-drop     # drop it again
```

With Docker installed, `pnpm db:up` prefers Compose and runs
`db/init/01-extensions.sql` on first boot. Without Docker it provisions the
local server. See `docs/runbooks/local-database.md` if the `postgres`
superuser password is lost.

`pnpm db:verify` is the database exit check in one command. It **rebuilds
the database** (drop schema, migrate, seed), so it is destructive by design
and refuses to run when `NODE_ENV=production`:

```
reset -> 3 migrations -> seed -> 157 SQL assertions (135 + 22)
      -> 14 least-privilege checks -> 9 concurrency races
```

## Run

```powershell
pnpm dev           # API + admin, in parallel
pnpm dev:api       # API only, http://localhost:4000
pnpm dev:admin     # admin only, http://localhost:3001
pnpm dev:web       # customer store, http://localhost:3000
pnpm dev:mobile    # Expo
```

API developer surfaces: `http://localhost:4000/health`, `/ready`, `/docs`
(Swagger UI, development only). The versioned API is under `/api/v1`.
Creating the first admin is a CLI, not a signup:
`pnpm --filter @etarkari/api create-admin -- --phone … --email … --name …`
(see `apps/api/README.md`).

## Quality gates

```powershell
pnpm lint                              # eslint, all packages + scripts
pnpm typecheck                         # tsc --noEmit, all packages
pnpm format:check                      # Prettier (generated files excluded)
pnpm test                              # Vitest, all packages (DB suites need etarkari_test, else they skip visibly)
pnpm --filter @etarkari/api test:e2e    # e2e gate: sequential, real database
pnpm build                             # shared, api, admin, web, mobile (web export)
pnpm shared:check-i18n                 # every error code has en + ne strings
pnpm --filter @etarkari/api openapi:check        # committed openapi.json is current
pnpm --filter @etarkari/shared check:api-types   # committed generated client is current
pnpm secrets:scan                      # gitleaks (falls back to a built-in pattern scan)
pnpm db:verify                         # destructive dev-DB rebuild + SQL/hardening/concurrency
pnpm check                             # lint + typecheck + test
```

After changing a route or schema, regenerate the contract and client and
commit both: `pnpm --filter @etarkari/api openapi:export`, then
`pnpm --filter @etarkari/shared generate:api-types`.

The same gates run in CI (`.github/workflows/ci.yml`): a quality job
(frozen-lockfile install, format, lint, typecheck, tests, OpenAPI and
client drift checks, i18n check, secret scan) plus a database job against
PostGIS 15 and 16 that also runs the API e2e suite. CI has no Redis service
yet, so the Redis contract tests skip there too.

Commits are checked by commitlint (Conventional Commits) and staged files by
lint-staged. Both run from husky hooks.

## Layout

```
apps/
  api/       NestJS: auth, sessions, guards, users/addresses/devices, jobs, OpenAPI
  admin/     Next.js admin + store console
  web/       Next.js customer store
  mobile/    Expo: customer + rider app
packages/
  shared/    the only place strings, money and enums may be defined; generated API client
db/
  migrations/  numbering: 0001 baseline … 0020 (forward-only)
  seeds/       demo data
  tests/       SQL assertions + hardening + concurrency races
scripts/     db tooling and secret scanning
docs/        decisions (ADRs), runbooks, ops jobs, phase specs/notes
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
