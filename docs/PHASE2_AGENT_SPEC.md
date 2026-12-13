# E-Tarkari ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Phase 2 Agent Spec: Backend Foundation and Identity

> **Audience:** an AI coding agent (Claude Code, Cursor, etc.) working inside the E-Tarkari monorepo.
> **Goal:** build the NestJS API skeleton and complete authentication/authorization for the five roles
> (`admin`, `store_owner`, `store_staff`, `customer`, `rider`), plus users, addresses, device tokens,
> audit plumbing, background-job runner, and the test suite that proves it.
> **Status:** SYNCED to the repo as of Phase 0 completion (commit `b8efb87`). See Ãƒâ€šÃ‚Â§1.1 for what changed
> against the original draft and why.
>
> **Provenance:** the original draft read its database facts from `Table_05.sql` and was **never executed**
> against a database. It has since been reconciled with the actual applied schema, the actual seed, and the
> actual `app_backend` grants, all of which are live and verified (135 SQL assertions, 11 hardening checks,
> 9 concurrency races green). Where the draft and the repo disagreed, the repo wins and the difference is
> recorded in Ãƒâ€šÃ‚Â§1.1.

---

## 0. Rules of engagement (read first, obey always)

1. **Work task by task, in order (T2.00 ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ T2.20).** Do not start a task until its dependencies are done and green.
2. **One task = one branch = one PR-sized commit set.** Commit messages use Conventional Commits
   (`feat(api): ...`, `test(api): ...`, `chore(db): ...`). Never commit a failing build.
3. **After every task run:** `pnpm lint && pnpm typecheck && pnpm --filter @etarkari/api test` (and `test:e2e` when the task adds e2e tests).
   If anything fails, fix it before moving on. **Never weaken, skip, or delete a test to make it pass.**
4. **Never edit `db/migrations/0001_*`, `0002_*`, or `Table_05.sql`.** Schema changes go in a new numbered forward-only migration (T2.01 creates `0003`, unless a task says otherwise).
5. **Money/stock logic is out of scope for Phase 2.** Do not write order, stock, or payment code. Do not reimplement anything the database already enforces.
6. **Never log or return secrets:** OTP codes, passwords, hashes, tokens, TOTP secrets, `Authorization`/`Cookie` headers, full phone numbers (mask as `+97798****123`).
7. **Never hard-code secrets or keys.** Everything comes from validated environment variables (Ãƒâ€šÃ‚Â§4).
8. **Parameterized SQL only.** No string concatenation of user input into SQL, ever.
9. **No ORM.** Use `pg` (node-postgres) with small repository functions and typed row interfaces (decision D1). **`pg` is not installed yet ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â T2.04 adds it**; the existing `db-error-mapper.ts` only maps SQLSTATEs and does not connect.
10. **The API connects as `app_backend` (least privilege). Only the migration runner and test fixtures use the owner role.** If a query fails with `permission denied`, the fix is _never_ to switch the API to the owner role ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â report it (see Ãƒâ€šÃ‚Â§10, STOP-AND-ASK).
11. **Every user-visible message is a key, not text.** The API returns `messageKey`; clients render it from the English/Nepali dictionaries in `packages/shared`. When you add an error code you must add `en` and `ne` strings (mark Nepali strings as needing human review in the PR description).
12. **When the spec is silent or contradicts the repo, stop and ask (Ãƒâ€šÃ‚Â§10)** instead of guessing.

---

## 1. Context

**Product:** multi-vendor vegetable marketplace with instant delivery (Nepal). Mobile-first (Expo apps), admin/store web console (Next.js), customer web store (Next.js), one NestJS REST API, **PostgreSQL 18.6 + PostGIS 3.6.2**.

**Architecture rule:** one backend, thin clients. The DB owns money/stock/state rules. The API authenticates, authorizes, validates, and calls the DB.

**Phase 0/1 assumptions (verify in T2.00):** pnpm + Turborepo monorepo; `apps/api` (NestJS scaffold exists), `packages/shared`; **local PostgreSQL 18.6 + PostGIS 3.6.2 Windows service ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no Docker (R5)**; migration `0001` = `Table_05.sql` applied; SQL tests green.

### 1.1 Reconciliation with the repo (authoritative ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â read before coding)

The draft spec was written in a sandbox with no database and no repo. The following were **wrong** in it and
are corrected throughout this document. Do not reintroduce the draft's version.

| #   | Draft said                                                                  | Repo reality (authoritative)                                                                                                                                                                                                                                                                                                                                                                                                     | Where it bites                                |
| --- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| R1  | "No PostgreSQL available", facts read from `Table_05.sql`                   | Schema v5 is applied as `db/migrations/0001_baseline.sql` (plus `0002_least_privilege.sql`). Every table/column/enum in Ãƒâ€šÃ‚Â§2 was re-verified against the applied schema, not the source file.                                                                                                                                                                                                                              | none ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Ãƒâ€šÃ‚Â§2 is accurate |
| R2  | Migration `0002` is `0002_auth_additions.sql`                               | **`0002` is already taken** by `0002_least_privilege.sql` (Golden Rule R7). Auth additions become **`0003_auth_additions.sql`**.                                                                                                                                                                                                                                                                                                 | T2.01                                         |
| R3  | `app_backend` grants are "applied by `hardening_check.sql`"                 | Grants live in **migration `0002_least_privilege.sql`**, so they apply to the real database, not just inside a test. The hardening check only _asserts_ them.                                                                                                                                                                                                                                                                    | T2.01, T2.14                                  |
| R4  | Tests: **Jest + Supertest** (D12)                                           | The repo runs **Vitest** (`vitest run`) with 52 passing tests and is ESM end-to-end. **Use Vitest + Supertest.** See ADR 0005.                                                                                                                                                                                                                                                                                                   | every test task                               |
| R5  | `cluster: docker-compose.test.yml`, PostGIS 16 + Redis containers           | **Docker is not installed** on the dev machine. Postgres 18.6 + PostGIS 3.6.2 run as a **local Windows service**. Tests use **`etarkari_test`**, a second database on that same service, created and dropped by `scripts/db.mjs`.                                                                                                                                                                                                | T2.00, Ãƒâ€šÃ‚Â§9                             |
| R6  | Redis required, `docker compose` for it                                     | Redis runs in **WSL2 Ubuntu**. At spec-sync time WSL2 could not start (`Microsoft-Hyper-V-All` disabled, `bcdedit hypervisorlaunchtype` was `off`; both now set, **requires a reboot**). Until then the cache layer falls back to an in-process adapter. See Ãƒâ€šÃ‚Â§3 D9 and T2.06.                                                                                                                                            | T2.06, T2.11                                  |
| R7  | Error codes are `VALIDATION_FAILED`, `UNAUTHENTICATED`, `OTP_INVALID`, etc. | `packages/shared/src/constants` already ships **29 error codes** with a different vocabulary (`VALIDATION_ERROR`, `UNAUTHORIZED`, `PHONE_TAKEN`, `EMAIL_TAKEN`, `OTP_LOCKED`, etc.) and `packages/shared/src/i18n/locales/{en,ne}.json` has an `errors.*` string for **each of the 29**. **Extend that list; do not rename it** (renames are breaking) and do not create a second code enum. Ãƒâ€šÃ‚Â§8 is remapped accordingly. | T2.05, T2.19                                  |
| R8  | `config/env.schema.ts` must be written from scratch                         | It already exists with zod, plus `env.schema.test.ts`, and boots. **Extend it**; keep existing variable names (`NODE_ENV`, `PORT`, `CORS_ORIGINS`, `SMS_PROVIDER=log`, `HMAC_KEY`, `JWT_ACCESS_SECRET`, ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦) rather than adopting the draft's `APP_ENV`/`CORS_ALLOWED_ORIGINS`/`SMS_PROVIDER=console`.                                                                                                               | T2.02                                         |
| R9  | JWT via `jose` (D4)                                                         | `apps/api` already depends on `nestjs-pino`, `helmet`, `zod`, `@nestjs/swagger`. `jose` is not installed; `@nestjs/jwt` + `argon2` + `otplib` + `ioredis` are not either. Installing is expected ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â but the **ESM constraint** (ADR 0002) applies: every new package must work under `module: NodeNext`.                                                                                                          | T2.08ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“T2.11                  |
| R10 | `packages/shared/src/api` for generated types                               | The folder is **`packages/shared/src/api-types`** and already exports `Paginated`, `SortParam`, `AuthTokens`. Generated OpenAPI types land there as `generated.ts`.                                                                                                                                                                                                                                                              | T2.19                                         |
| R11 | `docs/decisions/` ADRs D1ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“D12 to be written                | `0001`ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“`0004` exist. New ADRs start at **`0005`**.                                                                                                                                                                                                                                                                                                                                                              | T2.20                                         |
| R12 | `apps/api` structure `common/guards/`, `crypto/`, `redis/`                  | `common/` already has `errors/`, `filters/`, `logging/`, `middleware/`; `config/`, `db/`, `modules/health/` exist. Add alongside; do not move what is there.                                                                                                                                                                                                                                                                     | T2.03ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“T2.07                  |
| R13 | Rate-limit/decorator names `@RateLimit`, `@ApiRoles`                        | No conflict with existing code. Free to use as specified.                                                                                                                                                                                                                                                                                                                                                                        | ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â                             |
| R14 | Node "matches `.nvmrc`"                                                     | `.nvmrc` = `26`, `.node-version` = `26.4.0`, installed Node = **v26.4.0**, pnpm **9.12.0**. CI pins `node-version-file: .nvmrc`.                                                                                                                                                                                                                                                                                                 | T2.00                                         |

**Consequence for the reader:** Ãƒâ€šÃ‚Â§1ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“Ãƒâ€šÃ‚Â§4, Ãƒâ€šÃ‚Â§6 tasks and Ãƒâ€šÃ‚Â§9 have been rewritten to match. Ãƒâ€šÃ‚Â§2 (database facts) was
verified column by column and stands; it additionally records the two facts the draft guessed and got wrong ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
see Ãƒâ€šÃ‚Â§2.4.

---

## 2. Database facts the agent must rely on (verified against the applied `0001` + `0002`)

### 2.1 Tables used in Phase 2

