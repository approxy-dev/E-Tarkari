# Phase 2 preflight notes (T2.00)

Recorded at the start of Phase 2, before any Phase 2 code was written.
Everything below was **checked against the running system**, not copied from the spec.
Spec: [`docs/PHASE2_AGENT_SPEC.md`](./PHASE2_AGENT_SPEC.md) (synced at commit `baf8fe5`).

Date: 2026-12-13
Branch: `main`
Base commit: `baf8fe5`

---

## 1. Toolchain

| Thing  | Expected            | Actual                                                           |
| ------ | ------------------- | ---------------------------------------------------------------- |
| Node   | `.nvmrc` = 26       | **v26.4.0** ✅                                                   |
| pnpm   | `packageManager`    | **9.12.0** ✅                                                    |
| Docker | not required        | **not installed** — and not needed (see §3)                      |
| WSL2   | optional Redis host | installed but **cannot start**: `Microsoft-Hyper-V-All` disabled |

## 2. Database

`pnpm db:status`:

```
app_backend | etarkari | postgis 3.6.2
migrations applied: 2
public tables: 58
```

Extensions confirmed by query: `postgis 3.6.2`, `citext 1.8`, `pg_trgm 1.6`, `plpgsql 1.0`.

Roles confirmed by query:

| Role             | `rolsuper` | `rolcreatedb` | `rolcanlogin` |
| ---------------- | ---------- | ------------- | ------------- |
| `app_backend`    | false      | **false**     | true          |
| `etarkari_owner` | false      | **false**     | true          |

**Consequence:** neither role can `CREATE DATABASE`, and neither can `SET ROLE`. So:

- creating `etarkari_test` (T2.00 step 5) needs the **superuser** connection (`postgres`);
- the hardening check needs the **superuser**, because it does `SET ROLE app_backend`.

`pnpm db:verify` (full rebuild):

```
135 passed, 0 failed, 135 total
hardening: 11 checks passed
concurrency: 9 checks passed
```

`pnpm --filter @etarkari/api test` → **12 passed** (2 files).

## 3. No Docker, and Redis is not reachable yet

- PostgreSQL 18.6 + PostGIS 3.6.2 run as a local Windows service. Nothing needs Docker.
- Redis was the plan for rate limits, cooldowns and deny-lists. WSL2 is installed but will not start:
  `Microsoft-Hyper-V-All` is disabled and the hypervisor was not launching. `bcdedit /set
hypervisorlaunchtype auto` has been run **and needs a reboot** to take effect.
- Until that reboot happens, the cache layer uses the in-process `MemoryCacheStore`. It is
  per-process, so it is correct for one dev instance and for tests, and **wrong** for multi-instance
  production — which is why the config module must refuse `NODE_ENV=production` without `REDIS_URL`.

## 4. Seeded users — and the fact that the seed ships no passwords

Query of `users` immediately after `pnpm db:reset` (migrate + seed only):

| Role        | id suffix | phone            | status                 | notes                           |
| ----------- | --------- | ---------------- | ---------------------- | ------------------------------- |
| admin       | `.0001`   | `+9779800000001` | `active`               | **no `password_hash`**          |
| store_owner | `.0002`   | `+9779800000002` | `active`               | **no `password_hash`**          |
| store_owner | `.0003`   | `+9779800000003` | `active`               | **no `password_hash`**          |
| customer    | `.0011`   | `+9779810000011` | `active`               | `ne`                            |
| customer    | `.0012`   | `+9779810000012` | `active`               | `en`                            |
| customer    | `.0013`   | `+9779810000013` | `active`               | `ne`                            |
| customer    | `.0014`   | `+9779810000014` | **`suspended`**        | negative auth case              |
| customer    | `.0031`   | `+9779899999999` | `deleted`              | soft-deleted (`deleted_at` set) |
| customer    | `.0032`   | `+9779899999999` | `pending_verification` | **same phone as `.0031`**       |
| rider       | `.0021`   | `+9779820000021` | `active`               | KYC approved                    |
| rider       | `.0022`   | `+9779820000022` | `active`               | KYC approved                    |
| rider       | `.0023`   | `+9779820000023` | `active`               | KYC **pending**                 |

`SELECT count(password_hash) FROM users` = **0 for every role**.
So console login for `admin` / `store_owner` is impossible until a test or the `create-admin` CLI
sets a hash. e2e helpers must set it through the **owner** connection.

The `.0031`/`.0032` pair is real seed data, not something to invent: it proves `uq_users_phone` is
partial (`WHERE deleted_at IS NULL`), i.e. a deleted user's phone can register again. It is the
account-deletion fixture.

