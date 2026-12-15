# E-Tarkari

Hyperlocal vegetable delivery for Nepal (Kathmandu pilot). One
platform, five surfaces: customer web store, admin console with
Rider Admin, the **E-Tarkari** customer app (`np.etarkari.app`) and
the separate **E-Rider** delivery-partner app (`np.etarkari.rider`),
all on one design system in the brand colours.

Everything is bilingual (English + Nepali) by rule, not by feature flag:
no user-visible string may be hardcoded in a component.

## What exists today: Phases 2–11 + the 2026-12-15 redesign (A–G)

The redesign rebuilt every surface Daraz-style for vegetables:
marketplace home feed with flash deals, category/catalog/product,
cart/checkout and package tracking on web and in E-Tarkari; a
dark-green grouped admin console with **Rider Admin** (riders, live
location, packages, KYC queue, COD deposits, commission rules,
zones); and E-Rider as its own app (KYC registration wizard,
available packages with reserve/confirm-take, earnings + COD
ledger). API/DB gained migrations `0025`–`0032` (rider
registration, package reservation, COD ledger, commission rules,
home feed, Rider Admin views) — contract in
[`docs/redesign-api.md`](docs/redesign-api.md). Demo/pilot seed data
is **Kathmandu** (Thamel, Baneshwor, Balaju, Kalanki, Koteshwor;
Dhangadhi retired). Phase G hardening + final verification numbers
are recorded at the end of `docs/redesign-api.md`.

Phases 2–10 are complete and Phase 11 (hardening, deployment,
launch — `docs/phase11-notes.md`) is complete as far as a
credential-free environment can take it: CI pipeline with live
Redis, deployment images/compose/rollback runbook, S3 object
storage adapter, Sparrow SMS + eSewa/Khalti + Expo push adapters
(gated, disabled until credentials exist — COD-only pilot is
valid), mobile release runbook + force-update gate, Sentry/alert
observability, bilingual legal drafts + Nepali QA audit, data
protection/retention/incident runbooks, load smoke
(`pnpm smoke:load`), a security pass with regression probes, a
production reference seed (`pnpm db:seed-reference` — categories/
settings only, refuses demo data), and the Kathmandu pilot
runbook with the consolidated go/no-go checklist
(`docs/runbooks/pilot.md`).

**The launch itself is blocked on owner actions, not code:**
hosting/domain, SMS contract, storage bucket, EAS/Play accounts,
Sentry/alert bridge, native-speaker Nepali review, policy/legal
sign-off, a staffed support phone, PITR verification, the first
hosted CI run, and Boss's go/no-go signature — all 31 items with
statuses in `docs/runbooks/pilot.md` §7. Verification records:
`docs/phase8-notes.md` §9, `docs/phase9-notes.md` §10,
`docs/phase10-notes.md` §11, `docs/phase11-notes.md` §§1–11 (§11 is
the final verification: unit 2818/2818, e2e 1601/1601,
COD smoke 25/25).

| Package               | What it is                                                                                        | Status                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `apps/api`            | NestJS REST API, ESM: OTP + console/MFA auth, commerce, rider ops, money, audit, jobs, OpenAPI    | complete through Phase 11 + redesign; 204 paths / 257 operations                   |
| `apps/admin`          | Next.js admin + store console (bilingual, role-based)                                             | complete; ops dashboard (T11.07)                                                   |
| `apps/web`            | Next.js customer store (bilingual, `/en` + `/ne`)                                                 | complete; legal pages drafted (T11.08, awaiting sign-off)                          |
| `apps/mobile`         | Expo **E-Tarkari** customer app (`np.etarkari.app`)                                               | complete; EAS/Play release is an owner action (`docs/runbooks/mobile-release.md`)  |
| `apps/rider`          | Expo **E-Rider** partner app (`np.etarkari.rider`): KYC, packages, earnings/COD                   | complete; separate EAS project + Play listing are owner actions (same runbook)     |
| `packages/ui`         | design system: brand tokens + shared components                                                   | complete; one token source for web/admin/both apps                                 |
| `packages/api-client` | typed API client (auth/refresh, offline queue)                                                    | complete                                                                           |
| `packages/shared`     | enums, i18n, money, quantities, error codes, phone/geo, generated API client + error dictionaries | complete; i18n audit gate (T11.08)                                                 |
| `db/`                 | PostGIS schema (migrations `0001`–`0032`), Kathmandu demo + reference seeds, SQL test suite       | SQL + hardening + concurrency suites (`pnpm db:verify`; counts in redesign-api.md) |