| Table                   | Key columns / constraints (as in schema v5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                 | `id uuid PK default gen_random_uuid()`, `phone varchar(20) NOT NULL` (CHECK `^\+?[0-9]{7,15}$`), `email citext`, `password_hash text` (NULL if OTP-only), `full_name varchar(255) NOT NULL`, `role user_role NOT NULL` (**immutable** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â trigger raises `user role cannot be changed`), `status account_status` default `pending_verification`, `preferred_language` `'en'` / `'ne'` default `'ne'`, `phone_verified_at`, `email_verified_at`, `failed_login_count int`, `locked_until timestamptz`, `last_login_at`, `deleted_at`. **Unique among live users only:** `uq_users_phone`, `uq_users_email` (partial: `WHERE deleted_at IS NULL`). |
| `otp_codes`             | `id`, `phone`, `purpose` in `signup, login, reset_password, change_phone`, `code_hash text NOT NULL`, `attempts smallint` (**CHECK ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¤ 10**), `expires_at`, `consumed_at`, `created_at`. Index `(phone, created_at DESC)`.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `refresh_tokens`        | `id`, `user_id ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ users ON DELETE CASCADE`, `token_hash text UNIQUE`, `device_info varchar(255)`, `ip_address inet`, `expires_at`, `revoked_at`, `created_at`. **No family/rotation columns** (added in T2.01).                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `device_tokens`         | `id`, `user_id ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ users CASCADE`, `push_token text UNIQUE`, `platform` ÃƒÂ¢Ã‹â€ Ã‹â€  `ios, android, web`, `last_seen_at`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `addresses`             | `id`, `user_id ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ users CASCADE`, `label`, `recipient_name`, `recipient_phone`, `address_text NOT NULL`, `landmark`, `district`, `municipality`, `ward_no smallint CHECK 1..35`, `tole`, `location geography(Point,4326) NOT NULL`, `is_default bool`, `deleted_at`. **Partial unique index `uq_default_address` (one default per user among non-deleted rows).**                                                                                                                                                                                                                                                                             |
| `stores`, `store_staff` | `stores.owner_id` references `users` (trigger: must be a `store_owner`); `store_staff(store_id, user_id, role CHECK IN ('manager','staff'))` (trigger: `user_id` must have `users.role='store_staff'`). NOTE: `store_staff.role` is the staff role WITHIN the store, unrelated to `users.role` - do not confuse the two. Used here only for ownership checks.                                                                                                                                                                                                                                                                                                  |
| `riders`                | `riders.user_id ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ users` (trigger: must be a `rider`). KYC columns exist; **Phase 5** builds KYC. Not used in Phase 2 except reading `kyc_status` if a row exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `audit_logs`            | `id bigserial`, `actor_user_id`, `action varchar(60)`, `entity_type varchar(40)`, `entity_id uuid`, `old_data jsonb`, `new_data jsonb`, `ip_address inet`, `created_at`. **Append-only for `app_backend`** (UPDATE/DELETE revoked) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â INSERT is allowed.                                                                                                                                                                                                                                                                                                                                                                                        |
| `platform_settings`     | `key varchar(80) PK`, `value jsonb`. Used for `min_app_version` etc. later; Phase 2 only reads (optional, see T2.07).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### 2.2 Behaviours you must design around

- **Role is immutable and enforced by triggers.** `assert_user_role()` is attached per-table (`stores.owner_id` must be `store_owner`, `store_staff.user_id` must be `store_staff`, `riders.user_id` must be `rider`, cart/order/review customer ids must be `customer`), and `users_role_immutable()` separately raises `user role cannot be changed` on any `UPDATE users SET role`. Create each user with the correct role from the start; there is no promote-a-customer path in Phase 2.
- **The audit trigger `audit_row_change()` reads `current_setting('app.user_id', true)`** to fill `audit_logs.actor_user_id`. It fires on `users` **only when** `status`, `phone`, or `deleted_at` change (password hash is redacted). Therefore **every write transaction must run `SELECT set_config('app.user_id', $1, true)` first** (rule 10 + T2.04 `withTx`). Updates to `last_login_at`, `failed_login_count`, `locked_until` do **not** trigger audit ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â log auth events manually (Ãƒâ€šÃ‚Â§7.3).
- **Auth lookups must filter `deleted_at IS NULL`** (phone/email are unique only among live users).
- **`users.full_name` is `NOT NULL`:** signup must collect a name.
- **`app_backend` privileges** (authoritative: `db/migrations/0002_least_privilege.sql`, not the notes at the end of `Table_05.sql`): `SELECT, INSERT, UPDATE, DELETE` by default, **except** UPDATE/DELETE on `audit_logs, inventory_movements, order_status_history, wallet_transactions`; no INSERT/UPDATE/DELETE on `inventory` and `wallets`; no DELETE on `rider_earnings, rider_payouts, store_payouts, store_payout_items`. **Any new table you add in T2.01 already inherits full CRUD** from `db:up`'s `ALTER DEFAULT PRIVILEGES` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so the action is a `REVOKE`, never a `GRANT` (see T2.01).

### 2.3 Gaps in the schema that Phase 2 must fill (migration `0003`, see R2)

1. **No MFA storage** ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ admin TOTP needs new tables.
2. **No refresh-token rotation chain** ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ add `family_id`, `replaced_by`, `client`, `last_used_at` so reuse of a rotated token can revoke the whole family.
3. **No test-database tooling** ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `scripts/db.mjs` needs `db:test-create` / `db:test-drop` so the e2e suite has a disposable database (R5). This is tooling, not schema.

### 2.4 Verified against the live schema (not guessed)

These were checked by running the migration, not by reading it. They are the facts most likely to be
misremembered:

- **Terminal order states** for `DELETE /me` blocking (`ACCOUNT_HAS_ACTIVE_ORDERS`). `order_status` is
  `('pending','accepted','rejected','preparing','ready_for_pickup','rider_assigned','picked_up','delivered','cancelled')`.
  Terminal = `delivered`, `cancelled`, **and `rejected`**. Everything else is live, so a customer with an
  `accepted` or `picked_up` order cannot delete their account. Do not guess; use these three.
- **`account_status`** = `('pending_verification','active','suspended','deleted')`. "Deleted" is a status value,
  not only `deleted_at`, so account deletion must set **both**.
- **`refresh_tokens`** has `id, user_id, token_hash, device_info, ip_address, expires_at, revoked_at, created_at`
  and a partial index `idx_refresh_user ... WHERE revoked_at IS NULL`. No `family_id` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â confirmed, T2.01/0003 adds it.
- **`otp_codes.attempts`** has `CHECK (attempts <= 10)` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the verify algorithm must stop _before_ incrementing
  past 10 or the UPDATE raises `23514` instead of returning "no row".
- **`users.phone`** CHECK is `^\+?[0-9]{7,15}$` (permissive, because numbers change). The stricter
  `PHONE_ALLOWED_REGEX` in config is the application-side gate; it must remain a subset of the DB CHECK.
- **`users.preferred_language`** is `VARCHAR(5)` with `CHECK IN ('en','ne')`, default `'ne'`.
- **Seeded users** (from `db/seeds/0100_seed_demo.sql`) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â all phones match `^\+9779[6-8][0-9]{8}$`:

  | Role        | id suffix | phone            | status                 | notes                                                              |
  | ----------- | --------- | ---------------- | ---------------------- | ------------------------------------------------------------------ |
  | admin       | `.0001`   | `+9779800000001` | `active`               | **no `password_hash`** - console login impossible until one is set |
  | store_owner | `.0002`   | `+9779800000002` | `active`               | **no `password_hash`**                                             |
  | store_owner | `.0003`   | `+9779800000003` | `active`               | **no `password_hash`** - the second owner, for cross-store tests   |
  | customer    | `.0011`   | `+9779810000011` | `active`               | `ne`                                                               |
  | customer    | `.0012`   | `+9779810000012` | `active`               | `en`                                                               |
  | customer    | `.0013`   | `+9779810000013` | `active`               | `ne`                                                               |
  | customer    | `.0014`   | `+9779810000014` | **`suspended`**        | the negative case for auth tests                                   |
  | customer    | `.0031`   | `+9779899999999` | `deleted`              | soft-deleted (`deleted_at` set) - the re-registration fixture      |
  | customer    | `.0032`   | `+9779899999999` | `pending_verification` | **same phone as .0031** - proves `uq_users_phone` is partial       |
  | rider       | `.0021`   | `+9779820000021` | `active`               |                                                                    |
  | rider       | `.0022`   | `+9779820000022` | `active`               |                                                                    |
  | rider       | `.0023`   | `+9779820000023` | `active`               | KYC `pending`; still allowed to log in (do not gate on KYC)        |

  **Consequence:** e2e tests that need a console login must set `password_hash` through the owner connection
  first. The seed deliberately ships no passwords.

  **The .0031/.0032 pair is the account-deletion fixture and it already exists in the seed.** It demonstrates
  the real production rule: `uq_users_phone` is partial (`WHERE deleted_at IS NULL`), so the same phone can
  hold a soft-deleted row and one live row at once. Your `DELETE /me` test should assert against this shape
  rather than inventing a fake, and your phone lookups must always carry `deleted_at IS NULL` or they will
  match .0031.

- **WARNING: `pnpm db:verify` permanently mutates the dev database.** `db/tests/sql_tests_v5.sql` is not
  transactional and its own header says so ("it writes test orders/payouts into the DB. Run on a scratch
  database"). Verified behaviour: immediately after `pnpm db:reset` (migrate + seed only) rider `.0023` is
  `kyc_status='pending'`; after `pnpm db:verify` it is `'approved'`, because the K12/K10 tests approve it, and
  store `.1002` is left `suspended`. Consequences for Phase 2:
  - Do **not** treat a post-`db:verify` dev DB as a clean seed baseline. If a test depends on seed state,
    re-run `pnpm db:reset` first, or build the state explicitly in the test.
  - This is exactly why the e2e suite must use `etarkari_test` (T2.00 step 5), not the dev database.
  - Do not "fix" this by wrapping `sql_tests_v5.sql` in a transaction in Phase 2. It asserts plain `UPDATE`
    behaviour across many statements and a rollback would silently weaken it. Note it, keep it on a scratch DB.

- **`audit_row_change()`** reads `current_setting('app.user_id', true)` and on `users` fires only for
  `status`, `phone`, `deleted_at` (password hash redacted). Confirmed by reading the function.
- **`users_role_immutable()`** is a `BEFORE UPDATE OF role` trigger ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â confirmed present.
- **`app_backend` privileges** were verified by the hardening check, not assumed: 11/11 assertions prove it
  cannot rewrite `audit_logs`/ledgers, cannot write `inventory`/`wallets`, and cannot delete from
  `rider_earnings`/payouts. Any new table from `0003` inherits `INSERT/UPDATE/DELETE` from `db:up`'s default
  privileges ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the migration must therefore **revoke** where a narrower grant is intended, exactly as `0002`
  does. (An earlier draft of this spec said the opposite ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â that new tables need an explicit `GRANT`. They do
  not. See T2.01.)

---

## 3. Decisions already made (do not re-litigate)

| ID  | Decision                                                                                                                                                                                                                                                                                  | Reason                                                                                                                                                                                                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `pg` (node-postgres) + hand-written typed repositories; no ORM                                                                                                                                                                                                                            | DB owns rules; ORMs fight triggers and `set_config`                                                                                                                                                                                                                                                        |
| D2  | Validation with **zod** schemas behind a `ZodValidationPipe`                                                                                                                                                                                                                              | The repo already validates config with zod; adding `class-validator` would put two validation systems in one app. Trade-off: Swagger metadata must be written explicitly (see T2.07). **Draft said `class-validator`; R8.**                                                                                |
| D3  | Logging with `nestjs-pino`; request id on every line; redaction configured                                                                                                                                                                                                                | Structured, fast                                                                                                                                                                                                                                                                                           |
| D4  | JWT with `@nestjs/jwt`, HS256, 15-minute access tokens; claims `sub, role, sid, iss, aud, iat, exp`                                                                                                                                                                                       | Simple, sufficient; rotate secret by deploy. **Draft said `jose`; either works, but `@nestjs/jwt` is already in the Nest ecosystem and needs no adapter. R9.**                                                                                                                                             |
| D5  | Refresh tokens: 32 random bytes (base64url), stored as SHA-256 hex in `token_hash`; **rotate on every use**; family reuse detection                                                                                                                                                       | High-entropy token ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ fast hash is fine                                                                                                                                                                                                                                                   |
| D6  | Passwords: `argon2id` via `argon2` package (memory ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 19 MiB, time ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 2, parallelism 1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â tune up on real hardware)                                                                                                                              | OWASP-aligned                                                                                                                                                                                                                                                                                              |
| D7  | OTP: 6 digits via `crypto.randomInt`; stored as HMAC-SHA256 (key `HMAC_KEY`, already in `env.schema.ts`) over the pipe-joined string of phone, purpose and code; TTL 5 min; max 5 verify attempts                                                                                         | Never store raw OTP. **Draft called the key `OTP_HMAC_KEY`; the repo already has `HMAC_KEY` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â reuse it, do not add a synonym. R8.**                                                                                                                                                        |
| D8  | TOTP via `otplib`; secret encrypted AES-256-GCM (`ENCRYPTION_KEY`); replay protection via `last_used_step`                                                                                                                                                                                | Admin 2FA mandatory                                                                                                                                                                                                                                                                                        |
| D9  | **Cache/rate-limit layer behind a `CacheStore` port.** Two adapters: `MemoryCacheStore` (dev, tests) and `RedisCacheStore` (ioredis), selected by whether `REDIS_URL` is set. BullMQ is used only when Redis is present; otherwise the job runner uses a repeatable in-process scheduler. | Redis runs in WSL2, which needs a reboot to start on this machine (R6). A port keeps the app runnable and testable today and byte-identical in production. Multi-instance production **must** have Redis: the memory adapter is per-process and the app refuses `NODE_ENV=production` without `REDIS_URL`. |
| D10 | Mobile clients get tokens in the JSON body; **console (web) clients get httpOnly cookies + CSRF double-submit token**                                                                                                                                                                     | Right storage per platform                                                                                                                                                                                                                                                                                 |
| D11 | Public self-signup roles: `customer`, `rider` (OTP). `store_owner` self-registers through the console (password + verified phone). `store_staff` is created later by a store owner (Phase 3) via an internal service method. `admin` is created **only** by a CLI script                  | Limits privilege escalation                                                                                                                                                                                                                                                                                |
| D12 | Tests: **Vitest + Supertest** against real PostgreSQL (`etarkari_test`) and, when available, real Redis. No DB mocks for integration tests                                                                                                                                                | Triggers and constraints must be exercised. **Draft said Jest; the repo is Vitest+ESM with 52 passing tests (R4, ADR 0005).**                                                                                                                                                                              |

---

## 4. Environment variables (validated at startup; fail fast)

**`apps/api/src/config/env.schema.ts` already exists** (zod) with `env.schema.test.ts` and boots today.
**Extend it ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â do not replace it** (R8). Variables marked ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ already exist; keep their names. Values are never
logged: the validator prints variable **names** only.

| Variable                         | Rule                                                                                                         | Status                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `NODE_ENV`                       | `development`, `test`, `staging`, `production` (draft called it `APP_ENV`; repo uses `NODE_ENV`)             | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `PORT`                           | default **4000** (draft said 3000; repo and README use 4000)                                                 | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `APP_URL`                        | public base URL                                                                                              | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `DATABASE_URL`                   | connection as **`app_backend`**                                                                              | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `MIGRATION_DATABASE_URL`         | owner role; used only by migration/test tooling, **must not be read by the API at runtime**                  | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `DB_POOL_MAX`, `DB_SSL`          | pool size, TLS                                                                                               | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `REDIS_URL`                      | **required when `NODE_ENV=production`**; optional in dev/test (falls back to memory store, D9)               | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `JWT_ACCESS_SECRET`              | ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 32 bytes                                                                                     | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `JWT_REFRESH_SECRET`             | ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 32 bytes                                                                                     | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `JWT_ACCESS_TTL_SECONDS`         | default 900                                                                                                  | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `JWT_REFRESH_TTL_DAYS`           | default 30                                                                                                   | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `JWT_ISSUER`, `JWT_AUDIENCE`     | e.g. `etarkari-api`, `etarkari-clients` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â **add**                                            | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `HMAC_KEY`                       | ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 32 bytes; used for OTP and recovery-code hashing (draft's `OTP_HMAC_KEY`)                    | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `ENCRYPTION_KEY`                 | exactly 32 bytes (base64); `ENCRYPTION_KEY_VERSION` default `1` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â version **add**            | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ / ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢ |
| `OTP_TTL_SECONDS`                | default 300                                                                                                  | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `OTP_RESEND_COOLDOWN_SECONDS`    | default 60                                                                                                   | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `OTP_MAX_VERIFY_ATTEMPTS`        | default 5 (must be ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¤ 10: DB CHECK)                                                             | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `OTP_DAILY_CAP_PER_PHONE`        | default 10                                                                                                   | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `OTP_DAILY_CAP_PER_IP`           | default 30                                                                                                   | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `SMS_DAILY_BUDGET`               | global daily send cap; alert at 80 %                                                                         | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `SMS_PROVIDER`                   | `log`, `sparrow`, `aakash` (repo already uses `log`; only `log` implemented, others throw `NOT_IMPLEMENTED`) | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `SMS_API_KEY`, `SMS_SENDER_ID`   | provider creds                                                                                               | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `DEV_FIXED_OTP`                  | optional 6 digits. **Startup must throw if set when `NODE_ENV=production`.**                                 | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `CORS_ORIGINS`                   | comma-separated list; no `*` in `staging`/`production` (repo name)                                           | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `COOKIE_DOMAIN`, `COOKIE_SECURE` | console cookies; `COOKIE_SECURE=true` required in `staging`/`production`                                     | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `TRUST_PROXY_HOPS`               | integer, default 0                                                                                           | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `PHONE_ALLOWED_REGEX`            | default `^\+9779[6-8][0-9]{8}$` (Nepal mobile). Configurable because number ranges change                    | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `RUN_JOBS`                       | `true` on exactly one process/instance                                                                       | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `SWAGGER_ENABLED`                | forced `false` when `NODE_ENV=production` unless explicitly overridden with a basic-auth guard               | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |
| `TOTP_ISSUER`                    | default `E-Tarkari`                                                                                          | ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢                    |
| `LOG_LEVEL`                      | pino level                                                                                                   | ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦                   |

**Cross-field rules (T2.02):** throw at boot when `NODE_ENV=production` and any of ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `DEV_FIXED_OTP` set,
`SWAGGER_ENABLED=true` without the guard, `COOKIE_SECURE!=true`, `CORS_ORIGINS` contains `*`,
`SMS_PROVIDER=log`, `REDIS_URL` unset.

---

## 5. Target structure (create what is missing; **do not move what exists** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â R12)

```
apps/api/src/
  main.ts  app.module.ts                      ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ exist
  config/     env.schema.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦  env.schema.test.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦  config.module.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦
  common/
    errors/     app-error.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦  error-codes.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    filters/    all-exceptions.filter.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦
    logging/    logger.config.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦
    middleware/ request-id.middleware.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦
    guards/     jwt-auth.guard.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  roles.guard.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  csrf.guard.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    decorators/ public.decorator.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  roles.decorator.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  current-user.decorator.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  api-roles.decorator.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    util/       phone.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  mask.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  ip.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  password-policy.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
  crypto/       crypto.module.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  hmac.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  aes-gcm.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  random.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  password.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
  db/           db-error-mapper.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦  db-error-mapper.test.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦  db.module.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  db.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢ (pool, query, withTx)  types.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
  cache/        cache.store.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢ (port)  memory.store.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  redis.store.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  rate-limiter.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢   ÃƒÂ¢Ã¢â‚¬Â Ã‚Â D9, not `redis/`
  providers/sms/ sms-provider.interface.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  console-sms.provider.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  sparrow-sms.provider.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢ (stub)  sms.module.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
  modules/
    auth/       auth.module.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  otp.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  token.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  session.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
                mobile-auth.controller.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  console-auth.controller.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  mfa.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  audit.service.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  dto/ ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    users/      ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢ (repository, service, controller, dto)
    addresses/  ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    devices/    ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    ownership/  ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
    admin/      ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  admin-users.controller.ts  admin-users.service.ts
    health/     health.module.ts ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦
    jobs/       ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
apps/api/test/      e2e specs, helpers (test db reset, user factory, token factory) ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
apps/api/scripts/   create-admin.ts ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢
db/migrations/      0003_auth_additions.sql ÃƒÂ¢Ã…Â¾Ã¢â‚¬Â¢  (0001 ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦, 0002 ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â R2)
```

**ESM reminder (ADR 0002):** every relative import ends in `.js`; injected classes are **value** imports,
never `import type` (that breaks DI at runtime). `packages/shared` is consumed as `@etarkari/shared/...`.

---

## 6. Task list

Each task lists **Depends on ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Goal ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Steps ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Acceptance (must be verifiable) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Commit**.

---

### T2.00 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Preflight (no code changes except notes)

**Most of this is already done** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Phase 0 and Phase 1 are complete and verified. Confirm, don't redo.

**Steps**

1. Confirm tools: `node -v` = **26.4.0** (`.nvmrc` = 26); `pnpm -v` = **9.12.0**. **Docker is absent ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â do not require it** (R5).
2. `pnpm install`; `pnpm db:up`; confirm extensions `postgis` (3.6.2), `citext`, `pg_trgm`.
3. Confirm schema is applied: `pnpm db:status` shows 2 migrations applied, and both `app_backend` and `etarkari_owner` roles exist against database `etarkari`.
4. `pnpm db:verify` must print `135 passed, 0 failed`, `11 checks passed` (hardening), `9 checks passed` (concurrency).
   If not, **stop and report**.
5. Test-database tooling **does not exist yet ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â create it in this task** (R5): add `db:test-create` /
   `db:test-drop` to `scripts/db.mjs` + root `package.json`. `psql()` already takes `{ database }`, and the
   `migrate()`/`seed()` functions take no database arg but call `psql()` with `cfg.database`, so refactor those
   two to accept a target database instead of duplicating them. `CREATE DATABASE` / `DROP DATABASE` need the
   **superuser** connection (`asOwner` cannot create databases; `createdb` is also fine). Then confirm both work.
6. Confirm `app_backend` least privilege by reading `db/migrations/0002_least_privilege.sql`. **Note:** the
   hardening check must run as a **superuser** (`postgres`), because it needs `SET ROLE app_backend` and
   `app_backend` cannot do that ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â see Ãƒâ€šÃ‚Â§9 of the runbook. `pnpm hardening` proves it.
7. Confirm `apps/api` boots (`pnpm dev:api`) and Vitest runs (`pnpm --filter @etarkari/api test`).
8. Record in `docs/phase2-notes.md`: the seed table from Ãƒâ€šÃ‚Â§2.4, that no seeded user has a `password_hash`, how
   migrations are named (`000N_name.sql`, forward-only, applied by `scripts/db.mjs`), and the Redis status
   (WSL2 needs a reboot before it can serve; memory adapter in use until then).

**Acceptance:** `docs/phase2-notes.md` committed; all checks above pass or a STOP-AND-ASK note is written.
**Commit:** `docs(api): phase 2 preflight notes`

---

### T2.01 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Migration `0003`: auth additions

**Depends on:** T2.00

ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â **`0002` is taken** (`0002_least_privilege.sql`, R2). Create **`db/migrations/0003_auth_additions.sql`**,
matching the existing file style: plain SQL, leading comment block, forward-only. **Do not add explicit
`BEGIN;`/`COMMIT;`** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `scripts/db.mjs` runs each file with `psql -1 -f`, which already wraps it in a
transaction. (`0001_baseline.sql` has its own `BEGIN;`/`COMMIT;` from its origin; `0002` does not. Follow
`0002`.) The runner records each version in `schema_migrations` with a sha256 checksum ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â **but it never
verifies that checksum on later runs**, so editing an already-applied migration silently succeeds locally and
only shows up as drift. Treat applied files as immutable regardless.

```sql
-- 0003 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Phase 2 auth additions (refresh-token families, MFA, recovery codes).
-- Forward-only. Every new table that could hold a secret is granted narrowly below.

-- 1) Refresh-token rotation chain
ALTER TABLE refresh_tokens
  ADD COLUMN family_id    UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN replaced_by  UUID REFERENCES refresh_tokens(id),
  ADD COLUMN client       VARCHAR(10) NOT NULL DEFAULT 'mobile' CHECK (client IN ('mobile','web')),
  ADD COLUMN last_used_at TIMESTAMPTZ;
CREATE INDEX idx_refresh_family  ON refresh_tokens(family_id);
CREATE INDEX idx_refresh_expires ON refresh_tokens(expires_at);

-- 2) TOTP (admin mandatory, store owners optional)
CREATE TABLE user_mfa (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc     BYTEA NOT NULL,               -- AES-256-GCM: version(1)|nonce(12)|tag(16)|ciphertext
  enabled_at     TIMESTAMPTZ,                  -- NULL until first successful confirm
  last_used_step BIGINT NOT NULL DEFAULT 0,    -- replay protection (30 s step counter)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_recovery_codes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,                    -- HMAC-SHA256 with HMAC_KEY; single use
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);
CREATE INDEX idx_recovery_user ON user_recovery_codes(user_id) WHERE used_at IS NULL;

-- 3) Least privilege (R3). `db:up` already set ALTER DEFAULT PRIVILEGES for the owner role:
--    every table 0003 creates is automatically SELECT/INSERT/UPDATE/DELETE to app_backend.
--    So a GRANT here is a no-op ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the security work is the REVOKE, and only the REVOKE.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    -- Recovery codes are single-use: mark used, never rewrite, never delete.
    REVOKE UPDATE, DELETE ON user_recovery_codes FROM app_backend;
    -- MFA secrets may be rotated (UPDATE) but never bulk-deleted outside user cascade.
    REVOKE DELETE ON user_mfa FROM app_backend;
  END IF;
END $$;
```

**Why no `GRANT`:** `scripts/db.mjs` runs
`ALTER DEFAULT PRIVILEGES FOR ROLE etarkari_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_backend`.
New tables inherit that. Adding a `GRANT` would only dupe the default; adding a `REVOKE` is what actually
closes the hole. Verify with `pnpm hardening` (H6/H7 pattern) rather than assuming.

**Cascade caveat:** `ON DELETE CASCADE` from `users` still works even after `REVOKE DELETE`, because
referential actions run with the privileges of the FK owner, not the calling role. Note this in the SQL test
so nobody "fixes" it by granting DELETE back. Also: `user_mfa` is `PRIMARY KEY REFERENCES users(id)`, so
`INSERT` is the only write path for a first enrolment ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `REVOKE UPDATE` on it would break rotation, which is
why only `DELETE` is revoked there.

**AS BUILT (two draft defects fixed).** The SQL sketch above is not what shipped. Both fixes are
load-bearing; do not revert them.

1. **`REVOKE UPDATE` on `user_recovery_codes` breaks the feature.** Consuming a code _is_ an UPDATE of
   `used_at`, so a blanket revoke makes single-use codes impossible. Verified by experiment. The shipped
   migration keeps the revoke and adds `consume_recovery_code(user_id, code_hash)` as a
   `SECURITY DEFINER` function with `search_path` pinned. It returns true only for the caller that flips
   `used_at` from NULL, so two concurrent redemptions cannot both succeed and "single use" is a database
   guarantee rather than an application convention. `REVOKE ALL ... FROM PUBLIC` then `GRANT EXECUTE` to
   `app_backend` only.
2. **`replaced_by` needs `ON DELETE SET NULL`.** With the default `NO ACTION`, any token-cleanup job that
   prunes an expired row fails as soon as a newer row points at it. This is exactly the job that runs on a
   schedule, so it would break in production rather than in tests.

Two more decisions made while building it:

- **No audit triggers on `user_mfa` / `user_recovery_codes`.** `audit_row_change()` copies whole rows, so
  attaching it would copy the encrypted TOTP secret and code hashes into `audit_logs` - a table that is more
  widely readable and retained for years. Auth events (`auth.mfa_enrolled`, `auth.recovery_code_used`) are
  written by the API as explicit rows with no credential material in them. Asserted by test A1.
- **`secret_enc` has `CHECK (octet_length(secret_enc) >= 29)`** (1 version + 12 nonce + 16 tag, minimum).
  AES-GCM always writes more than this; the check catches a truncated or plaintext column before it
  reaches production.

**The hardening script must be kept in lockstep.** `db/tests/hardening_check.sql` blanket-`GRANT`s every
table so it also works on a freshly created role - which means it silently _undoes_ each migration's
REVOKEs. Its revoke list therefore has to repeat every migration's revokes. This was caught the hard way:
H12-H14 initially failed because the script re-granted what `0002`/`0003` had revoked. Hardening is now
**14 checks**, not 11 (H12 MFA delete denied, H13 recovery rewrite denied, H14 recovery delete denied).
**Also:**

- Add `db/tests/0003_auth_additions.test.sql` in the style of `sql_tests_v5.sql` (it uses `pg_temp` helpers and
  prints `N passed, M failed, T total` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â reuse that harness, do not invent a new one) asserting:
  `refresh_tokens.family_id` is auto-filled and non-null; `user_mfa` and `user_recovery_codes` rows cascade
  away when the user is deleted; `app_backend` can insert into `user_mfa`; `app_backend` **cannot** delete from
  `user_recovery_codes`.
- **`pnpm db:test` does not glob** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â it runs exactly `db/tests/sql_tests_v5.sql` (verified). To pick up the new
  file you must **change `scripts/db.mjs` `test()` to iterate every `db/tests/*.test.sql`** and aggregate the
  summaries (fail if any file has failures or prints no summary). `sql_tests_v5.sql` does not match
  `*.test.sql`, so either rename-adapt it or run both lists; do not silently drop the existing 135 assertions.
- Verify the migration applies to the **already-migrated dev DB** and after `pnpm db:reset`. Both must succeed.
- No `db/schema.sql` dump exists in this repo ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â do not create one (R12).

**Acceptance:** `pnpm db:reset` succeeds (3 migrations); `pnpm db:test` green including the new file;
`pnpm hardening` 14/14 (H12-H14 added in this task); `pnpm concurrency` still 9/9.
**Commit:** `feat(db): 0003 refresh-token family and MFA tables`

---

### T2.02 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Config module

**Depends on:** T2.00

1. Implement the schema from Ãƒâ€šÃ‚Â§4. On invalid/missing variables, print **all** problems (variable names only, never values) and exit non-zero before the HTTP server starts.
2. Cross-field rules: throw if `NODE_ENV=production` and any of: `DEV_FIXED_OTP` set, `SWAGGER_ENABLED=true` with the guard, `COOKIE_SECURE!=true`, `CORS_ORIGINS` containing `*`, `SMS_PROVIDER=log`, `REDIS_URL` unset.
3. Expose a typed `ConfigService` (no `process.env` reads outside `config/`).
4. Write `.env.example` and a README table of variables.

**Acceptance (unit tests):** missing `DATABASE_URL` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ boot error; production + `DEV_FIXED_OTP` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ boot error; valid test env ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ passes; no test prints a secret value.
**Commit:** `feat(api): validated configuration`

---

### T2.03 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Logging and request id

**Depends on:** T2.02

1. `nestjs-pino` with `genReqId` (honor inbound `X-Request-Id` only if it matches `^[A-Za-z0-9-]{8,64}$`, else generate UUID); echo it in the `X-Request-Id` response header.
2. Redact: `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`, `*.password`, `*.code`, `*.refreshToken`, `*.accessToken`, `*.token`, `*.totp*`, `*.otp`.
3. Add `maskPhone()` util; use it in every log line that includes a phone.
4. Pretty logs only when `NODE_ENV=development`.

**Acceptance:** a test sends a request containing `password` and an `Authorization` header and asserts the captured log output contains neither value.
**Commit:** `feat(api): structured logging with redaction`

---

### T2.04 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Database module, transaction helper, DB error mapper

**Depends on:** T2.02, T2.03

1. `DbService` wraps a `pg.Pool` (max connections from config, `statement_timeout` e.g. 10 s, `idle_in_transaction_session_timeout` e.g. 15 s, application_name `etarkari-api`). `query(text, params)` for reads.
2. **`withTx(actorUserId | null, fn)`:**

```ts
async withTx<T>(actor: string | null, fn: (c: PoolClient) => Promise<T>, opts = { retries: 0 }): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.user_id', $1, true)", [actor ?? '']);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (isRetryable(e) && attempt < opts.retries) continue;   // SQLSTATE 40001, 40P01 only
      throw mapDbError(e);
    } finally { client.release(); }
  }
}
```

Only idempotent operations may pass `retries > 0`. 3. `mapDbError`: translate to `AppError` with stable codes:

| Postgres signal                                        | App code                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| `23505` on `uq_users_phone`                            | `PHONE_TAKEN`                                                          |
| `23505` on `uq_users_email`                            | `EMAIL_TAKEN`                                                          |
| `23505` on `uq_default_address`                        | `ADDRESS_DEFAULT_CONFLICT` (should not surface; indicates a bug)       |
| `23514` (check) `chk_phone_format`                     | `VALIDATION_ERROR`                                                     |
| `23503` (FK)                                           | `RELATED_RECORD_NOT_FOUND`                                             |
| `P0001` message contains `user role cannot be changed` | `ROLE_IMMUTABLE`                                                       |
| `P0001` message matches `must reference a`             | `ROLE_MISMATCH`                                                        |
| `57014` (statement timeout)                            | `DB_TIMEOUT`                                                           |
| anything else                                          | `INTERNAL_ERROR` (log full error with request id; return generic body) |

Keep the mapper a data table (array of `{match, code}`) so Phases 3ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“5 extend it without editing logic (they will add `OUT_OF_STOCK`, `STORE_CLOSED`, `OUT_OF_RANGE`, `MIN_ORDER_NOT_MET`, `COUPON_INVALID`, `QTY_STEP_INVALID`). 4. Provide a small `sql` tagged helper or plain parameter arrays; **no string-built SQL**. 5. Graceful shutdown: close pool and Redis on `SIGTERM`.

**Acceptance (integration, real DB):**

- After `withTx(userId, ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦)` updates `users.status`, `audit_logs.actor_user_id = userId`.
- Duplicate phone insert ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `PHONE_TAKEN`.
- A forced deadlock/serialization failure is retried only when `retries > 0`.
- Attempt to update `users.role` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `ROLE_IMMUTABLE`.
  **Commit:** `feat(api): db service, transactions with actor, error mapping`

---

### T2.05 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Error system, validation, response shape

**Depends on:** T2.04

1. **Do not create a second code list (R7).** `packages/shared/src/constants/index.ts` already exports
   `ERROR_CODES` (29 codes) and `ERROR_HTTP_STATUS`; that is the single source of truth and clients import it.
   **Extend** it with the codes listed in Ãƒâ€šÃ‚Â§8, adding the `en`/`ne` string for each at the same time. Add
   `errors/error-codes.ts` in `apps/api` only as a re-export/type-narrowing helper if it buys type safety ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
   never as a parallel enum.
2. `AppError(code, params?, cause?)` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `code` typed as `ErrorCode` from `@etarkari/shared`.
3. Extend the **existing** `common/filters/all-exceptions.filter.ts` (it already exists) to always emit this
   shape, never a stack trace:

```json
{
  "statusCode": 400,
  "code": "VALIDATION_ERROR",
  "messageKey": "errors.VALIDATION_ERROR",
  "params": { "fields": [{ "field": "phone", "rule": "format" }] },
  "requestId": "ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦"
}
```

`HttpException`, zod validation errors, JWT errors, and unknown errors are all normalized. Unknown ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
`500 INTERNAL_ERROR`. **Status always comes from `ERROR_HTTP_STATUS[code]`**, never a literal per call site. 4. **Validation stays zod (R8/D2).** There is no `class-validator`/`ValidationPipe` in this repo. Build a
`ZodValidationPipe` that runs a zod schema and maps `ZodError` issues to `VALIDATION_ERROR` with
`{ field, rule }` only ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never echo the submitted value. Enable strict object schemas (`.strict()`) so an
unknown field is a validation failure. 5. Add `errors.*` keys to `packages/shared` `en.json` and `ne.json` for every new code (Ãƒâ€šÃ‚Â§8). The 29 existing
codes already have both languages; do not rewrite them.

**Acceptance:** unit tests for each normalization path; e2e test that an unknown field in a body returns
`422 VALIDATION_ERROR`; test that a thrown generic `Error` returns the generic body with `requestId` and no stack.
**Commit:** `feat(api): error codes, exception filter, validation`

---

### T2.06 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Security middleware, cache layer, rate limiting

**Depends on:** T2.02, T2.03

1. `helmet()` defaults; `app.disable('x-powered-by')`; JSON body limit 100 KB; trust proxy configured via env (`TRUST_PROXY_HOPS`).
2. CORS: allowlist from `CORS_ORIGINS`; `credentials: true` only for the console origins; allowed headers include `Authorization, Content-Type, X-Request-Id, X-CSRF-Token, Idempotency-Key`.
3. **`CacheStore` port (D9, R6) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â not a bare `RedisService`:**
   ```ts
   interface CacheStore {
     get(key: string): Promise<string | null>;
     set(key: string, value: string, ttlSeconds: number): Promise<void>;
     del(key: string): Promise<void>;
     mget(keys: string[]): Promise<(string | null)[]>;
     incrWithTtl(key: string, ttlSeconds: number): Promise<number>; // atomic
     ping(): Promise<boolean>;
   }
   ```
   - `MemoryCacheStore` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a `Map` with per-key expiry timers; used when `REDIS_URL` is unset. **Per-process**:
     the config module must refuse `NODE_ENV=production` without `REDIS_URL` (T2.02).
   - `RedisCacheStore` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `ioredis`, lazy connect, `maxRetriesPerRequest: 2`, error logged (never thrown from a
     background error handler), prefix from `REDIS_KEY_PREFIX` (default `etarkari:`).
   - Selected by a factory provider on `REDIS_URL`. Nothing outside `cache/` knows which one is live.
4. `RateLimiterService` on top of `CacheStore`, atomic via `incrWithTtl` (Lua `INCR`+`EXPIRE NX` in the Redis
   adapter, a single mutex-guarded step in the memory adapter):
   `hit(key, limit, windowSeconds) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ { allowed, remaining, retryAfterSeconds }`.
5. Global coarse limiter (120 req/min per IP) plus a `@RateLimit({ key: 'ip'|'user'|'phone', limit, windowSeconds })` decorator for sensitive routes (Ãƒâ€šÃ‚Â§7.5). On block: `429 RATE_LIMITED` with a `Retry-After` header.
6. IP extraction util that respects `TRUST_PROXY_HOPS`; never trust raw `X-Forwarded-For`.

**Acceptance:** e2e ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â 130 rapid requests from one IP produce `429`; CORS preflight from a non-allowed origin is rejected; response headers contain Helmet defaults and no `X-Powered-By`. The limiter suite must pass **on the memory adapter**, since that is what runs before the WSL restart (R6).
**Commit:** `feat(api): helmet, cors, cache port, rate limiting`

---

### T2.07 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â OpenAPI and health

**Depends on:** T2.05

1. `@nestjs/swagger` at `/docs` (only when `SWAGGER_ENABLED`). **No swagger CLI plugin yet** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the plugin infers
   from `class-validator` decorators, which this repo does not use (R8/D2). Write explicit `@ApiProperty`
   metadata on DTOs, or add `@asteasolutions/zod-to-openapi` and document endpoints from the zod schemas.
   Choose one and record it in ADR 0005; do not mix.
2. Add a custom decorator `@ApiRoles(...roles | 'public' | 'any')` that writes the vendor extension `x-roles` into each operation. **Every route must carry it** (used by the role-matrix test in T2.18).
3. `GET /health` (process up) and `GET /ready` (DB `SELECT 1`, plus `CacheStore.ping()` **only when Redis is configured**) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â both `@Public`. The existing `modules/health` is the place to extend (R12).
4. Script `pnpm --filter @etarkari/api openapi:export` writes `apps/api/openapi.json` without starting listeners (build the app in "export mode"). **This script does not exist yet ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â create it** (R9).
5. (Optional, only if `platform_settings` has `min_app_version_*` keys in seed): `GET /app/config` returns `{ minAppVersion, maintenance }` publicly. Skip otherwise.

**Acceptance:** `openapi.json` is produced in CI; `/ready` returns 503 when the cache ping fails (test by injecting a failing stub store; with no Redis in play the memory adapter always pings true).
**Commit:** `feat(api): openapi, health, readiness`

---

### T2.08 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Crypto utilities

**Depends on:** T2.02

Implement with Node `crypto` (no hand-rolled primitives):

- `hmacSha256Hex(key, data)`; `sha256Hex(data)`; `timingSafeEqualHex(a, b)` (length-checked).
- `randomToken(bytes=32)` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ base64url; `randomDigits(n)` using `crypto.randomInt`.
- `aesGcmEncrypt(plaintext) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Buffer` / `aesGcmDecrypt(buffer)`: layout `[version:1][nonce:12][tag:16][ciphertext]`, fresh random nonce per call, version from `ENCRYPTION_KEY_VERSION`, key lookup by version (supports future rotation).
- `PasswordService.hash(password)` / `verify(hash, password)` using `argon2id`; plus `verifyDummy()` that performs a verify against a pre-computed dummy hash to equalize timing when the account does not exist.
- `password-policy.ts`: min 10, max 128 chars, not in a bundled list of ~1,000 most common passwords, must not contain the phone number digits.

**Acceptance (unit):** encryptÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢decrypt round trip; tampered ciphertext/tag throws; different nonces for same plaintext; version byte present; argon2 hash verifies and wrong password fails; `timingSafeEqualHex` returns false for different lengths without throwing.
**Commit:** `feat(api): crypto and password utilities`

---

### T2.09 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â SMS provider interface

**Depends on:** T2.02

1. Interface:

```ts
interface SmsProvider {
  send(
    to: string,
    message: string,
    meta?: { purpose: string },
  ): Promise<{ providerMessageId?: string }>;
}
```

2. `ConsoleSmsProvider` logs `[SMS] to=+97798****123 purpose=login` (**never the code in staging/production**; in `local/test` it may expose the code through an in-memory outbox that tests can read via an injected test helper ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â not via logs and not via any HTTP endpoint).
3. Stubs `SparrowSmsProvider` / `AakashSmsProvider` that throw `NOT_IMPLEMENTED`, with a TODO listing what a human must supply (API token, sender id, endpoint) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â **do not invent vendor endpoints**.
4. Message templates `en`/`ne` in a template map: `otp.{purpose}` with `{code}` and `{minutes}` placeholders. English: `Your E-Tarkari code is {code}. Valid for {minutes} minutes. Do not share it.` Nepali: `ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ E-Tarkari ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ {code} ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¥Ã‚Â¤ {minutes} ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â® ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‹â€  ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤` _(Nepali needs human review.)_
5. Budget guard: before sending, increment `sms:budget:{YYYY-MM-DD}` through the `CacheStore` port (NOT raw Redis ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â D9); if over `SMS_DAILY_BUDGET` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ do not send, log at `error`, return a generic failure internally (user still gets the generic OTP response).

**Acceptance:** unit tests for templates and budget guard; DI swaps provider by `SMS_PROVIDER`.
**Commit:** `feat(api): sms provider abstraction`

---

### T2.10 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â OTP service (request + verify core)

**Depends on:** T2.04, T2.06, T2.08, T2.09

**Phone normalization (`util/phone.ts`):** strip spaces/dashes/parentheses; convert `98XXXXXXXX`/`098ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦`/`+97798ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦`/`97798ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦` to `+9779XXXXXXXXX`; validate with `PHONE_ALLOWED_REGEX`; output must also satisfy the DB CHECK. Unit-test at least 15 inputs.

**`OtpService.request({ phone, purpose, ip, language })`**

1. Normalize phone. Invalid ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `422 VALIDATION_ERROR`.
2. Rate checks, in order (each uses `RateLimiterService` on the `CacheStore` port):
   - cooldown `otp:cd:{phone}` = 60 s ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ on hit return **the same success response** but do not send (no timing/behaviour leak). Expose `resendAfterSeconds` honestly in the response.
   - `otp:phone:{phone}:{date}` ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¤ `OTP_DAILY_CAP_PER_PHONE`
   - `otp:ip:{ip}:{date}` ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¤ `OTP_DAILY_CAP_PER_IP`
   - Over cap ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `429 RATE_LIMITED`.
3. **Account-existence rule (anti-enumeration):** compute `exists` with `SELECT id, status FROM users WHERE phone=$1 AND deleted_at IS NULL`.
   - `purpose=login` or `reset_password` and **no** active account ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ respond success, **do not send**, log at `info`.
   - `purpose=signup` and an account **exists** ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ respond success, **do not send**.
   - Suspended account ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ respond success, do not send.
   - Otherwise proceed.
4. Generate code (`DEV_FIXED_OTP` if set and `NODE_ENV` ÃƒÂ¢Ã‹â€ Ã‹â€  `development|test|staging` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never `production`, the config module enforces this), compute `code_hash = HMAC(HMAC_KEY, `${phone}|${purpose}|${code}`)`.
5. In one statement: invalidate earlier unconsumed codes for the same phone+purpose (`UPDATE otp_codes SET consumed_at = now() WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL`), then `INSERT` the new row with `expires_at = now() + ttl`.
6. Send via `SmsProvider` (outside the DB transaction). On provider failure: log, still return the generic success (do not reveal), and **delete or expire the row** so it cannot be guessed.
7. Return `{ ok: true, resendAfterSeconds }` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â identical shape in every branch.

**`OtpService.verify({ phone, purpose, code })` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `{ ok: true } | throws`**
Atomic algorithm (prevents brute force and double use):

```sql
-- A) take one attempt atomically (returns nothing if no valid candidate or attempts exhausted)
UPDATE otp_codes SET attempts = attempts + 1
WHERE id = (SELECT id FROM otp_codes
            WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at > now() AND attempts < $3
            ORDER BY created_at DESC LIMIT 1)
RETURNING id, code_hash;
```

- No row ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `OTP_INVALID` (same code/message for wrong, expired, locked, or non-existent ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no oracle).
- Compare `timingSafeEqualHex(code_hash, computed)`; mismatch ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `OTP_INVALID`. (The attempt increment is already committed because step A is its own statement ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â do **not** wrap A and the compare failure in a rolled-back transaction.)
- Match ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `UPDATE otp_codes SET consumed_at = now() WHERE id=$1 AND consumed_at IS NULL RETURNING id`; require exactly one row (guards against two simultaneous correct submissions).
- Also apply a rate limiter per phone for verify calls (10 per 15 min) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `429`.

**Acceptance (integration):**

- RequestÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢verify happy path with the test outbox.
- Wrong code 5 times ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ even the correct code now fails (`OTP_INVALID`).
- Expired code fails (use a short TTL override in the test).
- Two parallel verifies with the correct code: exactly one succeeds.
- `login` request for an unknown phone returns the same body as a known one and sends nothing.
- Resend inside the cooldown does not create a second row.
- Daily phone/IP caps return 429.
  **Commit:** `feat(api): otp request and verify`

---

### T2.11 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Token and session service

**Depends on:** T2.04, T2.06, T2.08

**Access token (`@nestjs/jwt` HS256 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â D4, R9):** claims `{ sub: userId, role, sid: familyId, iss, aud, iat, exp }`. Verify `iss`, `aud`, `exp`, algorithm pinned to `HS256` (reject `none` and other algs).

**Refresh token:** `randomToken(32)`; DB stores `sha256Hex(token)`. Row: `user_id, token_hash, family_id, client, device_info, ip_address, expires_at = now()+30d`.

**`SessionService`**

- `issue(userId, role, { client, deviceInfo, ip, familyId? })` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `{ accessToken, refreshToken, expiresIn }` (creates a new family unless `familyId` is given for rotation).
- `rotate(refreshToken, ctx)` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â in **one transaction**:
  1. `SELECT ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE`.
  2. Not found ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `401 REFRESH_INVALID`.
  3. Found but `revoked_at IS NOT NULL` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ **reuse detected**: `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id=$f`; write `CacheStore` deny entry `deny:sid:{family}` (TTL = access TTL); insert audit row `auth.refresh_reuse`; throw `401 REFRESH_REUSED`.
  4. Expired ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `401 REFRESH_INVALID`.
  5. Load the user; if not `active` (or `deleted_at` set) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ revoke family, `401 ACCOUNT_UNAVAILABLE`.
  6. Insert the new token (same `family_id`), set old `revoked_at = now()`, `replaced_by = new.id`, `last_used_at = now()`. Return new pair.
- `revokeFamily(familyId)`, `revokeAllForUser(userId)` (also writes `deny:user:{userId}` with TTL = access TTL so existing access tokens die quickly).
- `isDenied(userId, sid)` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ one `CacheStore.mget` of `deny:user:{userId}` and `deny:sid:{sid}`.

**Acceptance (integration):**

- Rotate works; old token fails with `REFRESH_REUSED` and the **new** token also stops working (family revoked).
- `revokeAllForUser` blocks existing access tokens within one request (via deny-list).
- Tampered / wrong-alg / expired JWT rejected.
- Concurrent rotation of the same token: one wins, the other gets `REFRESH_REUSED` (acceptable; documented client behaviour: serialize refresh calls).
  **Commit:** `feat(api): jwt access and rotating refresh tokens`

---

### T2.12 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Mobile auth endpoints (customer and rider)

**Depends on:** T2.10, T2.11

Controller `MobileAuthController` at `/auth`:

| Method & path            | Roles             | Body                                                                                                | Returns                                          |
| ------------------------ | ----------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `POST /auth/otp/request` | public            | `{ phone, purpose: 'signup' / 'login' / 'reset_password', language?: 'en' / 'ne' }`                 | `{ ok, resendAfterSeconds }`                     |
| `POST /auth/otp/verify`  | public            | `{ phone, purpose, code, fullName?, role?: 'customer' / 'rider', preferredLanguage?, deviceInfo? }` | `{ accessToken, refreshToken, expiresIn, user }` |
| `POST /auth/refresh`     | public            | `{ refreshToken }`                                                                                  | `{ accessToken, refreshToken, expiresIn }`       |
| `POST /auth/logout`      | any authenticated | `{ refreshToken?, pushToken? }`                                                                     | `204`                                            |
| `POST /auth/logout-all`  | any authenticated | ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â                                                                                   | `204`                                            |

**Verify flow**

- `purpose=signup`: requires `fullName` (2ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“100 chars, trimmed) and `role ÃƒÂ¢Ã‹â€ Ã‹â€  {customer, rider}`; **never accept `admin`, `store_owner`, `store_staff` here** (`422 VALIDATION_ERROR`). After OTP success, `withTx(newUserId, ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦)`: `INSERT INTO users(id, phone, full_name, role, status, preferred_language, phone_verified_at, last_login_at) VALUES (ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦, 'active', ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦, now(), now())` with an **app-generated UUID** (`crypto.randomUUID()`) used both as the row id and the actor. Race with an existing phone ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ treat as login (catch `PHONE_TAKEN`, load the user).
- `purpose=login`: load by phone with `deleted_at IS NULL`. Not found ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `OTP_INVALID` (do not reveal). `status='suspended'` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `403 ACCOUNT_SUSPENDED`. Role must be `customer` or `rider` for this endpoint; a console role ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `OTP_INVALID`.
- Always `UPDATE users SET last_login_at = now(), failed_login_count = 0 WHERE id = $1` inside `withTx(user.id, ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦)`.
- Then `SessionService.issue(..., client:'mobile')`; write audit `auth.login` (Ãƒâ€šÃ‚Â§7.3).
- `user` object returned: `{ id, role, fullName, phone (masked), preferredLanguage, status }`.
- **Rider note:** a rider can log in before KYC (they need the app to submit KYC). Do not gate on KYC in Phase 2.

**Acceptance (e2e):** full signupÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢logoutÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢loginÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢refresh for customer and rider; signup attempting `role:'admin'` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 422; suspended user blocked; logout invalidates the refresh token; logout-all kills all sessions; responses for existing vs non-existing phones on `/otp/request` are byte-identical in shape.
**Commit:** `feat(api): customer and rider otp auth`

---

### T2.13 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Console auth (admin, store owner, store staff)

**Depends on:** T2.10, T2.11, T2.08

Controller `ConsoleAuthController` at `/auth/console`. Uses **cookies** (D10):

- Cookies: `et_at` (access, httpOnly, secure, `SameSite=Strict`, path `/`), `et_rt` (refresh, httpOnly, secure, `SameSite=Strict`, path `/auth/console`), `et_csrf` (readable, non-httpOnly, random 32 bytes). Unsafe methods (POST/PATCH/PUT/DELETE) on cookie-authenticated routes require header `X-CSRF-Token` equal to the `et_csrf` cookie (`CsrfGuard`). Login/refresh/register endpoints are exempt from CSRF but protected by CORS + SameSite.
- The `JwtAuthGuard` accepts a bearer token **or** the `et_at` cookie.

| Method & path                            | Auth                              | Body                                          | Behaviour                                                                                                                                                                        |
| ---------------------------------------- | --------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/console/register`            | public                            | `{ phone, code, fullName, email?, password }` | Verifies a `signup` OTP for the phone (consume it), validates password policy, creates `store_owner` with `status='active'`, `phone_verified_at=now()`. Returns session cookies. |
| `POST /auth/console/login`               | public                            | `{ identifier, password }` (email or phone)   | See login algorithm below.                                                                                                                                                       |
| `POST /auth/console/login/totp`          | `mfaToken`                        | `{ mfaToken, code?, recoveryCode? }`          | Completes login for MFA users.                                                                                                                                                   |
| `POST /auth/console/totp/enroll/start`   | `enrollToken` or session          | `{ enrollToken? }`                            | Creates/refreshes an unconfirmed `user_mfa` row with a fresh secret (AES-GCM encrypted); returns `{ otpauthUri, secretBase32 }` once.                                            |
| `POST /auth/console/totp/enroll/confirm` | same                              | `{ code }`                                    | Verifies the code; sets `enabled_at`; generates **10 recovery codes** (random, shown once; stored as HMAC hashes); completes login.                                              |
| `POST /auth/console/refresh`             | cookie `et_rt`                    | ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â                             | Rotates; resets cookies.                                                                                                                                                         |
| `POST /auth/console/logout`              | session                           | ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â                             | Revokes the family; clears cookies; `204`.                                                                                                                                       |
| `POST /auth/console/password/reset`      | public                            | `{ phone, code, newPassword }`                | OTP purpose `reset_password`; sets hash; clears lockout; revokes **all** sessions; audit `auth.password_reset`.                                                                  |
| `POST /auth/console/password/change`     | `admin, store_owner, store_staff` | `{ currentPassword, newPassword }`            | Verifies current; sets new; revokes all other sessions.                                                                                                                          |

**Login algorithm (`identifier` + `password`)**

1. Rate limit: per IP (20/15 min) and per identifier (10/15 min).
2. Lookup user by email (`citext`) or normalized phone, `deleted_at IS NULL`, role ÃƒÂ¢Ã‹â€ Ã‹â€  `admin|store_owner|store_staff`.
3. **User not found:** run `verifyDummy()`, return `401 INVALID_CREDENTIALS`.
4. `locked_until > now()` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ return `401 INVALID_CREDENTIALS` (identical; do not reveal the lock) and audit `auth.login_blocked`.
5. `password_hash` NULL or verify fails ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `failed_login_count++`; if `>= 5` set `locked_until = now() + 15 minutes` and reset the counter; audit `auth.login_failed`; return `401 INVALID_CREDENTIALS`.
6. `status='suspended'` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `403 ACCOUNT_SUSPENDED` **only after** a correct password.
7. Role rules:
   - `admin`: MFA mandatory. If no confirmed `user_mfa` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ return `{ mfaEnrollmentRequired: true, enrollToken }` (a 10-minute JWT with `purpose:'mfa_enroll'`); else return `{ mfaRequired: true, mfaToken }` (5-minute JWT, `purpose:'mfa'`). **No session is issued yet.**
   - `store_owner` / `store_staff`: if they enabled MFA, same `mfaRequired` flow; otherwise issue the session.
8. Success: reset `failed_login_count`, set `last_login_at`, issue session cookies, audit `auth.login`.

**TOTP verification:** `otplib` with window Ãƒâ€šÃ‚Â±1 step; reject if the matched step `<= user_mfa.last_used_step` (replay); update `last_used_step`. Recovery code: HMAC compare, mark `used_at`, audit `auth.recovery_code_used`. Rate limit MFA attempts (5 / 5 min per user).

**CLI `apps/api/scripts/create-admin.ts`:** `pnpm --filter @etarkari/api create-admin -- --phone +97798ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ --email ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ --name ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦` prompts for a password (no echo), enforces the password policy, inserts an `admin` (`status='active'`, `phone_verified_at=now()`), uses `MIGRATION_DATABASE_URL` **only for this script**, and refuses to run when `NODE_ENV=production` unless `--confirm-production` is passed. It never prints the password. **Neither the script nor the pnpm alias exists yet ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â create both** (R9).

**Acceptance (e2e):**

- Store owner: register ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ login ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ refresh ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ logout.
- Admin without MFA gets `mfaEnrollmentRequired` and **no cookies**; after enrollment+confirm, cookies are issued; the next login requires TOTP; a replayed TOTP code fails; a recovery code works once.
- 5 wrong passwords ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ locked (still `INVALID_CREDENTIALS`); correct password during lock fails; works after lock expiry (manipulate `locked_until` via the owner connection in the test).
- Unknown identifier and wrong password produce the same status/body and similar timing (assert within a loose bound, e.g. both ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ 50 ms of argon2 work; do not make timing assertions flaky).
- CSRF: a cookie-authenticated POST without `X-CSRF-Token` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 403.
- Password reset revokes existing sessions.
  **Commit:** `feat(api): console auth with lockout and admin totp`

---

### T2.14 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Authorization: guards, decorators, ownership

**Depends on:** T2.11

1. **`JwtAuthGuard` registered globally (`APP_GUARD`).** Deny by default: every route needs auth unless decorated `@Public()`. Steps: extract token (Bearer or `et_at` cookie) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ verify ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `SessionService.isDenied(sub, sid)` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ attach `req.user = { id, role, sid }`.
2. **`RolesGuard` (global, after JwtAuthGuard).** Routes must declare `@Roles(...)` or `@AnyRole()`; a route that is authenticated but declares neither is **forbidden** (`403 FORBIDDEN`) so omissions fail closed.
3. Decorators: `@Public()`, `@Roles('admin', ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦)`, `@AnyRole()`, `@CurrentUser()`.
4. `OwnershipService`:
   - `assertStoreAccess(user, storeId, { ownerOnly?: boolean })` using
   ```sql
   SELECT 1 FROM stores WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL
   UNION ALL
   SELECT 1 FROM store_staff ss JOIN stores s ON s.id = ss.store_id
   WHERE ss.store_id=$1 AND ss.user_id=$2 AND s.deleted_at IS NULL
   ```
   (`admin` always passes; `ownerOnly` skips the staff branch.) Failure ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `403 FORBIDDEN` (use `404 NOT_FOUND` when revealing existence would leak data ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â default to 404 for object lookups by id).
   - `assertSelf(user, ownerUserId)`.
5. Consistency: all ownership failures use one helper so the role-matrix test can rely on 403/404.

**Acceptance:** unit tests for guards with mocked context; e2e: no token ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 401; token with wrong role ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 403; denied sid ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 401; a route with no `@Roles` declaration ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 403 (add a temporary test route in the test module).
**Commit:** `feat(api): global auth guards and ownership service`

---

### T2.15 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Users and addresses

**Depends on:** T2.14

**Users (`/me`)**

- `GET /me` (any role) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `{ id, role, fullName, phone (full, since it is the user's own), email, preferredLanguage, status, phoneVerified }`.
- `PATCH /me` (any role) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `fullName?`, `preferredLanguage?`, `email?` (changing `email` clears `email_verified_at`; map duplicate to `EMAIL_TAKEN`).
- `DELETE /me` (**customer only** in Phase 2) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â **account deletion** (required by app stores):
  1. Block with `409 ACCOUNT_HAS_ACTIVE_ORDERS` if the customer has orders not in a terminal state. **Terminal values are exactly `delivered`, `cancelled`, `rejected`** (Ãƒâ€šÃ‚Â§2.4, verified against the applied enum) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â everything else is live.
  2. In one `withTx(userId)`: `UPDATE users SET status='deleted', deleted_at=now(), full_name='Deleted user', email=NULL, password_hash=NULL, email_verified_at=NULL WHERE id=$1`; soft-delete addresses (`deleted_at=now()`, `is_default=false`, clear `recipient_*`, `landmark`); `DELETE FROM device_tokens WHERE user_id=$1`; revoke all sessions (`SessionService.revokeAllForUser`).
  3. Keep the order history rows (accounting). The partial unique index lets the phone register again.
- `PATCH /admin/users/:id/status` (**admin**) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `{ status: 'active'|'suspended', reason }`: update within `withTx(adminId)`, revoke all sessions when suspending, insert a manual audit row `user.status_change` with `{ reason }`. Cannot change an `admin` to suspended via this endpoint (prevents lockout; use a DB procedure). Cannot target self.

**Addresses (`/me/addresses`, role `customer`)**

- `POST` body: `{ label?, recipientName?, recipientPhone?, addressText, landmark?, district?, municipality?, wardNo?(1..35), tole?, latitude, longitude, isDefault? }`.
  - Validate `latitude ÃƒÂ¢Ã‹â€ Ã‹â€  [26.3, 30.5]`, `longitude ÃƒÂ¢Ã‹â€ Ã‹â€  [80.0, 88.3]` (approximate bounding box of Nepal; keep the constants in one file so a human can adjust).
  - Persist `location = ST_SetSRID(ST_MakePoint($lng,$lat),4326)::geography` (**longitude first**).
  - Max 10 active addresses per user ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `409 ADDRESS_LIMIT_REACHED`.
  - First address becomes default automatically.
- `GET` list (non-deleted, default first); `GET /:id`; `PATCH /:id`; `DELETE /:id` (soft delete; if it was the default, promote the most recently created remaining address).
- **Changing the default must be one transaction:** `UPDATE addresses SET is_default=false WHERE user_id=$1 AND is_default AND deleted_at IS NULL;` then set the new default. (The partial unique index will reject two defaults.)
- Reads return `latitude/longitude` via `ST_Y(location::geometry)` / `ST_X(location::geometry)`.
- Every query includes `user_id = $currentUser AND deleted_at IS NULL`; accessing another user's address returns `404`.

**Acceptance (e2e):** profile get/patch; language change persists; delete-account flow (revokes tokens; same phone can sign up again; old orders untouched ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â insert a delivered order via the owner connection in the test); address CRUD; default switching under concurrency (two parallel "make default" calls leave exactly one default); out-of-Nepal coordinates rejected; cross-user address access ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 404; admin suspend ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ user's next request is 401 within one call.
**Commit:** `feat(api): profile, address book, account deletion, admin suspend`

---

### T2.16 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Device tokens

**Depends on:** T2.14

- `PUT /me/devices` (any role) `{ pushToken, platform }` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ upsert:
  `INSERT INTO device_tokens(user_id, push_token, platform) VALUES ($1,$2,$3) ON CONFLICT (push_token) DO UPDATE SET user_id=EXCLUDED.user_id, platform=EXCLUDED.platform, last_seen_at=now()` (a token that moves to a new user on a shared phone is re-assigned).
- `DELETE /me/devices` `{ pushToken }` removes only the caller's own token.
- `POST /auth/logout` with `pushToken` removes it.
- Validate token length (ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¤ 4096) and platform enum.

**Acceptance:** upsert idempotency; token reassigned to a second user; delete of someone else's token affects 0 rows and returns 204/404 consistently.
**Commit:** `feat(api): device token registration`

---

### T2.17 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Background job runner (BullMQ when Redis is present, timer fallback otherwise)

**Depends on:** T2.06

1. **Choose the job runner (D9, R6).** With Redis present, BullMQ on queue `maintenance` is fine. **With no
   Redis (the current state), BullMQ cannot run** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the module must fall back to an in-process `setInterval`
   scheduler that calls the same job functions, so the code path exists today and switches over unchanged.
   Processors run only when `RUN_JOBS=true`.
2. Register repeatable jobs with fixed `jobId`s (idempotent across restarts):
   - `otp-cleanup` daily: `DELETE FROM otp_codes WHERE created_at < now() - interval '1 day'`.
   - `refresh-cleanup` daily: `DELETE FROM refresh_tokens WHERE expires_at < now() - interval '7 days'`.
   - `drift-check` every 15 min: `SELECT count(*) FROM v_inventory_drift`; log `error` (and increment a Sentry/metric hook placeholder) when > 0.
3. Every job logs start, rows affected, duration; failure logs at `error`.
4. **Partition jobs stay out of the API ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â verified, do not re-litigate.** `ensure_rlh_partition()` and
   `drop_old_rlh_partitions()` in `0001_baseline.sql` are plain `LANGUAGE plpgsql` with **no `SECURITY DEFINER`**,
   so calling them as `app_backend` would fail. Add `docs/ops-jobs.md` recording that these two run monthly via
   an ops cron using the **owner role**, with the exact calls
   (`SELECT ensure_rlh_partition((now() + interval '1 month')::date);`,
   `SELECT drop_old_rlh_partitions(3);`). Do not grant DDL to `app_backend` to work around this.
5. Phase-5 jobs (licence expiry, stale offer expiry) are **out of scope** here; leave a documented extension point.

**Acceptance:** integration test enqueues each job manually and asserts the SQL effect; `RUN_JOBS=false` does not start processors.
**Commit:** `feat(api): job runner and maintenance jobs`

---

### T2.18 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Audit events and the role-matrix test

**Depends on:** T2.12ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“T2.16

**Auth audit events (`AuditService.record(action, { actor?, entityType, entityId?, data?, ip })`)** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, old_data, new_data, ip_address)`. Never include secrets/codes. Actions: `auth.login`, `auth.login_failed`, `auth.login_blocked`, `auth.logout_all`, `auth.refresh_reuse`, `auth.password_reset`, `auth.password_change`, `auth.recovery_code_used`, `auth.mfa_enrolled`, `user.status_change`, `user.delete_account`. `ip_address` is `inet`. Failures to write audit must **not** break the request but must be logged at `error`.

ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â **Why the INSERT is allowed:** migration `0002` revokes only `UPDATE, DELETE` on `audit_logs`, so
`app_backend` deliberately keeps `INSERT` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the trail is append-only, not write-only. Do **not** "tighten"
`audit_logs` to `SELECT`-only in `0003`; that would break every audit write. If a future migration wants audit
writes to go through a `SECURITY DEFINER` function instead, that is a deliberate design change and needs its
own ADR plus an update to hardening checks H6/H7.

**Role-matrix test (`test/role-matrix.e2e-spec.ts`)** ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the safety net against broken access control:

1. Load `apps/api/openapi.json` (generated fresh in the test).
2. For each operation read `x-roles` (`public | any | [roles]`). Fail the test if any operation lacks `x-roles`.
3. Create one user per role and mint valid access tokens through the real login path (or a test helper that signs tokens identically).
4. For each non-public operation: call with **no token** ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ expect `401`; call with every role **not** in `x-roles` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ expect `403` (or `404` for id-scoped routes using the hide-existence policy). Request bodies may be empty because guards run before validation pipes.
5. Public operations are listed explicitly in an allowlist inside the test; adding a new public route without updating the allowlist fails the test.

**Audit-actor test:** after any `users.status` change through the API, the DB `audit_logs` row has the acting user's id (never null).

**Acceptance:** role matrix green; audit-actor test green.
**Commit:** `test(api): role matrix and audit coverage`

---

### T2.19 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Typed client and shared contracts

**Depends on:** T2.07, T2.18

1. Generate TypeScript types/client from `openapi.json` into `packages/shared/src/api-types` as `generated.ts` (R10) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `openapi-typescript` for types plus a thin `fetch` wrapper, or `orval` if the repo standardizes on it later. **`openapi-typescript` is not installed yet; add it as a devDependency of `packages/shared`.**
2. Export the error code constants and dictionaries; add a script `pnpm shared:check-i18n` that fails if any error code lacks an `en` or `ne` string.
3. CI: regenerate and fail on a dirty git diff (contract drift check).

**Acceptance:** `pnpm build` passes for `packages/shared`; `apps/admin` and `apps/mobile` still typecheck.
**Commit:** `feat(shared): generated api client and error dictionaries`

---

### T2.20 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Documentation and final verification

**Depends on:** all previous

1. `apps/api/README.md`: how to run, env table, auth flows (sequence diagrams as Mermaid), rate-limit table, error-code table, how to create an admin, how to run tests.
2. `docs/decisions/` short ADRs: D1ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“D12.
3. Run the full matrix (Ãƒâ€šÃ‚Â§9) and attach output to the PR.

**Commit:** `docs(api): phase 2 documentation`

---

## 7. Reference details

### 7.1 Endpoint inventory

| Method & path                                                                         | Roles                           | Notes          |
| ------------------------------------------------------------------------------------- | ------------------------------- | -------------- |
| `GET /health`, `GET /ready`                                                           | public                          |                |
| `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/refresh`               | public                          | customer/rider |
| `POST /auth/logout`, `POST /auth/logout-all`                                          | any                             |                |
| `POST /auth/console/register`, `/login`, `/login/totp`, `/refresh`, `/password/reset` | public                          | cookies        |
| `POST /auth/console/totp/enroll/start`, `/enroll/confirm`                             | enroll token or session         |                |
| `POST /auth/console/logout`, `/password/change`                                       | admin, store_owner, store_staff |                |
| `GET/PATCH /me`                                                                       | any                             |                |
| `DELETE /me`                                                                          | customer                        |                |
| `PUT/DELETE /me/devices`                                                              | any                             |                |
| `GET/POST /me/addresses`, `GET/PATCH/DELETE /me/addresses/:id`                        | customer                        |                |
| `PATCH /admin/users/:id/status`                                                       | admin                           |                |

### 7.2 Cache key conventions (same keys in both adapters; every key has a TTL)

`otp:cd:{phone}` Ãƒâ€šÃ‚Â· `otp:phone:{phone}:{YYYY-MM-DD}` Ãƒâ€šÃ‚Â· `otp:ip:{ip}:{YYYY-MM-DD}` Ãƒâ€šÃ‚Â· `otp:verify:{phone}` Ãƒâ€šÃ‚Â· `login:ip:{ip}` Ãƒâ€šÃ‚Â· `login:id:{sha256(identifier)}` Ãƒâ€šÃ‚Â· `mfa:{userId}` Ãƒâ€šÃ‚Â· `sms:budget:{YYYY-MM-DD}` Ãƒâ€šÃ‚Â· `deny:user:{userId}` Ãƒâ€šÃ‚Â· `deny:sid:{familyId}` Ãƒâ€šÃ‚Â· `rl:ip:{ip}` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the Redis adapter prefixes them with `REDIS_KEY_PREFIX` (default `etarkari:`), unless `REDIS_KEY_PREFIX=''`.

### 7.3 Audit action catalog

See T2.18. Entity types: `user`, `session`. `entity_id` = user id where known; `old_data`/`new_data` contain no secrets.

### 7.4 Cookie and CSRF summary

Access `et_at` (httpOnly, Secure, SameSite=Strict) Ãƒâ€šÃ‚Â· Refresh `et_rt` (httpOnly, Secure, SameSite=Strict, path `/auth/console`) Ãƒâ€šÃ‚Â· CSRF `et_csrf` (readable) with header `X-CSRF-Token` on unsafe methods.

### 7.5 Rate limits (defaults; all configurable)

| Route                                    | Key                                     | Limit                                     |
| ---------------------------------------- | --------------------------------------- | ----------------------------------------- |
| Global                                   | IP                                      | 120 / min                                 |
| `/auth/otp/request`                      | phone cooldown / phone daily / IP daily | 1 per 60 s / 10 / 30                      |
| `/auth/otp/verify`                       | phone                                   | 10 / 15 min (+ 5 attempts per code in DB) |
| `/auth/console/login`                    | IP / identifier                         | 20 / 15 min Ãƒâ€šÃ‚Â· 10 / 15 min         |
| `/auth/console/login/totp`               | user                                    | 5 / 5 min                                 |
| `/auth/refresh`, `/auth/console/refresh` | IP                                      | 60 / min                                  |
| `/auth/console/password/reset`           | phone                                   | 5 / hour                                  |

---

## 8. Error code catalog ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â **must use the existing `packages/shared` vocabulary (R7)**

`packages/shared/src/constants/index.ts` already defines `ERROR_CODES` (29 codes) and
**`API_ERROR_STATUS`** (that is the real name ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â there is no `ERROR_HTTP_STATUS`), and `en.json`/`ne.json`
already contain an `errors.*` string for every one. **Additions are fine; renames are breaking.** The draft
invented a parallel vocabulary (`VALIDATION_FAILED`, `UNAUTHENTICATED`, `PHONE_ALREADY_REGISTERED`, ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦). Those
must be mapped onto the existing names:

ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â **`VALIDATION_ERROR` is 422 in `API_ERROR_STATUS`, not 400.** Do not "fix" it to 400 in one place and
leave 422 in the other ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the shared map is the single source of truth and clients already read it. Plan and
document 422 for validation failures; reserve 400 for syntactically unparseable bodies.

| Draft code                           | Existing code to use                 | HTTP    | When                                                             |
| ------------------------------------ | ------------------------------------ | ------- | ---------------------------------------------------------------- |
| `VALIDATION_FAILED`                  | `VALIDATION_ERROR`                   | **422** | DTO or phone/format failures                                     |
| `UNAUTHENTICATED`                    | `UNAUTHORIZED`                       | 401     | missing/invalid/expired token                                    |
| `PHONE_ALREADY_REGISTERED`           | `PHONE_TAKEN`                        | 409     | unique violation on `uq_users_phone`                             |
| `EMAIL_ALREADY_REGISTERED`           | `EMAIL_TAKEN`                        | 409     | unique violation on `uq_users_email`                             |
| `OTP_INVALID` (locked branch)        | `OTP_LOCKED`                         | 429     | attempts exhausted for the phone (already in `API_ERROR_STATUS`) |
| `OTP_INVALID`                        | `OTP_INVALID`                        | 401     | wrong/expired/unknown OTP                                        |
| `INVALID_CREDENTIALS`                | `INVALID_CREDENTIALS`                | 401     | console login failures, including lockout                        |
| `REFRESH_INVALID` / `REFRESH_REUSED` | `REFRESH_INVALID` / `REFRESH_REUSED` | 401     | rotation failures                                                |
| `ACCOUNT_UNAVAILABLE`                | `ACCOUNT_UNAVAILABLE`                | 401     | user deleted/inactive during refresh                             |
| `ACCOUNT_SUSPENDED`                  | `ACCOUNT_SUSPENDED`                  | 403     | suspended after correct credentials                              |
| `MFA_REQUIRED` / `MFA_INVALID`       | `MFA_REQUIRED` / `MFA_INVALID`       | 401     | TOTP/recovery issues                                             |
| `FORBIDDEN`                          | `FORBIDDEN`                          | 403     | role or ownership failure                                        |
| `CSRF_INVALID`                       | `CSRF_INVALID`                       | 403     | cookie auth without matching header                              |
| `NOT_FOUND`                          | `NOT_FOUND`                          | 404     | object lookup (also used to hide existence)                      |
| `ACCOUNT_HAS_ACTIVE_ORDERS`          | `ACCOUNT_HAS_ACTIVE_ORDERS`          | 409     | delete-account blocked                                           |
| `ADDRESS_LIMIT_REACHED`              | `ADDRESS_LIMIT_REACHED`              | 409     | > 10 addresses                                                   |
| `ROLE_IMMUTABLE` / `ROLE_MISMATCH`   | `ROLE_IMMUTABLE` / `ROLE_MISMATCH`   | 409     | DB trigger violations                                            |
| `RATE_LIMITED`                       | `RATE_LIMITED`                       | 429     | with `Retry-After`                                               |
| `DB_TIMEOUT`                         | `DB_TIMEOUT`                         | 503     | statement timeout                                                |
| `NOT_IMPLEMENTED`                    | `NOT_IMPLEMENTED`                    | 501     | stub providers                                                   |
| `INTERNAL_ERROR`                     | `INTERNAL_ERROR`                     | 500     | everything else                                                  |

**Codes already present (do not add, only map):** `INTERNAL_ERROR`, `VALIDATION_ERROR`, `UNAUTHORIZED`,
`FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `ACCOUNT_SUSPENDED`, `OTP_LOCKED`, `EMAIL_TAKEN`, `PHONE_TAKEN`,
plus the order/cart/payment/KYC codes Phase 3+ will use.

**New codes to ADD to `ERROR_CODES` + `API_ERROR_STATUS` + `en.json` + `ne.json`:** `INVALID_CREDENTIALS`,
`OTP_INVALID`, `REFRESH_INVALID`, `REFRESH_REUSED`, `ACCOUNT_UNAVAILABLE`, `MFA_REQUIRED`, `MFA_INVALID`,
`CSRF_INVALID`, `ACCOUNT_HAS_ACTIVE_ORDERS`, `ADDRESS_LIMIT_REACHED`, `ADDRESS_DEFAULT_CONFLICT`,
`ROLE_IMMUTABLE`, `ROLE_MISMATCH`, `RELATED_RECORD_NOT_FOUND`, `DB_TIMEOUT`, `NOT_IMPLEMENTED`.

Note the existing `errors.*` dictionary is already keyed by the **existing** name set, so nothing already
translated is lost ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â you are only adding.

**Important:** the response `messageKey` is `errors.<CODE>`, and **`API_ERROR_STATUS`** in `shared` is the
single source of truth for the status. The API must not hardcode a status per code, and the new codes must be
added to `API_ERROR_STATUS` or TypeScript's `Record<ErrorCode, number>` will fail to compile ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â which is the
intended safety net.

---

## 9. Test matrix and final verification

**Test infrastructure (R4, R5, R6)**

- **No Docker.** PostgreSQL 18.6 + PostGIS 3.6.2 run as a local Windows service. Redis runs in WSL2 Ubuntu
  (reboot required before it is reachable; see R6).
- **Test database:** `etarkari_test`, created and dropped by `scripts/db.mjs`:
  `pnpm db:test-create` (owner role, runs migrations, leaves an empty schema) and `pnpm db:test-drop`.
  The e2e suite reads `TEST_DATABASE_URL` (as `app_backend`) and `TEST_MIGRATION_DATABASE_URL` (owner) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
  never the dev URL, so a stray test run cannot destroy seed data you are looking at.
- **Vitest, not Jest.** `apps/api` already has `vitest.config.ts`. Add a second config
  (`vitest.e2e.config.ts`, `include: ['test/**/*.e2e-spec.ts']`, sequential, `testTimeout` raised) and a
  `test:e2e` script. Supertest drives the Nest app instance via `app.getHttpServer()`.
- **Redis in tests:** when `REDIS_URL` is set the suite uses it with the `REDIS_KEY_PREFIX` and flushes that
  prefix between specs; otherwise it uses the memory adapter (D9). The **same** rate-limit/cache suite must pass
  on both, so a test that silently depends on Redis internals fails loudly.
- Test helpers use the owner connection (`TEST_MIGRATION_DATABASE_URL`) to truncate tables between specs and
  to arrange states the API cannot create: set `password_hash`, insert a delivered order, expire an OTP.
- Helpers: `createUser(role)`, `login(role)`, `testOutbox.lastOtp(phone)`, `freezeTime` where needed.
  **Seeded users have no `password_hash`** (Ãƒâ€šÃ‚Â§2.4) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `login('store_owner')` must set one first.

**Mandatory test groups**

| Group           | Cases                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| Config          | missing vars, production safety rules                                                                |
| OTP             | happy path, brute force, expiry, parallel verify, cooldown, caps, anti-enumeration                   |
| Tokens          | rotation, reuse detection, family revoke, tampered/alg-none/expired JWT, deny-list                   |
| Cache           | both adapters pass the same suite; memory adapter refuses production                                 |
| Mobile auth     | signup/login/logout/logout-all, forbidden role signup, suspended user                                |
| Console auth    | register, login, lockout, timing parity, CSRF, MFA enroll/replay/recovery, password reset/change     |
| RBAC            | role matrix, missing `@Roles`, ownership 403/404                                                     |
| Users/addresses | CRUD, default switching concurrency, Nepal bounds, cross-user 404, account deletion, re-registration |
| Audit           | actor never null on user changes; auth events recorded without secrets                               |
| Logging         | redaction proof                                                                                      |
| DB              | error mapping, `withTx` actor, retry policy, role immutability                                       |

**Final commands (all must succeed)**

```powershell
pnpm install --frozen-lockfile
pnpm db:verify                                             # rebuild + 135 SQL + 11 hardening + 9 concurrency
pnpm db:test-create && pnpm --filter @etarkari/api test:e2e && pnpm db:test-drop
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @etarkari/api openapi:export                 # then git diff --exit-code apps/api/openapi.json
pnpm shared:check-i18n
```

**Note:** `pnpm db:verify` is destructive (it rebuilds the dev database). That is intended for pre-PR runs.

**Manual smoke (curl or REST client):** request OTP (dev code) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ verify (signup customer) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `GET /me` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
add address ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ refresh ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ logout; create admin via CLI ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ console login ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ enroll TOTP ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ login with TOTP ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
suspend the customer ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ customer's next call is 401.

**Hook caveat (this machine only):** Git for Windows cannot fork while Bitdefender's Advanced Threat Defense
is active (`0xC0000142`). `git commit --no-verify` does **not** help ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â it still runs `prepare-commit-msg`.
Until the Bitdefender exclusion is added (`docs/runbooks/local-database.md` Ãƒâ€šÃ‚Â§6), run
`pnpm exec lint-staged` and `pnpm exec commitlint --edit <msgfile>` by hand and commit with
`git -c core.hooksPath=.git/no-hooks commit`. CI runs the hooks regardless.

---

## 10. STOP-AND-ASK conditions

Stop and write a short note (what you found, options, your recommendation) instead of continuing when:

1. The SQL suite does not show 0 failures at T2.00, or `app_backend` is missing/over-privileged.
2. A required query fails with `permission denied` as `app_backend`.
3. The migration tool's conventions differ from what T2.01 assumes in a way that changes how files must be written.
4. `seed_demo.sql` contradicts this spec (e.g. users without phone numbers matching `PHONE_ALLOWED_REGEX`).
5. A decision in Ãƒâ€šÃ‚Â§3 would need to change (library incompatibility, security concern).
6. You are tempted to add a table, column, or trigger beyond T2.01, or to change anything in `0001`/`0002`.
7. SMS vendor details, TOTP issuer branding, Nepali wording, password policy specifics, or bounding-box coordinates need a business decision.
8. Any step would require logging, returning, or storing a secret in plaintext.
9. **A task appears impossible without Redis and you are about to make a test depend on Redis only.** The
   memory adapter must stay a first-class path until WSL2 is serving Redis; say so instead of silently
   requiring it.

---

## 11. Open items for the human owner (not for the agent to decide)

- **SMS vendor** (Sparrow SMS, Aakash SMS, or other): account, sender id, endpoint, pricing, delivery reports. The agent implements only the interface and a console provider.
- **Nepali copy review:** OTP message and all `errors.*` strings.
- **Production hosting decisions:** Redis (managed vs self-hosted, and when the dev machine gets it via WSL2), who runs the partition/DDL jobs with the owner role.
- **Admin bootstrap:** who creates the first admin and how the TOTP device is handed over.
- **Retention policy:** how long `otp_codes`, `refresh_tokens`, and `audit_logs` are kept (defaults above: 1 day, 7 days after expiry, indefinite).
- **Account-deletion policy** for riders and store owners (Phase 2 only supports customers).

---

## 12. Definition of done for Phase 2

- [ ] Migration `0003` applied; SQL tests (including new ones) green; hardening check 14/14
- [ ] Config validation blocks unsafe production settings
- [ ] Login works for all five roles (customer/rider by OTP; store_owner/store_staff/admin by password, admin with mandatory TOTP)
- [ ] Refresh rotation with reuse detection; logout and logout-all effective immediately via deny-list
- [ ] OTP: cooldown, per-phone/IP caps, SMS budget guard, brute-force lock, anti-enumeration verified
- [ ] Role-matrix test green over every route; routes missing `x-roles` fail the build
- [ ] Every write goes through `withTx` and audit rows carry the actor
- [ ] No secrets or phone numbers (unmasked) in logs ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â proven by test
- [ ] Profile, address book, device tokens, account deletion, admin suspend implemented
- [ ] Job runner active with OTP/refresh cleanup and drift check
- [ ] OpenAPI exported; typed client and error dictionaries in `packages/shared`; CI drift check on
- [ ] README and ADRs written; final verification commands all pass