## 5. `pnpm db:verify` mutates the dev database (important)

`db/tests/sql_tests_v5.sql` is not transactional; its own header says _"it writes test orders/payouts
into the DB. Run on a scratch database"_. Proven by observation:

| After `pnpm db:reset` (seed only)                 | After `pnpm db:verify` (runs tests)                 |
| ------------------------------------------------- | --------------------------------------------------- |
| rider `.0023` `kyc_status='pending'`              | rider `.0023` `kyc_status='approved'`               |
| store `.1002` `status='approved'`, `is_open=true` | store `.1002` `status='suspended'`, `is_open=false` |

Consequences:

1. A post-`db:verify` dev DB is **not** a clean seed baseline. Re-run `pnpm db:reset` before relying on
   seed state, or build the state explicitly inside the test.
2. This is the concrete reason the e2e suite must run against a separate `etarkari_test` database.
3. Do not wrap `sql_tests_v5.sql` in a transaction to "fix" it — it asserts plain `UPDATE` behaviour
   across many statements and a rollback would weaken the suite. Keep it on a scratch database.

## 6. Migration mechanics (read from `scripts/db.mjs`)

- Files are `db/migrations/000N_name.sql`, applied **in filename order, forward-only**.
- Each file runs via `psql -1 -f`, i.e. already inside a transaction. **Do not add `BEGIN;`/`COMMIT;`**
  to new migrations (`0001` has them from its origin, `0002` does not — follow `0002`).
- Applied versions are recorded in `schema_migrations(version, checksum)`.
- **The stored checksum is never verified on later runs**, so editing an applied migration silently
  succeeds locally and only surfaces as drift. Treat applied files as immutable.
- `db:test` runs **exactly** `db/tests/sql_tests_v5.sql` — it does not glob. Phase 2 must change the
  runner to pick up additional `*.test.sql` files without dropping the existing 135 assertions.
- No `db/schema.sql` dump exists. Do not create one.
- Seed is **not idempotent**; `db:reset`/`db:verify` rebuild from scratch and refuse only on
  `NODE_ENV=production` for seeding.

## 7. Privilege model (the part most likely to be gotten wrong)

`db:up` runs:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE etarkari_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_backend;
```

So **every table a new migration creates already has full CRUD for `app_backend`**. Adding a `GRANT`
in `0003` is a no-op; the security work is the `REVOKE`. `0002_least_privilege.sql` revoked:

- `UPDATE, DELETE` on `audit_logs`, `inventory_movements`, `order_status_history`, `wallet_transactions`
- `INSERT, UPDATE, DELETE` on `inventory` and `wallets`
- `DELETE` on `rider_earnings`, `rider_payouts`, `store_payouts`, `store_payout_items`

`app_backend` therefore **keeps `INSERT` on `audit_logs`** — append-only, deliberately. Do not
"tighten" that in `0003`; it would break `AuditService` and hardening checks H6/H7.

## 8. Other verified schema facts

- Terminal `order_status` values for the delete-account block: **`delivered`, `cancelled`, `rejected`**
  (the full enum is `pending, accepted, rejected, preparing, ready_for_pickup, rider_assigned,
