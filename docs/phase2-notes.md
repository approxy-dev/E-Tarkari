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