What does **not** exist yet, so nobody goes looking for it: a
deployed staging/production environment, real provider accounts
(SMS/payments/push/storage/Sentry), a store-listed mobile build, a
native-speaker-reviewed Nepali copy, signed policy/legal pages, a
staffed support phone, or a real pilot store — see the go/no-go
checklist above. Every adapter for those exists and is proven
against stand-ins; none has touched the real service.

Stores without photos still look complete from day one: a built-in
**system default-image library** (38 WebP images — products,
categories, store logo/banner — searchable in English, Nepali and
romanized Nepali) ships in the API image and can be picked instead
of uploading, then replaced with a real photo at any time
([`docs/default-images.md`](docs/default-images.md)).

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

The API validates all 79 variables at boot (`src/config/env.schema.ts`) and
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
pnpm db:migrate       # applies db/migrations in order (0001-0032)
pnpm db:seed          # demo data; refuses when NODE_ENV=production
pnpm db:seed-reference # production reference data only; refuses demo rows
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
reset -> 32 migrations -> seed -> 436 SQL assertions (29 suites)
      -> 52 least-privilege checks -> 13 concurrency races
```

## Run

```powershell
pnpm dev           # turbo: api + web + admin + mobile + rider, in parallel
pnpm dev:api       # API only, http://localhost:4000
pnpm dev:admin     # admin + Rider Admin, http://localhost:3001
pnpm dev:web       # customer store, http://localhost:3000
pnpm dev:mobile    # Expo E-Tarkari (customer), Metro http://localhost:8081
pnpm dev:rider     # Expo E-Rider (delivery partner), Metro http://localhost:8082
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
pnpm build                             # shared, api, admin, web, mobile + rider (web exports)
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
(frozen-lockfile install, production dependency audit failing on
high+, format, lint, typecheck, tests incl. live Redis contract
suites, OpenAPI and client drift checks, i18n checks, secret scan),
a database job against PostGIS 15 and 16 that also runs the API e2e
suite and every `*.integration.test.ts` suite sequentially, a build
job, and a docker job that builds the api/web/admin production
images, validates `docker-compose.prod.yml` interpolation against
dummy env files generated from the deploy templates, checks the
operator entrypoints exist in the api image, and validates the
Caddyfile. The first hosted run is still an owner
action (phase11-notes §1.6) — pushes from the build environment are
blocked, so CI is proven locally, not yet on GitHub.

Commits are checked by commitlint (Conventional Commits) and staged files by
lint-staged. Both run from husky hooks.

## Layout

```
apps/
  api/       NestJS: auth, sessions, guards, users/addresses/devices, jobs, OpenAPI
  admin/     Next.js admin + store console + Rider Admin
  web/       Next.js customer store
  mobile/    Expo E-Tarkari customer app (np.etarkari.app)
  rider/     Expo E-Rider partner app (np.etarkari.rider)
packages/
  shared/    the only place strings, money and enums may be defined; generated API client
  ui/        design-system tokens + components (brand colours, one source)
  api-client/ typed client over the OpenAPI contract
db/
  migrations/  numbering: 0001 baseline … 0032 (forward-only; 0025+ = redesign)
  seeds/       demo data (never production)
  seeds-reference/  production reference data only
  tests/       SQL assertions + hardening + concurrency races
scripts/     db tooling, smokes (api/web/load/storage/…), secret scanning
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