picked_up, delivered, cancelled`).
- `account_status` = `pending_verification, active, suspended, deleted`. "Deleted" is a status value as
  well as `deleted_at`, so account deletion must set **both**.
- `otp_codes.attempts` has `CHECK (attempts <= 10)`; stop before incrementing past it or the UPDATE
  raises `23514` instead of returning no row.
- `users.phone` CHECK is `^\+?[0-9]{7,15}$` (permissive). `PHONE_ALLOWED_REGEX` is the app-side gate and
  must stay a subset of it.
- `ensure_rlh_partition()` and `drop_old_rlh_partitions()` are **not** `SECURITY DEFINER`, so the API
  (as `app_backend`) cannot call them. Partition maintenance stays on an ops cron with the owner role.
- `audit_row_change()` reads `current_setting('app.user_id', true)`, and on `users` fires only for
  `status`, `phone`, `deleted_at`. Therefore every write transaction must `set_config('app.user_id', …)`
  first, or audit rows lose their actor.
- `users_role_immutable()` raises `user role cannot be changed` on `UPDATE users SET role`.
- `store_staff.role` is `manager`/`staff` — the role **within the store**, unrelated to `users.role`.

## 9. Gates that must stay green

After every Phase 2 task:

```
pnpm lint && pnpm typecheck && pnpm --filter @etarkari/api test
pnpm db:verify          # 135 SQL + 11 hardening + 9 concurrency, after 0003: more SQL assertions
```

`pnpm check` runs lint + typecheck + test across the workspace.

## 10. Open decision carried into Phase 2

Redis is **not running** until the machine is rebooted. Everything Redis-shaped (rate limiter,
cooldowns, deny-lists, SMS budget, BullMQ) is therefore built behind the `CacheStore` port with a
working in-memory adapter, so the phase is fully testable now and switches to real Redis when
`REDIS_URL` is set. No task may make a test pass only when Redis is present.

---

## 11. Findings from T2.06 (security middleware, cache, rate limiting)

Written after the task was implemented and the behaviour was measured, not planned.

### 11.1 A Nest guard cannot enforce a global limit — the coarse limit is middleware

The first implementation put the 120 req/min limit in a global `APP_GUARD`. A guard only runs once a
request has **matched a route**, so the limit was enforced for known endpoints and skipped entirely for
everything else. Measured on a real boot:

```
130 requests to /api/v1/definitely-not-a-route  ->  130 x 404, 0 x 429
```

That is a usable bypass: an attacker does not need a valid path to consume the process's capacity, and
the cheapest flood is the one that also fills the error log. The coarse limit now runs as Express
middleware mounted before the router (`common/middleware/global-rate-limit.middleware.ts`), which counts
every request that reaches the process. Re-measured:

```
130 requests to /api/v1/definitely-not-a-route  ->  120 x 404, 10 x 429
```

The per-route limits stay on the guard (`@RateLimit`), because they need route metadata and, for the
`user` and `phone` keys, the resolved identity and the parsed body.

### 11.2 `@SkipRateLimit` is route metadata, so it does not exempt the coarse limit

This is a consequence of 11.1 and is worth knowing before someone relies on the flag. A skipped route
still spends the shared per-IP window. The only absolute exemptions are the path-based ones passed to
the middleware: `/health` and `/ready`. That is deliberate — an orchestrator that reads a 429 from a
readiness probe as "unready" would pull every instance out of rotation at once.

### 11.3 Global and route limits must not share a counter

Both default to keying on the client IP. Without a scope, a 2-per-minute endpoint would consume the
global 120-per-minute allowance and be blocked by the _route_ limit at 46 requests instead of at 2, and
the global limiter would trip far too early on busy clients. The keys are therefore `rl:global:ip:{ip}`
and `rl:route:ip:{ip}`. Asserted in `rate-limit.guard.test.ts`.

### 11.4 `TRUST_PROXY_HOPS` is what stops a rotating `X-Forwarded-For` from defeating the limiter

`clientIp` never reads `X-Forwarded-For` itself; it defers to Express, so the behaviour is decided by
one `app.set('trust proxy', n)` call. Measured with the default `TRUST_PROXY_HOPS=0` and a different
spoofed address on every request:

```
125 requests, each with a distinct X-Forwarded-For  ->  120 x 404, 5 x 429
```

i.e. the header was ignored. `ip.trust-proxy.test.ts` pins both directions: with trust off the header
is ignored, and with one trusted hop only the proxy-appended (rightmost) address is used, so a
client-prepended value changes nothing.

### 11.5 The Redis adapter is contract-tested, but skipped on this machine

`cache/cache-store.contract.test.ts` runs one set of assertions against every adapter. The memory half
always runs (16 tests). The Redis half skips with a single warning while no server is reachable, so a
suite that cannot connect still has value. After the reboot — or in CI with a Redis service — it runs
and is the only thing that verifies the `INCR`+`PEXPIRE` Lua script, the atomicity of 100 concurrent
increments, and that a non-extending window really does not move.

Set `TEST_REDIS_URL` to point the suite at a non-default server.

### 11.6 Helmet in development deliberately omits HSTS and relaxes CSP for `/docs`

Verified headers on a dev boot: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`,
`X-Frame-Options`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy`,
`Cross-Origin-Resource-Policy`, `Origin-Agent-Cluster`; **no** `X-Powered-By`, **no**
`Strict-Transport-Security` (plaintext dev origin), **no** `Access-Control-Allow-Credentials` on the
web-store origin.

### 11.7 `import type` on an injected class broke DI again, and the module-graph test caught it

`db.service.ts` had `import { type AppConfig } ...`, which erases the value and leaves `Function` in the
design-time metadata, so Nest could not resolve index 0. Reintroduced by a later edit and caught by
`test/module-graph.test.ts`, whose whole purpose is exactly this. The import is now a value import with
a comment saying why, and `consistent-type-imports` stays off for `apps/api`.

### 11.8 Test counts at the end of T2.06

```
@etarkari/shared   44 passed
@etarkari/api     210 passed, 19 skipped (the Redis adapter contract)
```
