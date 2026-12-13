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

---

## 12. Findings from T2.07 (OpenAPI, health, readiness)

Written after the task was implemented and the behaviour was measured.

### 12.1 The document is generated from the Zod schemas, and `@ApiProperty` is never used

ADR 0005. `@asteasolutions/zod-to-openapi` converts the same `z.object(...)` that validates a
request into the OpenAPI schema. The alternative — `@nestjs/swagger` decorators on DTO classes —
would mean two representations of one contract, and the second one is the one that goes stale
because nothing validates against it.

Covered schemas are registered by name (`registry.register("ErrorEnvelope", schema)`) so the
generator emits one definition under `components/schemas` and every use site is a `$ref`. Inlining
per route would make a generated client produce a structurally identical but nominally distinct
error type per endpoint.

`extendZodWithOpenApi(z)` is called exactly once, in `src/openapi/registry.ts`, and every schema
module imports `z` from there. Calling it twice patches the same prototype twice; importing a
second `zod` instance would make `.openapi()` undefined at runtime with no type error.

### 12.2 One registry, with a one-shot registration flag

Measured: calling `registerPath` twice on the same registry appends a second definition, and the
generated document is still identical (later duplicates win). So a test that builds the document
then the export script in the same process would silently accumulate definitions — the output looks
right and the input has grown. `build.ts` keeps a `pathsRegistered` flag; the document is
reproducible byte for byte, which is what makes `git diff --exit-code` in CI meaningful.

### 12.3 Reading routes from the Nest graph needs property descriptors

`collectRoutes()` walks `ModulesContainer` and reads `PATH_METADATA` / `METHOD_METADATA`. The first
draft did `for (const name of Object.getOwnPropertyNames(proto)) { Reflect.getMetadata(..., proto[name]) }`
and crashed on `HealthController`: `uptimeSeconds` is a **getter**, so `proto[name]` invokes it on
the prototype with no instance behind it and throws. The fix is
`Reflect.getOwnPropertyDescriptor(proto, name)` and skipping anything that is not a function value.
A test (`does not invoke getters while scanning`) now pins that: the getter throws if read.

Class-level `@ApiRoles` is inherited by handlers because the lookup uses `Reflect.getMetadata`
(walks the prototype chain), not `getOwnMetadata`. A controller-wide audience is therefore one
decorator on the class, and a per-route override on the method still wins.

`RequestMethod` is not exported from `@nestjs/core` or `@nestjs/common/constants` at runtime; it
lives in `@nestjs/common` as a reverse enum (`RequestMethod[0] === "GET"`). `ALL` is rejected
rather than guessed: one handler answering every verb cannot be one OpenAPI operation.

### 12.4 The drift check runs in both directions and is not vacuous

`compareRoutes()` reports four kinds of problem: `missing-roles`, `undocumented`, `phantom`, and
`roles-mismatch`. It returns every one instead of throwing on the first, because a rename typically
produces two at once (old path becomes a phantom, new path is undocumented).

Verified by deleting `@ApiRoles("public")` from `HealthController` and re-running
`test/openapi-drift.test.ts`: both routes failed by name —
`GET /health (HealthController.health) has no @ApiRoles`. Restored afterwards. Without that
measurement the check could have been passing because reflection found nothing at all, so the test
also asserts `routes.length > 0` and `operations.length === routes.length`.

This is also what satisfies the spec sentence "every route must carry `x-roles`": the extension on
each operation and the `@ApiRoles` on each controller are two copies, and the comparison is what
keeps them equal. T2.18's role-matrix test reads the same metadata.

### 12.5 Export mode runs without a database; verification runs with the real app

`scripts/openapi-export.ts` imports `buildOpenApiDocument()` and nothing else — no Nest application,
so no `DbService`, so no `DATABASE_URL`. CI can therefore diff the committed document without a
database service. The price is that the export cannot see which routes exist, so the drift check
lives in `test/openapi-drift.test.ts`, which builds the real `AppModule` with a placeholder
`DATABASE_URL` (the `pg` pool is lazy; the URL is only parsed).

Both modes are scripts: `openapi:export` writes, `openapi:check` compares and exits non-zero. CI
uses the writing form followed by `git diff --exit-code`, so a changed document appears in the diff
instead of failing with a message that does not say what changed.

### 12.6 `OpenAPIObject` is not exported, and `SwaggerModule.setup` needs a cast

`@asteasolutions/zod-to-openapi` exports `OpenApiGeneratorV31` but not the `OpenAPIObject`
interface. Re-declaring it would be a second source of truth that diverges on the next upgrade, so
the type is derived: `ReturnType<InstanceType<typeof OpenApiGeneratorV31>["generateDocument"]>`.

`SwaggerModule.setup` still takes its own `OpenAPIObject`, from `openapi3-ts@3.0` via
`@nestjs/swagger`. Two differences block structural assignability: `openapi3-ts` types `paths` as
optional (a document may be components-only) while nestjs/swagger requires it, and both packages
declare their own `PathsObject`. The cast is isolated in `asSwaggerDocument()` with that
explanation, rather than repeated at call sites.

### 12.7 `mergeConfig` concatenates `include`, so the e2e config does not extend the base one

The first `vitest.e2e.config.ts` used `mergeConfig(base, ...)` to inherit the SWC plugin. Vite
concatenates arrays, so `include` became base + e2e and the e2e gate would have run the entire unit
suite with a 30 s timeout. The plugin now lives in `vitest.swc-plugin.ts`, imported by both configs,
and `include` is listed explicitly in each.

`fileParallelism: false` in the e2e config is not cosmetic: the suites share a test database and
each owns a rate-limit budget, so parallel files would make one file's assertion depend on the
other file's traffic.

### 12.8 Prettier must not own the generated document

`openapi.json` is written by the exporter with two-space indent and a trailing newline. Prettier
rewrote it (line width, one-line arrays), so `pnpm format:check` and `openapi:check` disagreed
forever and the CI drift gate would have failed on a file nobody edited. It is now in
`.prettierignore`, with a comment saying why — the exporter is the formatter for that file.

### 12.9 `GET /app/config` is in scope, because the seed already ships both keys

`platform_settings` contains `min_app_version` (JSONB `{"ios":"1.0.0","android":"1.0.0"}`) and
`maintenance_mode` (boolean), verified with psql against the dev database. The spec made the
endpoint conditional on that; it is therefore built.

Two decisions worth keeping:

- **Public.** A client must read the force-update gate and the maintenance switch _before_ it has
  a token. A gate that requires valid credentials is useless when the reason for the update is
  that credentials are no longer accepted.
- **Not cached.** One primary-key lookup per app launch on a two-row result. A maintenance switch
  that takes a TTL to take effect is worse than the query.

A malformed or missing row returns defaults (`0.0.0` minimum, not in maintenance) rather than
throwing: an operator mistake in one settings row must not stop every installed app from starting.
The query names its two keys and is asserted not to be `SELECT *` — otherwise every future settings
row becomes world-readable by accident.

### 12.10 Test counts at the end of T2.07

```
@etarkari/shared   44 passed
@etarkari/api     239 passed, 19 skipped (the Redis adapter contract)
  of which         27 are the test:e2e gate (errors, readiness, security)
```

Verified on a real boot after `nest build` (3 routes verified, `/health` 200,
`/api/v1/app/config` 200 with the seeded values, `/docs` 200 as Swagger UI,
`/docs/openapi.json` serving 3.1.0 with the three paths).

## 13. Findings from T2.08 (crypto utilities)

### 13.1 A frequency-ordered common-password list is almost useless against a 10-character minimum

The bundle is the first 2 000 entries of SecLists' `10k-most-common.txt`, filtered to
`[a-z0-9]` and with slurs removed. Of those 2 000, **one** entry is 10 characters or longer
(`1234567890`). A literal `Set.has()` against it therefore fires for almost nothing that reaches
the policy: every real common password is 4–9 characters and rejected by the length rule first.

That is the shape of a control that looks like security and is dead code. The check that actually
works is on the _mutations_ people use to reach a minimum length:

| Mutation             | Example            | Reduction                      |
| -------------------- | ------------------ | ------------------------------ |
| trailing digits/year | `password2024`     | strip trailing digits          |
| the word twice       | `passwordpassword` | smallest repeating unit        |
| leetspeak            | `p@ssw0rd123`      | fold `0→o 1→i 3→e @→a 5→s 7→t` |
| separators           | `pass-word-2024`   | remove non-alphanumerics       |

**The order of those two operations is not arbitrary, and the first implementation got it wrong.**
Folding leetspeak _before_ stripping the suffix turns `password2024` into `password2o2a`, and the
year can no longer be recognised as a suffix — every `word + year` password passed. The suffix is
stripped from the lowercased input first, then each candidate is folded.

### 13.2 Length must be counted in grapheme clusters

`'काठमाडौं'` is 4 characters to a reader, 8 UTF-16 units and 8 code points: each vowel sign is a
separate code point. `password.length` and `[...password].length` both accept a 4-character Nepali
password against a 10-character minimum. `Intl.Segmenter` with `granularity: 'grapheme'` is the
only count that matches what was typed. Measured:

```
"काठमाडौं"          graphemes 4  utf16 8   codepoints 8
"काठमाडौंकाठ"      graphemes 6  utf16 11  codepoints 11
"काठमाडौंकाठमाडौंकाठ" graphemes 10 utf16 19 codepoints 19
```

### 13.3 Leetspeak folding erases the digit sequences the sequential check looks for

`'0123456789'` folded as leetspeak becomes `'oi2eas6t89'` — no digit run survives, so a sequence
check on the normalized value reports nothing for the most obvious sequential password there is.
The sequence check now runs on the lowercased raw value.

### 13.4 An empty plaintext is 29 bytes, not "too short"

The first length guard was `payload.length <= HEADER_BYTES`, which rejects a header with a
zero-length body. An empty string encrypts to exactly the 29-byte header, so clearing a KYC note or
a TOTP secret would have thrown `DecryptionError` on read. The guard is `<`.

### 13.5 The secret scan was passing while gitleaks reported leaks

`scripts/secrets-scan.mjs` returned `false` from `runGitleaks()` for **any** non-zero exit, and
`main()` read that as "gitleaks not installed", fell through to the built-in pattern scan, found
nothing (it has no entropy rules), and exited 0. `gitleaks detect` exits 1 when it _finds_ a leak,
so every gitleaks finding was silently discarded.

Measured on the tree as it stood: `pnpm secrets:scan` printed `leaks found: 2` and exited **0**.
After the fix it exits 1. The two placeholders in `.env.example` were then made recognisably fake
rather than exempted: `ENCRYPTION_KEY` is base64 of `dev_only_etarkari_encryption_key` (exactly 32
bytes, and its base64 begins `ZGV2X29ubHlf`, which the existing allowlist already covers) and
`HMAC_KEY` is `dev_only_...`. Exempting them by path would have hidden a real key pasted there.

### 13.6 Rule names reach the client only if the pipe reads them

`ZodValidationPipe` derived a rule from `issue.code`, so a `superRefine` issue arrived as
`'custom'` — a client cannot render a sentence for that. `ruleFor` now reads
`params.rule` for custom issues, gated by `/^[a-z][a-z0-9_]{0,40}$/` for the same reason the
unknown-key path is gated: a value from a request must not be able to travel out in a response.

### 13.7 Two rotations that fail at boot instead of silently stranding rows

The keyring rejects, at config validation: previous keys and versions of different lengths, the
current version listed as previous, a duplicated version, a previous key that is not 32 bytes, and
previous keys with no current key. Each of these would otherwise encrypt fine and decrypt nothing.

### 13.8 Test counts at the end of T2.08

```
@etarkari/shared   44 passed
@etarkari/api     369 passed, 19 skipped
  of which        116 are crypto unit tests (7 files)
                   5 boot the real AppModule and resolve the crypto providers
```

Verified on a real boot after `nest build`: `CryptoModule dependencies initialized`,
`/health` 200, `/api/v1/app/config` 200.

## 14. Findings from T2.09 (SMS provider abstraction)

### 14.1 A mask that reveals the number it is masking

`maskPhone` existed to keep a phone number out of the logs. The first version sliced
`digits.slice(0, 3)` and `digits.slice(-4)` for every input, so for a 4-digit value the two windows
overlapped: `'1234'` came back as `'+1231234'` — every digit visible, twice. A number shorter
than `3 + 4` digits has too little entropy to hide anything behind a `+` and a few stars, so it is
now masked completely. The tests assert that the masked output never equals the input for any
realistic number and that no digit of a short number survives.

### 14.2 The SMS segment guard counted the wrong unit

A single SMS segment is 160 characters in GSM-7 and **70 in UCS-2**, which is what any Devanagari
body is sent as. The first guard used `[...body].length` — code points — with a comment claiming the
operator bills by code points. It does not: UCS-2 is billed per **UTF-16 code unit**, which is
`String.length`. Measured: 69 ASCII characters plus one emoji is 71 units and two segments, while a
code-point count reports a comfortable 70. Devanagari is entirely inside the BMP, so for the current
templates the two counts agree — the guard is written in the billed unit anyway, because the next
template may not be.

The Nepali body was also exactly 70 units on the first draft. One more digit in `{minutes}` (for a
15-minute TTL) would have made every login cost two credits. It is now 66–68 units with the
placeholder filled, and a test asserts every rendered body for minutes ∈ {1, 5, 10, 15, 30} stays
inside one segment.

### 14.3 A provider named in config must fail loudly, not silently

`SMS_PROVIDER=sparrow` selects an adapter that throws `NOT_IMPLEMENTED` (501) and lists what a human
must supply: the API token, the sender id registered with the operator, the endpoint and its
contract, the gateway's error codes, and whether delivery receipts are pushed or polled. **No
endpoint is invented.** A guessed URL sends OTP codes and phone numbers to a host nobody in this
project controls, which is worse than sending nothing.

The same reasoning already refuses `SMS_PROVIDER=log` in production. The middle case — staging on
`log` — now warns once at boot, because a deployment that records messages in memory instead of
sending them looks healthy and delivers nothing.

### 14.4 The budget counter is deliberately not authoritative

It lives in the `CacheStore` port, so with the memory adapter it dies with the process. That is safe
in one direction only: a restart lowers the day's count, never raises it. The per-phone and per-IP
caps (T2.10, enforced in the database) are the ones that must survive; this cap is the last line
against a loop or a distributed attempt running up an unbounded bill overnight.

Two decisions inside it:

- **The increment happens before the decision**, so a rejected attempt still counts. A caller that
  retried on every rejection would otherwise walk past the limit one request at a time.
- **A cache failure allows the send.** Refusing to deliver an OTP because Redis is down turns an
  infrastructure blip into a total login outage. The per-phone and per-IP limits still apply.

The counter TTL is 26 hours, not 24: a counter created just before local midnight must outlive its
own day, or a restart would reset a day that has only partly elapsed.

### 14.5 "Today" is the Kathmandu day, not the UTC one

Nepal is UTC+05:45, so a UTC day boundary falls at 05:45 local. An operator comparing the provider's
bill to this counter would see two different days for most of the evening. `TZ` is now a validated
config key (default `Asia/Kathmandu`), checked with `new Intl.DateTimeFormat` at boot because a
misspelled zone throws at the first format call — which for this counter is inside a request.

Two guesses in this work were wrong and are recorded so they are not repeated: **`Asia/Katmandu` is a
real IANA alias** (`Asia/Kathmandu` is the canonical spelling, not the only accepted one), and
**`+05:45` is a valid offset zone**. Both pass the constructor and are allowed. The check rejects what
ICU rejects: `Nepal`, `Mars/Olympus`, `Asia/Kathmandoo`, an empty string, and a trailing space.

`budgetDate` formats with `en-CA` because that locale's date format is `YYYY-MM-DD`, which sorts and
compares as a string. Verified: 18:14:59Z is 2026-12-13 local, 18:15:00Z is 2026-12-14.

Note for whoever runs this: `TZ` is also read by Node itself, so setting it in `.env` changes the
process default timezone too. That is consistent with the intent, but it is a side effect worth
knowing before someone sets it to debug something else.

### 14.6 The console provider's outbox is the only way to read a code

The spec allows the code to be exposed "through an in-memory outbox that tests can read via an
injected test helper — not via logs and not via any HTTP endpoint". That is what this is: an array on
the provider instance, bounded to the last 50 messages, returned as a copy. Only a test holds a
reference to the provider. There is no endpoint, no file and no log line that exposes a code, which
are the three ways this mechanism usually becomes a production vulnerability.

The log line carries the masked number, the purpose, the language and the length — never the body.
A test asserts exactly that against the logger spy, including that the full number and the code do
not appear.

### 14.7 A DI test must override `AppConfig`, not `process.env`

`SmsModule`'s provider factory reads `AppConfig`, which is built once from the validated environment
when `ConfigModule` is compiled. Setting `process.env.SMS_PROVIDER` after that changes nothing, and a
test that did so would assert the default and pass for the wrong reason. `sms.module.test.ts` uses
`overrideProvider(AppConfig)` with only the keys the module reads, so a newly added config key that
the factory starts using fails the test rather than silently reading `undefined`.

### 14.8 Test counts at the end of T2.09

```
@etarkari/shared   44 passed
@etarkari/api     418 passed, 19 skipped
  of which         49 are SMS unit tests (5 files)
```

Verified on a real boot after `nest build`: `SmsModule dependencies initialized`,
`Nest application successfully started`, `/health` 200.

---

#### T2.10 — OTP request and verify

### 15.1 The domestic trunk prefix was rejected, so signup would have failed for everyone

Measured before the fix: `09812345678` → `null`, `09612345678` → `null`, `(098) 1234-5678` → `null`.
The normalizer accepted only the ten-digit national form and the `+977` form.

Nobody in Nepal writes their number that way. The number on a shop's signboard, in a phone's own
contacts app and in the SMS a user receives is `098…`. The very first real signup attempt would have
been rejected with "Enter a valid Nepali mobile number" for a correct number, and the cause is
invisible from the error — the form looks broken, not the parser.

The fix strips the country code and _then_ one leading trunk zero, in that order. Only one zero is
dropped: `0098…` is an international prefix followed by a national number, not a Nepali domestic
form, and accepting it would reach numbers that are not in the country. `+977098…` is not valid
E.164 either, but it is what a form produces when it prepends `+977` to a domestically typed
number, so it is accepted rather than explained.

Nine different spellings of one number now normalize to one string, and the tests assert all nine,
because the failure was never in the happy path.

### 15.2 A guard spends an attempt, so the attempt must be committed on its own

The spec's algorithm is precise about this and it is easy to get wrong: step A (the atomic attempt
increment) must not be inside the transaction that would roll back when the hash comparison fails.
If it were, a wrong code would refund its own attempt and the five-attempt lock would never engage —
brute force would be unlimited.

`takeAttempt` is therefore a single statement that commits before the comparison happens, and a test
proves the lock: five wrong codes followed by the _correct_ code is refused.

### 15.3 `SET attempts = attempts + 1 … RETURNING` is the whole concurrency control

The obvious implementation is a read followed by a write:

```sql
SELECT … WHERE phone=$1 … LIMIT 1;   -- both requests see attempts = 4
UPDATE … SET attempts = 5;           -- both write 5; one attempt is free
```

Two concurrent guesses would then share one attempt, and the lock could be defeated by sending
requests in pairs. The single statement with `attempts < $3` in the `WHERE` clause makes the database
the arbiter, and the integration suite proves it by racing two wrong verifies and asserting
`attempts = 2` — not 1.

The same shape guards the double submit: `consume` requires `consumed_at IS NULL` and reports
whether _this_ call was the one that won. Two parallel correct verifies therefore yield exactly one
success, which is asserted against the real database rather than against the fake.

### 15.4 `startOfLocalDay` was returning an instant _after_ midnight

Measured: `18:14:59.999Z` — one millisecond before local midnight in Kathmandu — produced
`18:15:00.999Z`, one millisecond _after_ it.

`Intl.DateTimeFormat.formatToParts` reports whole seconds, so the offset it yields describes the
truncated instant. Subtracting that offset from an untruncated `now` shifts the result by up to
999 ms. The consequence is not cosmetic: `countSince` uses `created_at >= since`, so rows written in
that first fraction of a second each day would fall outside the daily cap, and an attacker who
timed requests to local midnight could exceed the cap every day. The input is now truncated to whole
seconds first, so the offset and the instant describe the same moment.

Nepal's offset is UTC+05:45, which is why this class of bug is easy to miss on a machine set to UTC
and easy to hit here.

### 15.5 The per-phone cap has a database backstop; the per-IP cap does not

`RateLimiterService` fails open by design — a cache outage must not become a total outage. For the
per-IP cap that is acceptable: it defends against one host, and the coarse global limit is also in
front.

For the per-phone cap it is not. A phone number is the thing an attacker targets, and a memory-cache
counter resets when a single-instance deployment restarts, so the cap would silently stop holding.
`countSince` therefore counts the rows `otp_codes` actually holds, which no restart and no
per-process counter can get around. It takes an explicit boundary rather than using `current_date`,
because `current_date` follows the session timezone (UTC) while the budget day is Kathmandu — the two
disagree for the last 5h45m of every UTC day.

There is deliberately no `countForIpSince`. `otp_codes` has no IP column, and counting through
`audit_logs` would mean inventing an action name nothing else writes plus a join that returns 0 the
moment it drifts. A silently-zero cap is worse than no backstop, so the per-IP cap is cache-only and
says so.

### 15.6 The reply is byte-identical in six different situations

A request that sends a code, one where the account exists and the purpose is `signup`, one where the
account does not exist and the purpose is `login`, one for a suspended account, one where the SMS
provider failed and one on an active cooldown all return `{ ok: true, resendAfterSeconds }`. Any
difference between them is an account-enumeration oracle.

The cooldown is set even on the branches that send nothing, so a caller cannot distinguish them by
immediately retrying and getting a different answer on the second request. A test asserts the two
bodies are `toEqual`.

Two deliberate departures from a literal reading of the spec:

- **An unparseable number is a 422, not a success.** The spec says every branch returns success, but
  a malformed number reveals nothing about whether an account exists, and telling a user their
  number is wrong is the whole point of validating it. Suppressing that would send an SMS to nobody
  and tell the user it worked.
- **`change_phone` is not accepted from the public endpoint.** `PUBLIC_OTP_PURPOSES` excludes it: it
  is issued to an authenticated user from the profile flow, and reaching it anonymously would let a
  stranger invalidate the live login code of a phone they do not own.

### 15.7 The purposes are the database's spellings

The `otp_codes.purpose` CHECK says `reset_password` and `change_phone`, not `password_reset` and
`phone_change`. `packages/shared/src/api-types` had the intuitive-but-wrong pair, which would have
been a 422 for a correct request — or, worse, a 500 if it ever reached the insert.

The list now lives once in `packages/shared/src/constants` as `OTP_PURPOSES`, `OtpPurpose` is derived
from it, and `test/otp-purposes.test.ts` reads `0001_baseline.sql` and asserts the two lists are
equal as sets. That test runs without a database, which is where the mistake gets made.

### 15.8 No controller in this task

T2.10's acceptance list is entirely service-level, and `verify` returns `{ ok: true }` — it cannot
mint a session until T2.11 exists. A public `POST /auth/otp/verify` that verified a code and then
returned nothing would be a broken contract in the published document, and the document is compared
against the served routes on every boot. The module is registered in `AppModule` so the providers are
in the real graph (which is what catches a `import type` DI failure), and T2.12 adds the routes.

### 15.9 Test counts at the end of T2.10

```
@etarkari/shared                      51 passed
@etarkari/api     44 files           508 passed, 19 skipped
  of which   otp.day-boundary                    9
             phone.schema                       20
             otp.service (unit, fake repository) 24
             otp.repository.integration         14   (real database)
             otp.service.integration            13   (real database, spec acceptance list)
             otp-purposes                        5
             otp.module                          2
```

The two integration suites need `pnpm db:test-create` and skip cleanly without it. They are the only
proof of the SQL: the fake in `otp.service.test.ts` reimplements the guards it is meant to be checked
against, so a fake that passes proves only that the two fakes agree.

# T2.11 notes (appended)

Append-only sections for T2.11. See §15 for T2.10.

---

#### T2.11 — JWT access and rotating refresh tokens

### 16.1 The reuse detection had to commit before it could throw

The spec's rotation algorithm detects reuse and then fails the request. Written literally inside a
transaction, the two cancel out: `DbService.withTx` rolls back on a thrown error, so the
`revokeFamily` that is supposed to kill the stolen chain would be undone by the very `throw` that
reports the theft. The attacker's session would survive the detection that found it, and every test
that only asserts the 401 would pass.

`rotate` therefore runs the transaction to a **normal return** that _describes_ the outcome
(`rotated | reuse | invalid | unavailable`), commits, and only then throws. The integration suite
asserts the consequence, not the mechanism: after a reuse rejection, the successor token must also
fail, and `count(*) WHERE revoked_at IS NULL` must be zero.

### 16.2 `FOR UPDATE` outside a transaction locks nothing

The first draft of `SessionRepository` used `DbService.query` for the locking select. That borrows a
pooled connection for one statement, so the row lock is released the moment the select returns — the
following `UPDATE` runs outside it and two concurrent refreshes can both conclude "not reused" and
both mint a successor. One family, two live branches.

Every method now takes a `TxClient` and cannot be called without one. An optional `client` that
defaults to the pool is exactly how this bug comes back, so there is no such overload.

Measured proof: two concurrent `rotate` calls on the same token produce exactly one fulfilment and
one `REFRESH_REUSED`, and zero live rows afterwards.

### 16.3 `jose`, and `requiredClaims`

`jose` 6.3.1 (ESM-native, ADR 0002) rather than `@nestjs/jwt`. The algorithm is pinned on verify
(`algorithms: ['HS256']`), so `alg: none` and HS512-with-the-right-secret are both rejected.

One measured gap: **`jose` accepts a correctly signed token that has no `exp` claim.** Verified
directly — a token with `sub`, `role`, `sid`, `iss`, `aud` and no expiry verified successfully, which
is a permanent credential. `requiredClaims: ['sub','role','sid','jti','exp','iat']` closes it, and a
test forges a token with no `exp` to hold that shut.

Claim _types_ are checked after verification. `requiredClaims` proves presence, not type; a
`role: 42` would otherwise reach the authorization guard as a truthy number matching no role, which
presents as a permissions bug rather than as a bad token.

### 16.4 `issue` has no `role` parameter, deliberately

The natural signature is `issue(userId, role, ctx)` — the login flow has just loaded the user. That
signature means the only thing between a caller and an admin token is that caller passing the right
value, and a `role` argument enforces nothing at runtime. The role is read from the row inside the
same transaction; the cost is one indexed lookup per login.

`issue` also refuses a suspended or deleted account, so a session cannot be created that would be
refused on its first refresh a minute later.

### 16.5 The audit seam, and why a savepoint

T2.11 must write `auth.refresh_reuse`; T2.12 writes `auth.login`. Rather than two INSERTs that must
stay identical, `AuditService.record(client, event)` is the single writer; T2.18 widens it into the
full catalog.

The spec requires that an audit failure must not break the request. Catching the error is not enough
**inside a transaction**: in PostgreSQL the first failed statement aborts the whole transaction, so
every statement after it fails with `25P02 current transaction is aborted` and the caller's work is
lost. The INSERT is wrapped in a `SAVEPOINT`, so a rejected audit row is recoverable and the
surrounding transaction still commits.

Proved against real PostgreSQL by forcing the INSERT to fail two ways (an over-long `action`, and a
non-existent `actor_user_id`): the next statement still runs and the caller's `UPDATE` still commits.

### 16.6 The deny-list fails open, and says so

`isDenied(userId, sid)` is one `mget` of `deny:user:{id}` and `deny:sid:{family}` — one round trip,
because this runs on every authenticated request. A cache error returns `false` and logs a warning:
an outage must not log everyone out. The exposure is bounded by the access TTL, and the refresh token
behind it is already revoked in the database.

`revokeAllForUser` writes one `deny:user` entry rather than enumerating families, so it works
regardless of how many sessions the user has. Both deny keys use the **access** TTL, never the 30-day
refresh lifetime — a longer entry is a leak, a shorter one leaves a revoked token live.

### 16.7 Concurrent rotation is a documented loss

Two clients refreshing the same token at once get one success and one `REFRESH_REUSED`, and the
family is revoked. That is harsh but correct: the server cannot tell a racing client from a thief,
and the spec accepts it. The client rule is "serialize refresh calls", and the test asserts the
behaviour rather than hoping it does not happen.

### 16.8 Test counts at the end of T2.11

```
@etarkari/shared                      51 passed
@etarkari/api     49 files           572 passed, 19 skipped
  of which   token.service (unit)                  19
             session.service (unit, failure paths) 12
             session.service.integration           25   (real database)
             audit.service.integration              6   (real database, savepoint proof)
             session.module                         2
```

`session.service.integration` and `audit.service.integration` need `pnpm db:test-create` and skip
cleanly without it.

---

#### T2.12 — Mobile auth endpoints (customer and rider)

### 17.1 The ordering rule: shape, then code, then account state

Three checks compete in `POST /auth/otp/verify`, and each wrong order fails differently:

- **Account state before the code** leaks. A suspended account answering 403 to a request with a
  wrong (or absent) code confirms both that the account exists and that it is suspended, to anyone
  who knows the number. The request endpoint already suppresses sends to suspended accounts, so
  the only way to reach the 403 is a code issued while the account was active — the e2e test
  constructs exactly that (request, then suspend, then verify).
- **The code before shape validation** burns a single-use credential on a request that could
  never succeed. A signup with `role: 'admin'` or a missing name is a 422 the client can fix;
  spending the code on it would force a resend (and the 60 s cooldown) for a typo. The e2e test
  asserts the same code still signs the user up after the refused attempt.
- So: **shape (422) → OTP verify/consume → account state**. Suspension is then named (403
  `ACCOUNT_SUSPENDED`) only to a caller who has proved possession of the phone; unknown phone,
  console role (`admin`/`store_owner`/`store_staff`) and non-active non-suspended statuses are
  all the same 401 `OTP_INVALID`. The code is spent by the time suspension is reported, which is
  correct: it was a credential for that attempt, and a suspended account cannot obtain a fresh
  one either.

### 17.2 `reset_password` is requestable but not verifiable here

The spec table lists `reset_password` for `/auth/otp/request` and is silent about verify. It is
rejected on mobile verify with 422, before the OTP is touched: the console password reset
(T2.13) is what consumes that purpose, and a mobile verify that minted a session from a reset
code would turn a password-reset credential into a login credential, collapsing the purpose
separation the OTP HMAC is built on (`phone|purpose|code`). Signup-only fields
(`fullName`/`role`/`preferredLanguage`) are likewise required for `signup` and rejected — not
silently ignored — on `login`, so a client cannot believe it changed a role the server never
read. Both rules live in the Zod schema (the same object the OpenAPI document is generated from)
and are repeated in `MobileAuthService`, so an internal caller bypassing the pipe gets the same
refusal.

### 17.3 Logout ends the access token's session, not only the presented token's

The spec body is `{ refreshToken?, pushToken? }`, which invites an implementation that revokes
only the presented refresh token's family. That leaves the current session's refresh chain alive
whenever the client presents a stale or already-rotated token — precisely the state a client
that has lost track of its tokens is in. The implemented semantics:

1. `pushToken` is unregistered first, scoped by `user_id` (the `device_tokens` table exists, so
   removal is implemented now rather than deferred to T2.16; a token re-registered to the next
   user on the same device must not be deletable by the previous user's logout).
2. A presented `refreshToken` belonging to the caller ends that family. One belonging to
   someone else, or to nobody, is ignored — 204 either way, nothing revealed.
3. The family named by the access token's `sid` is always ended (unless step 2 already ended
   it), and deny-listed, so the access token itself dies on the next request.

`SessionService` gained `revokeSessionForUser` / `revokeRefreshTokenForUser` (user-scoped
variants of the T2.11 revocation, auditing `auth.logout` with the caller as actor) rather than
the mobile service reaching into `refresh_tokens` itself, which would have duplicated the
deny-list logic. `logout-all` is `revokeAllForUser` unchanged; it does not unregister push
tokens, because its body carries none and T2.16 owns the device lifecycle.

### 17.4 Authentication before T2.14: a guard that does one honest thing

Logout/logout-all are "any authenticated", but `JwtAuthGuard`/`RolesGuard` are T2.14.
`BearerAuthGuard` (route-level `@UseGuards`, not global) verifies the bearer token through
`TokenService`, checks `SessionService.isDenied`, and attaches `{ id, role, sessionId }` for
`@CurrentUser()`. It makes no role decision and does not load the user row — the token plus
deny-list is the session model, and logout must keep working for an account suspended after
issuance. Only routes whose audience is genuinely "any" may use it until T2.14; the controller
test pins each handler's `@ApiRoles`, rate limit and guard so a logout route cannot quietly
become `public` with a matching document. Verify is limited per phone (10/15 min) and refresh
per IP (60/min) via `@RateLimit`, in addition to the normalized-phone limiter inside
`OtpService.verify` — the guard keys on the submitted spelling, the service on the canonical
number, so reformatting cannot split the allowance.

### 17.5 Smaller decisions where the spec was silent

- **Status codes:** 200 for request/verify/refresh, 204 for logouts. Verify is a login as often
  as a signup; answering 201 only when an account was created would distinguish the two (and
  leak the signup-race outcome).
- **Defaults:** omitted SMS `language` and signup `preferredLanguage` default to `ne`, matching
  the `users.preferred_language` database default, not `DEFAULT_LANGUAGE = 'en'` in shared i18n
  (which is a dictionary fallback, not a product default).
- **Masked phone** in the `user` object uses `common/logging/mask.ts` (`+977********678`). There
  are two `maskPhone` implementations in the tree (the SMS provider's keeps the last four
  digits); the response uses the stricter one.
- **Signup race:** `PHONE_TAKEN` from the insert continues as a login for the existing account
  with its existing role — including the suspended/console refusals — rather than reporting the
  caller's own number as taken.
- **Audit:** `auth.login` is written in the same transaction as the insert (signup, actor = the
  new user) or the `last_login_at`/`failed_login_count` update (login), before the session is
  issued, per the spec order. Data carries method/purpose/role/client, never the phone.

### 17.6 `.openapi()` only exists on schemas created after the registry runs

Measured while wiring the document: `phoneSchema.openapi is not a function` when
`auth/phone.schema.ts` was imported before `openapi/registry.ts`. The zod-to-openapi extension
installs the method on schemas created after it runs; it does not retrofit existing ones. The
registry's own comment already prescribed importing `z` from it — `phone.schema.ts` now does,
which makes the order safe regardless of which module a test imports first. The request schemas
live in `openapi/schemas/mobile-auth.schema.ts` and are the exact objects the controller
validates with (ADR 0005); `openapi.json` was regenerated (8 paths) and `openapi:check` passes.

### 17.7 Test counts at the end of T2.12

PostgreSQL was reachable in this environment, so the DB suites ran for real rather than
skipping; they still skip cleanly without `etarkari_test`.

```
@etarkari/shared                      51 passed
@etarkari/api     54 files           656 passed, 19 skipped
  of which   mobile-auth.service (unit, fakes)        28
             mobile-auth.controller (declarations)     8
             bearer-auth.guard (unit)                 20
             mobile-auth.schema (unit)                15
             session.service (unit, +4 revocation)    16
             mobile-auth.e2e (real database)           9
pnpm lint, pnpm typecheck, test:e2e (41 passed), openapi:check: all green
```

The e2e suite boots the real `AppModule` against `etarkari_test` with `DEV_FIXED_OTP` and the
memory cache, and covers the spec acceptance list: signup → logout → login → refresh for
customer and rider, `role: 'admin'` 422 with the code unburned, suspended 403, console-role
`OTP_INVALID`, logout invalidating refresh and access tokens, logout-all killing both
sessions, push-token removal, and byte-identical `/otp/request` bodies for existing vs unknown
phones across all three purposes. CI must still verify the same suite in its own database
setup; nothing in T2.12 needs Redis.

---

#### T2.13 — Console auth (admin, store owner, store staff)

### 18.1 The refresh cookie path in the spec would never be sent

The spec scopes `et_rt` to path `/auth/console`. The routes are served under the global prefix at
`/api/v1/auth/console/...`, and a browser only sends a cookie to paths under its `Path` — so the
literal spec value makes refresh fail in every real browser while passing any test that sets the
header by hand. The path is derived from `servedPath('auth', 'console')`, the same helper the
OpenAPI document uses, so cookie scope and served routes cannot drift. The spec's intent (the
refresh token is sent only to the console auth endpoints) is preserved; only the literal string
changes. `et_at` and `et_csrf` stay at path `/`.

Related cookie decisions: `Secure` comes from `COOKIE_SECURE` (config already refuses `false` in
production; a Secure cookie over plain-http local development is silently dropped, which would
make the console unusable on a developer machine), `Domain` from `COOKIE_DOMAIN` (unset =
host-only, the safer default), max-ages from the token TTLs (CSRF follows the access token, and a
fresh CSRF value is minted on every issue/rotation). Logout and password reset clear all three
cookies at the same paths they were set.

### 18.2 TOTP is implemented on `node:crypto`, not `otplib` (deviation from D8's library)

D8 names `otplib`. The algorithm is RFC 6238 with the interoperable parameters (HMAC-SHA1 — the
`otpauth://` standard, not a weakness to "upgrade" past authenticator apps — 30-second step, six
digits, 160-bit secret, ±1 step window), and it is ~120 lines of pure functions. Implementing it
directly avoids a new dependency whose API has changed across major versions, and the proof burden
is met where it belongs: `totp.test.ts` asserts the RFC 6238 Appendix B vectors, window edges,
and base32 round-trips. The secret is stored AES-256-GCM-encrypted (base32 plaintext, AAD purpose
`user_mfa.secret_enc`) and returned exactly once, at enrollment start. Replay protection is the
guarded `UPDATE ... WHERE last_used_step < $step`, so two concurrent submissions of the same code
resolve to one success in the database, not in application timing. The confirming code's step
becomes `last_used_step`, so it cannot be replayed as the first login code.

### 18.3 Purpose tokens cannot become sessions, in either direction

`mfaToken` (5 min, `purpose:'mfa'`) and `enrollToken` (10 min, `purpose:'mfa_enroll'`) are JWTs
signed through `TokenService` with minimal claims (`sub` + `purpose`, no role, no `sid`).
`verify()` (access tokens) refuses any token carrying a `purpose` claim — explicitly, not just via
the missing `role`/`sid` — and `verifyPurposeToken` refuses any token whose purpose is not exactly
the expected one, which includes access tokens (no purpose) and the sibling purpose token. Tests
forge both directions, including a correctly signed token carrying every access claim plus a
purpose. Every failure is the same `MFA_INVALID`.

### 18.4 Login indistinguishability, including the lock and the null hash

Unknown identifier, malformed identifier, a customer/rider account, wrong password, locked
account and a NULL `password_hash` (the seeded console users) all answer `401
INVALID_CREDENTIALS` and all spend an Argon2 verification (real or `verifyDummy()`), so neither
body nor timing separates them. The spec's algorithm returns before the password check when
locked; the dummy verify was added there deliberately, because an instant locked response against
a ~55 ms wrong-password response is itself an oracle. Suspension is named only after a correct
password; other non-active statuses answer `INVALID_CREDENTIALS` (audited `auth.login_blocked`
with the status as reason). The failure counter is one atomic UPDATE (concurrent guesses cannot
share an increment), locks at 5 for 15 minutes and resets the counter so the account starts clean
after expiry. A correct password resets the counter even when a second factor is still owed
(`last_login_at` waits for the completed login), and a hash minted under weaker Argon2 parameters
is upgraded in place at that moment.

Rate limits for login (IP 20/15 min **and** identifier 10/15 min), MFA (5/5 min per user),
password reset (phone 5/hour), enrollment start (10/15 min per user) and password change
(10/15 min per user) are enforced in `ConsoleAuthService`, not by `@RateLimit`: the route guard
supports one key per route and keys on the submitted spelling, while these need two keys and/or
the normalized identifier and/or an identity known only after token verification. The numbers
still live in `cache/rate-limit.rules.ts`; identifier keys are SHA-256 hashed. Refresh keeps the
route-level IP limit (60/min).

### 18.5 Enrollment shape: confirm needs the token, rotation kills the old secret immediately

The spec table gives `totp/enroll/confirm` the body `{ code }`, but in the no-session admin flow
that names no account, so the body is `{ code, enrollToken? }` (omit the token when confirming
with a session). Enrollment start upserts the pending secret — `app_backend` cannot DELETE
`user_mfa` — resetting `enabled_at`/`last_used_step`, so there is never a window with two valid
secrets; an abandoned re-enrollment leaves the next login offering enrollment again rather than
locking the admin out. A stale enroll token (MFA has since been enabled) is refused rather than
allowed to reset a working factor. Session-authenticated rotation revokes the previous session
once the new one is issued. Confirm is a guarded update (`enabled_at IS NULL` and the exact
ciphertext verified against) with the recovery-code inserts and audit in the same transaction, so
concurrent confirms mint exactly one set of codes.

**Known limitation, from the schema:** `app_backend` cannot UPDATE/DELETE `user_recovery_codes`
(only `consume_recovery_code()` may mark one used), so recovery codes from a previous enrollment
cannot be invalidated by the application and remain usable until spent. Rotating TOTP therefore
accumulates valid recovery codes. Fixing this needs a migration (e.g. a SECURITY DEFINER
`revoke_recovery_codes(user_id)`), not a wider grant; it is recorded here rather than silently
worked around. Recovery codes are 16 characters from an unambiguous alphabet (~79 bits), shown
once, stored as `HMAC(HMAC_KEY, "recovery|{userId}|{normalized}")`.

### 18.6 Guards before T2.14: cookie-or-bearer, CSRF scoped to cookie callers

`BearerAuthGuard` now also accepts the `et_at` cookie (bearer header wins when both are present;
a bad bearer is not rescued by a good cookie) and records `authMethod` on the caller.
`CsrfGuard` requires `X-CSRF-Token` == `et_csrf` only for unsafe methods authenticated by
cookie — bearer requests are not CSRF-able, and login/register/refresh/reset have no session
cookie to forge with (SameSite=Strict + rate limits). Enrollment uses `OptionalBearerAuthGuard`
(credential may be absent; a presented-but-invalid one is still 401) because the caller is either
a session or an enroll token in the body; if both are presented they must name the same user.
Role enforcement for the console routes is a service check (`FORBIDDEN` for non-console roles)
until T2.14's `RolesGuard`; `@ApiRoles` already declares the audience for the document and the
future role-matrix test. Note the mobile logout routes now also accept the console cookie — same
session model, same family revocation; harmless and arguably correct.

### 18.7 Register, reset and change: the smaller decisions

- **Register** returns `{ user, expiresIn }` + cookies (200, like mobile verify), the user object
  mirroring T2.12 with masked phone plus `email`. Email is stored unverified
  (`email_verified_at` stays NULL — nothing proved the mailbox). Duplicate phone/email answer
  `PHONE_TAKEN`/`EMAIL_TAKEN` only after the OTP proof; each probing attempt costs a fresh OTP
  under its cooldown/daily caps, which is what keeps the email answer from being a cheap oracle.
  Password policy is checked in the schema with the phone in context, before the OTP is consumed.
- **Password reset is console-only.** The `reset_password` OTP is consumed first, then a
  customer/rider/unknown phone is the same `OTP_INVALID` as a wrong code; mobile OTP login is
  unaffected. A suspended console account may reset (no session is granted) but still cannot sign
  in. Reset clears lockout, revokes **all** sessions, clears cookies, answers 204 with no session
  — the user signs in with the new password, including through MFA where enabled.
- **Password change** keeps the current session and revokes every other family
  (`SessionService.revokeOthersForUser`, deny-listing each ended family individually — a
  `deny:user` entry would kill the surviving session too). Failed current-password attempts are
  rate-limited per user but do not feed the login lockout: letting a stolen session lock the
  account would hand the thief a denial-of-service. Answers 204; cookies are unchanged.
- **Refresh** answers the same `{ user, expiresIn }` shape and resets all three cookies; a missing
  `et_rt` cookie is `REFRESH_INVALID`. **Logout** revokes the access token's family and clears
  cookies, 204.

### 18.8 `create-admin` CLI

`pnpm --filter @etarkari/api create-admin -- --phone ... --email ... --name ...` prompts for the
password with echo disabled and a confirmation, or reads the first stdin line when piped (for
provisioning automation). It refuses `--password` outright (argv is visible in process listings
and shell history — the error says to treat a typed one as exposed), never reads the password from
an environment variable (`/proc/<pid>/environ`), enforces the password policy with the phone in
context, connects only via `MIGRATION_DATABASE_URL` (never falling back to `DATABASE_URL`),
refuses `NODE_ENV=production` without `--confirm-production` before reading any password, inserts
an active phone-verified admin with an `auth.admin_created` audit row (a new action name for
T2.18's catalog to adopt), and prints the id with the phone masked — never the password.
Measured while wiring it: under `vite-node` there is no argv marker distinguishing "run as script"
from "imported" (`argv[1]` is the vite-node binary and the script path is consumed), so the logic
lives in `scripts/create-admin-lib.ts` and `scripts/create-admin.ts` is a thin always-runs entry.

### 18.9 Test counts at the end of T2.13

PostgreSQL was reachable in this environment, so the DB suites ran for real; they still skip
cleanly without `etarkari_test`.

```
@etarkari/api     63 files           801 passed, 19 skipped
  of which   totp (RFC 6238 vectors)             20
             console-cookies                     13
             console-auth.service (unit, fakes)  34
             console-auth.controller             15
             console-auth.schema                  8
             csrf.guard                          18
             bearer-auth.guard (+cookie/optional) 27
             token.service (+purpose tokens)     33
             create-admin (unit refusals)         9
             console-auth.e2e (real database)    11
             create-admin.e2e (spawned CLI)       3
pnpm lint, pnpm typecheck, openapi:check (17 paths): all green
```

The e2e suite covers the spec acceptance list: owner register → login (email and phone) →
refresh rotation with reuse revoking the family → logout; admin enrollment-required with no
cookies → enroll → confirm → TOTP login → replay refused → recovery code once; lockout at five
with the correct password refused during the lock and accepted after owner-connection expiry;
unknown vs wrong password identical in status/body/keys with both spending ≥25 ms of Argon2 work
(measured ~55 ms here; the bound is deliberately loose); CSRF 403 without/with-wrong header and
bearer exemption; reset and change revoking the right sessions; suspended naming; weak-password
422 leaving the OTP alive; duplicate email 409; owner opt-in MFA rotation. Each test uses its own
source IP (trust-proxy set as `main.ts` sets it) so the per-IP login limit is exercised per test
instead of exhausted by the file. CI must still verify the same suites in its own database setup;
nothing in T2.13 needs Redis.

---

#### T2.14 — Authorization: guards, decorators, ownership

### 19.1 One audience value, three spellings

The spec names `@Public()` / `@Roles(...)` / `@AnyRole()`, but `@ApiRoles` already existed as the
single source of the OpenAPI `x-roles` extension. Adding a second metadata key for the guards
would have created exactly the drift `@ApiRoles` was built to prevent: document says `public`,
guard enforces `admin`. So the spec decorators are **aliases** (`common/decorators/public.decorator.ts`,
`roles.decorator.ts`) that set the same `API_ROLES_METADATA` value, and both global guards read
that value through one helper (`apiRolesFor`, handler-over-class, the same precedence the document
uses). Controllers were migrated to the spec spellings; `@ApiRoles` remains for raw-audience uses
and tests. `api-roles.decorator.test.ts` pins alias-equals-`@ApiRoles` so a future edit giving one
spelling its own key fails there. Proof the published audience did not move: `openapi:check`
passes with `openapi.json` untouched.

### 19.2 Enrollment is `@Roles(console) + @OptionalAuth()`, not public

The TOTP enrollment routes accept a session **or** an `enrollToken` in the body. Classifying them
`@Public()` would publish `x-roles: ['public']` — untruthful for the T2.18 role matrix, which
would then expect anonymous success. Classifying them plain `@Roles(...)` would break the
no-session admin flow. The resolution is a second metadata key that is deliberately **not** an
audience: `@OptionalAuth()` marks the auth _mode_ (session credential may be absent because a
purpose token replaces it) while `@Roles('admin','store_owner','store_staff')` remains the one
audience. Enforcement: a presented session is verified as usual (invalid/denied is still 401,
never downgraded to the body-token path) and `RolesGuard` checks its role; with no session, the
request reaches `ConsoleAuthService`, which verifies the enroll token and enforces the same
console audience on the user it names (`requireConsoleUser`). The decorator's doc comment states
the obligation plainly: an `@OptionalAuth()` route whose service does not enforce the purpose
token against the declared audience is a public route wearing a role declaration. The console
controller test pins `@OptionalAuth()` on exactly the two enrollment handlers and nowhere else.

### 19.3 Guard order: JwtAuth → Roles → RateLimit, then route guards, then pipes

`APP_GUARD` providers run in declaration order in `AppModule`: `JwtAuthGuard`, `RolesGuard`,
`RateLimitGuard` (previously the only global guard). Auth before rate limiting so `user`-keyed
limits key on the verified caller and an unauthenticated/wrong-role request is refused before it
can spend anyone's allowance; `phone`/`ip`-keyed public limits are unaffected because public
routes skip authentication without reading the credential. Route guards (`CsrfGuard`) run after
the global chain, so `authMethod` is attached by the time CSRF reads it; pipes run last, so
401/403 answer before body validation (422) — all three orderings are asserted over HTTP in
`test/authorization.e2e.test.ts`, including a user-keyed limit that counts only the authenticated
caller. One deliberate behaviour note: a wrong-role cookie request without a CSRF header now
answers `403 FORBIDDEN` (RolesGuard) where it previously answered `403 CSRF_INVALID` (route guard
order); same status, and the role answer is the more fundamental refusal. The coarse global IP
limit remains Express middleware ahead of everything (unmatched paths never reach a guard).

Deny-by-default is two-deep: an undeclared route requires authentication in `JwtAuthGuard` (401
without a token) and is then refused `403 FORBIDDEN` by `RolesGuard` even with one, so forgetting
the audience fails closed instead of admitting every signed-in user. A public route ignores a
presented credential entirely — a stale token attached by a client that sends one everywhere must
not break health/config/login.

### 19.4 What was removed, what was kept, and why

Removed: the route-level `BearerAuthGuard`/`OptionalBearerAuthGuard` (T2.12/T2.13) and their
`@UseGuards` declarations and module providers. Their authentication logic (header-over-cookie,
bad header not rescued by cookie, deny-list, `authMethod`) moved unchanged into `JwtAuthGuard`;
their 27 tests moved and grew into `jwt-auth.guard.test.ts` (33) — coverage preserved, not
weakened. Controller tests now pin the _absence_ of route auth guards so a second drifting
enforcement cannot quietly reappear.

Kept, deliberately: `CsrfGuard` as a route guard on exactly the cookie-session routes (globalizing
it would newly CSRF-protect mobile logout's cookie form — a behaviour change outside this task),
and the console-role checks inside `ConsoleAuthService` (`logout`, `passwordChange`, session
branch of enrollment). Those duplicate `RolesGuard` as defense in depth for internal callers; the
enroll-token branch's check is load-bearing, since no guard stands in front of a body token.
`AppModule` now imports `SessionModule` directly (deduplicated) because the global `JwtAuthGuard`
provider resolves `TokenService`/`SessionService` from `AppModule`'s imports.

### 19.5 Ownership: 404 by default, admin rules differ by check

`OwnershipService` (`modules/ownership/`, spec §5) runs the spec's owner/staff `UNION ALL` as one
parameterized query; `ownerOnly` selects a second constant statement without the staff branch
rather than filtering it, so the query that runs is the query a reader sees. Verified against
`0001`: `stores.deleted_at` exists, `store_staff` has no `deleted_at`, so the staff branch joins
`stores` for the live-store filter. Decisions where the spec offered a choice:

- **Failure defaults to `404 NOT_FOUND`** (`hideExistence: true`) for both `assertStoreAccess` and
  `assertSelf`: these guard lookups by id, and 403-for-not-yours beside 404-for-missing is an
  existence oracle. `hideExistence: false` opts into `403` where the caller already legitimately
  knows the object exists. Every ownership refusal goes through the one exported
  `ownershipFailure()` helper, including future `WHERE user_id = $caller` services (addresses,
  T2.15), so T2.18 can rely on a single 403/404 rule.
- **Admin always passes `assertStoreAccess`**, without a query — including for a nonexistent store
  id; existence for an admin is the caller's own lookup's 404.
- **Admin does not pass `assertSelf` by default** (`allowAdmin: false`): "self" guards password
  change and account deletion, where an admin acting as the user is the wrong outcome. Opt-in only.
- A malformed (non-UUID) store id is an ownership failure, not a 422: same answer as not-yours,
  and PostgreSQL's `22P02` never surfaces.

### 19.6 Test counts at the end of T2.14

PostgreSQL was reachable in this environment, so the DB suites ran for real; they still skip
cleanly without `etarkari_test`. The authorization e2e suite needs no database at all (tokens
minted through `TokenService`, lazy pool) so a guard regression cannot hide behind a skip.

```
@etarkari/api     68 files           869 passed, 19 skipped
  of which   jwt-auth.guard (unit, incl. moved T2.12/13 cases)  33
             roles.guard (unit)                                  20
             api-roles.decorator (single-source aliases)          9
             ownership.service (unit, fake Db)                   13
             authorization.e2e (probe routes, real AppModule)    13
             ownership.integration (real database)                7
pnpm lint, pnpm typecheck, test:e2e (68 passed), openapi:check: all green
```

The e2e probe controller lives only in the test module: an undeclared route (403 authenticated,
401 anonymous), admin/any/public routes, a deny-listed `sid` (401), wrong role (403), stale token
on a public route (200), cookie authentication, 401/403-before-422 ordering, and the user-keyed
rate-limit ordering. The ownership integration suite builds owner/staff/other-owner/customer/admin
fixtures as the app role — the role triggers make the fixtures honest — and covers owner, staff,
`ownerOnly`, cross-store refusal, soft-deleted store, nonexistent id, and admin bypass.

---

#### T2.15 — Users and addresses

### 20.1 One lock serialises a user's mutations: the user row itself

The address limit (10), the first-address default and the default switch are all check-then-act
sequences that two parallel requests can interleave. Three mechanisms were available: an advisory
lock keyed by user, serializable transactions with retries, or `SELECT … FOR UPDATE` on the user
row. The user row won: every mutation in this task already has a reason to lock it (profile patch
compares the current email, deletion checks orders, admin status reads the current status), and
locking the same row across modules also serialises address creation against account deletion and
admin suspend — an address cannot be created into an account that is being deleted, and a suspend
cannot slip between a delete's order check and its anonymisation. No new lock namespace to invent,
no serialization failures to retry in the common path. Address mutations still pass `retries: 2`
to `withTx`, but only as a backstop for a writer outside these modules racing the partial unique
index (`ADDRESS_DEFAULT_CONFLICT` is mapped retryable); through the API the conflict cannot be
attempted. Proven in e2e: two parallel make-default calls leave exactly one default, and two
parallel creates at nine addresses resolve to one 201 and one `ADDRESS_LIMIT_REACHED` with ten
rows, never eleven.

### 20.2 Revocation inside someone else's transaction, deny-list after commit

`SessionService.revokeAllForUser` opens its own transaction and audits `auth.logout_all`, so
neither deletion nor suspend can call it: the status change, scrub, revocation and audit row must
commit or roll back as one unit, and the audit action is `user.delete_account` /
`user.status_change`, not a logout. `revokeAllForUserInTx(client, userId)` is the in-transaction
variant — no audit row (the caller's row carries the revoked count), no cache write. The deny-list
is written after commit, before the response, via `denySessions(familyIds)`: the cache is not
transactional, so writing inside could deny a user whose deletion then rolled back, and answering
before writing would leave a window where the deleted/suspended user's access token still works.

The entries are per-family (`deny:sid:{family}`), deliberately not one `deny:user:{id}`. A
`deny:user` entry would block a reactivated account's fresh login for the rest of the access TTL,
and clearing it on reactivation would resurrect every access token minted before the suspension.
Per-family entries avoid both: old tokens stay dead, new families were never denied. The e2e test
asserts exactly that sequence (suspend → 401 → reactivate → old token still 401 → fresh OTP login
works). `revokeAllForUser` (logout-all) keeps its single `deny:user` entry and its existing
semantics; the repository method now returns `{ revokedTokens, familyIds }` so both callers share
one statement.

### 20.3 Deletion scrubs the address pin and text, not only the recipient fields

The spec clears `recipient_*` and `landmark`; `address_text` and `location` are `NOT NULL`, so
they cannot be nulled. Keeping them would retain the deleted customer's home address and exact
pin — the data deletion exists to remove — on a soft-deleted row nobody should read again. They
are overwritten instead: `address_text = 'Deleted address'`, `location` = the (0, 0) point, a
sentinel outside Nepal that no API-accepted pin can equal (the bounding box is enforced on every
write), plus `label`, `district`, `municipality`, `ward_no` and `tole` cleared. Order rows keep
their own delivery snapshot untouched, for accounting. The user row likewise keeps its phone
(order-history contact of record; the partial unique index already frees it for re-registration)
while name, email, password hash and lockout state are removed.

One residual race is documented rather than hidden: the order-insert trigger refuses a deleted
customer, but reads the row without a lock, so an insert that reads "active" just before a
deletion commits can still land once its foreign-key check unblocks. Phase 3 order placement must
lock the customer row and check status inside the placement transaction — the same lock this task
takes — which closes it from the other side.

### 20.4 The smaller decisions where the spec was silent

- **Exactly one default whenever any address exists** is the invariant, and three rules follow:
  the first address is forced default even when the client sends `isDefault: false` (spec);
  `PATCH isDefault: false` on the current default promotes the most recently created other
  address; unsetting the only address's default is a 422 (`isDefault` / `sole_default`) rather
  than a silent no-op or a default-less book. Deleting the default promotes the same way.
- **Coordinates move as a pair.** `PATCH` with only one of `latitude`/`longitude` is a 422
  (`coordinates_pair`): accepting one would move the pin along one axis to a place the customer
  never picked. The bounds come from `NEPAL_BOUNDS` in `packages/shared` — already the one file
  owning those numbers, shared with the clients — not a second copy in the API.
- **Empty PATCH is a 422** on both `/me` and `/me/addresses/:id`: answering 200 to a change the
  client never sent teaches it the change was saved. Optional address fields accept explicit
  `null` to clear them; `email: null` clears the profile email. Sending the current email back in
  another capitalisation is not a change and does not clear verification; emails are stored
  lowercased (the column is `citext`, so uniqueness was already case-insensitive).
- **Admin status refusals:** self-target and suspending another admin are 403 `FORBIDDEN`;
  missing/deleted/malformed target is 404; a `pending_verification` target is the one new error
  code, 409 `ACCOUNT_STATUS_CONFLICT` (added to `ERROR_CODES`, `API_ERROR_STATUS` and both i18n
  dictionaries — the Nepali string needs human review), because this endpoint must never activate
  an unverified account. Reactivating an admin is allowed (it only undoes an out-of-band
  suspension), moving to the current status is an audited success, and reactivation clears the
  login lockout so "active" is not a lie for the rest of a lock window. The response is
  `{ id, role, status }`, not the target's profile.
- **CSRF:** every unsafe T2.15 handler carries `CsrfGuard`. The global auth guard accepts the
  `et_at` cookie on these routes too, so a cookie-authenticated PATCH/DELETE must prove the
  double-submit header; bearer callers are exempt inside the guard. The e2e suite proves both
  halves against the admin endpoint.
- **First parameterized routes:** Nest spells a parameter `:id`, OpenAPI spells it `{id}`.
  `collectRoutes` now normalises the served path to the OpenAPI form — the one place both
  spellings meet — so the document binds its parameters properly and `compareRoutes` stays an
  exact string comparison. `openapi.json` regenerated: 21 paths, 9 new operations, all with
  `x-roles`.
- **Profile patch writes no manual audit row** (the trigger fires only on status/phone/deleted
  changes, and name/email are personal data that does not belong in a long-lived trail). A token
  whose account row is gone answers 401 on `/me`, not 404: the session is what is invalid.

### 20.5 Test counts at the end of T2.15

PostgreSQL was reachable in this environment, so the DB suites ran for real; they still skip
cleanly without `etarkari_test`. The delivered-order fixture is honest about the schema: orders
must start `pending`, carry an item (deferred money validation), come from an approved open store
with a delivery tier, and walk the state machine to `delivered` — all inserted through the owner
connection, since the app role must not fabricate order history.

```
@etarkari/shared                      51 passed
@etarkari/api     74 files           920 passed, 19 skipped
  of which   users.service (unit, fakes)             9
             addresses.service (unit, fakes)        12
             admin-users.service (unit, fakes)       7
             users-addresses.schema (unit)          10
             users.controller (declarations)         4
             session.service (+1 in-tx revocation)  17
             users-addresses.e2e (real database)     8
pnpm lint, pnpm typecheck, test:e2e (76 passed), openapi:check (21 paths): all green
```

The e2e suite covers the spec acceptance list: profile get/patch with language persisting and the
email-verification rules; address CRUD with default promotion, cross-user 404 (including a
malformed id), out-of-Nepal 422 and lone-coordinate 422; default switching and the address limit
under parallel calls; the delete-account flow (access and refresh tokens dead, user anonymised,
address scrubbed to the sentinel pin, device tokens gone, delivered order and its snapshot
untouched, audit row present, same phone re-registers as a new account); active-order deletion
blocked with 409; admin suspend → next request 401 → reactivate → fresh login works while the old
token stays dead; and the self/admin/missing/pending refusals plus cookie CSRF on the admin
endpoint. CI must still verify the same suite in its own database setup; nothing in T2.15 needs
Redis.

---

#### T2.16 — Device tokens

### 21.1 Answers that reveal nothing: 200 on register, 204 on unregister

The spec fixes the upsert and leaves the status codes open. `PUT /me/devices` answers **200**
for a first registration, a refresh and a reassignment alike. 201-for-new would need a second
query to distinguish insert from update — a query whose answer can race the upsert it describes
— and the distinction itself leaks: on a shared phone, 200-vs-201 tells the new user whether
the token was already registered, which usually means to the previous user. The body is
`{ platform, lastSeenAt }` and deliberately not the token: the caller already holds it, and a
secret that never travels in a response cannot leak from one (the repository does not even
`RETURNING` it). `DELETE /me/devices` answers **204** whether it removed the caller's row,
someone else's token was named, or the token is registered to nobody — the spec's "204/404
consistently" resolved to the answer that is not an existence oracle, matching logout's
idempotence (§17.3). A token whose account row is gone answers 401 on both, as `/me` does.

### 21.2 Twenty devices per user, pruned rather than refused

The spec sets no cap. Without one, a single account accumulates unbounded 4 KB rows and every
notification fans out to all of them, so registration keeps at most `MAX_DEVICES_PER_USER = 20`
— far beyond a person (phone, tablet, browser installs, a work phone) — and prunes the least
recently seen beyond it in the same transaction. Pruning beats refusing with a limit error:
the device in the caller's hand is the one that must receive the next notification, and the
stale install from two phones ago is exactly what should fall off; an error would leave the
current device unregistered until the user found a way to prune by hand, for which there is
no endpoint. Two details make the prune honest. It serialises on the caller's user row, the
§20.1 lock, so the cap is decided against a stable set and registration cannot race account
deletion (which deletes these rows under the same lock); `retries: 2` covers the one deadlock
that lock cannot prevent, two users swapping tokens while both prune. And the just-registered
row is excluded from the prune set by id, because `now()` is the transaction timestamp and
`last_seen_at` has no `created_at` beside it — a burst of registrations can tie, and a tie
broken by id could prune the device the caller is holding. Ties among the other rows break by
id too: arbitrary, but deterministic, and every tied row is equally stale by the only clock
the table has. Proven in e2e both ways: staggered rows lose exactly the oldest, and a full
cap of tied rows still keeps the new device.

### 21.3 Token shape, the DELETE body, and the rate limit

Validation is the spec's ≤4096 plus the minimum that keeps the stored value reachable:
non-empty after trimming (trimming matches the `pushToken` field on `POST /auth/logout`, so
all three endpoints that accept a token agree on the stored form), and no whitespace or
control characters anywhere inside (`push_token_invalid`) — no provider issues such a token,
so one present means truncation or a paste with prose around it, and storing it would
register a device that silently never receives anything. There is no higher minimum and no
character whitelist: token formats are provider-owned (Expo tokens carry brackets, web-push
tokens are URLs), and inventing a shape would reject a legitimate provider the day one is
added. `platform` is the `0001` CHECK verbatim, lowercase included; `'Android'` is a 422, not
a value to guess at. Logout's field is left as T2.12 shipped it (trim, 1–4096): a token with
internal whitespace can no longer be registered, so naming one at logout simply matches
nothing and still answers 204 — tightening logout validation could only turn a session-ending
call into a 422.

The token travels in the `DELETE` body as the spec fixes it, never in the path or query, where
it would land in access logs and proxies. Some client stacks and proxies strip `DELETE`
bodies; those clients unregister through `POST /auth/logout` with `pushToken` instead, which
is why that path exists and is regression-tested here (owner-only: another user's logout
naming the token removes nothing — the gap §17.3's coverage left). Supertest sends the body
and the e2e suite proves the server reads it.

Both handlers share one per-user rate limit, `RATE_LIMITS.devices`: 30 mutations per
15 minutes. A client registers on launch and on token rotation — a handful of calls a day —
so this is generous headroom that still bounds token churn (each registration can reassign a
row and prune) from one account across many IPs, which the global IP limit cannot see. One
rule on both handlers is one shared bucket, deliberately: the budget is for device mutations,
not for each verb. It is the first user-keyed `@RateLimit` route; the guard keys it
`route:user:{id}` after `JwtAuthGuard` has attached the verified caller (§19.3) — which also
means the next user-keyed route limit would share this bucket unless the guard's key gains a
route component first; that is a deliberate decision for whoever adds it, not a default to
inherit silently. `CsrfGuard`
sits on both handlers like every unsafe T2.15 route, and the e2e suite proves the cookie
half. One gap closed along the way: `pushToken` was missing from the log-redaction paths
(`req.body.pushToken`, `*.pushToken` added, with sentinels in the logger test) — a push token
can send notifications to a person's device and is treated as a secret everywhere else.

### 21.4 Test counts at the end of T2.16

PostgreSQL was reachable in this environment, so the DB suites ran for real; they still skip
cleanly without `etarkari_test`.

```
@etarkari/shared                      51 passed
@etarkari/api     78 files           951 passed, 19 skipped
  of which   devices.service (unit, fakes)          7
             devices.schema (unit)                 10
             devices.controller (declarations)      3
             devices.e2e (real database)           11
pnpm lint, pnpm typecheck, test:e2e (87 passed), openapi:check (22 paths): all green
```

The e2e suite covers the spec acceptance list: idempotent re-registration (one row,
`last_seen_at` and platform refreshed, token never echoed), reassignment to a second user,
two users registering the same token concurrently leaving exactly one row, delete of another
user's token answering 204 with the row intact (and the same 204 for an unknown token),
delete of one's own via the `DELETE` body, every role registering (customer, rider, admin),
401 before 422 for anonymous calls, 422 for a bad platform / over-long / empty /
whitespace-bearing token, the 20-device cap pruning the oldest (including the all-tied
case), cookie CSRF on both handlers, and logout unregistration for the owner only. CI must
still verify the same suite in its own database setup; nothing in T2.16 needs Redis.

---

#### T2.17 — Background job runner

### 22.1 BullMQ is installed, but nothing here can prove it against a server

`bullmq@6.7.14` is a dependency of `@etarkari/api`. The evaluation: ESM-clean
(`dist/esm` types; named imports resolve under NodeNext and at runtime),
`ioredis` peer is the client the cache already uses, five transitive packages
(`cron-parser`, `msgpackr`, `node-abort-controller`, plus `semver`/`tslib`
already in the tree). It is only ever constructed when `REDIS_URL` is set;
importing the module opens no socket, and selecting the BullMQ runner does not
dial Redis — the factory runs at `start()`. There is still no Redis server on
this machine (port closed, no `redis-server`), so the adapter is tested
through an injected fake queue/worker factory that asserts the registration
contract, and no test requires Redis. CI with a Redis service should add one
live queue round-trip; until then the Lua-side behaviour is BullMQ's problem,
not ours, and the seam is where a regression would show.

One environment wrinkle worth recording: `pnpm add` cannot rewrite
`pnpm-lock.yaml` in this workspace — the filesystem refuses the `chown` pnpm
uses to preserve lockfile ownership (`EPERM`). The add was run in a scratch
copy (which then hit `ENOSPC` on the 512 MB `/tmp` while linking, after the
lockfile was written), the resulting lockfile diff (134 added lines, nothing
else moved) and the `package.json` line were applied here, and the new
packages were placed into `node_modules` manually with tarball integrities
verified against the lockfile. A clean `pnpm install --frozen-lockfile` on a
normal filesystem should be verified by whoever commits this.

### 22.2 Fixed scheduler ids are `upsertJobScheduler`, not `repeat` + `jobId`

The spec asks for repeatable jobs with fixed `jobId`s, idempotent across
restarts. The literal BullMQ spelling, `add(name, data, { repeat, jobId })`,
does not deliver that: the repeatable key is derived from the repeat options,
so changing an interval strands the old schedule in Redis and both run.
`upsertJobScheduler(jobName, { every }, template)` keys the scheduler by the
job name and updates it in place on every boot, which is the property the
spec actually wants. Worker concurrency is 1: maintenance jobs are light, and
serial execution makes overlap between a manual enqueue and a scheduled run
impossible rather than merely idempotent. Attempts are 3 with exponential
backoff from 60 s; completed/failed jobs are kept in bounded numbers (50/100)
for inspection. Keys live under `${REDIS_KEY_PREFIX}bull`, so environments
sharing one Redis cannot run each other's jobs. Two ioredis connections
(queue and worker) with `maxRetriesPerRequest: null`, which BullMQ requires
for blocking commands and the cache store deliberately does not use.

A Redis outage at boot does not fail the boot, mirroring the cache module:
registration is raced against a 10 s timeout, failures log at `error`, and the
queued upserts land when Redis returns. Until then no maintenance job runs,
and the log line says so.

### 22.3 Timer mode: staggered first runs, no jitter, no overlap, unrefed

Without Redis the same definitions run on `setInterval`. Decisions where the
spec was silent:

- **First run shortly after boot, staggered** (drift-check ~1 min,
  otp-cleanup ~5 min, refresh-cleanup ~6 min), not after a full interval. A
  deployment that restarts more often than daily would otherwise postpone a
  daily cleanup forever; the jobs are idempotent, so an extra run costs one
  small DELETE. The stagger also keeps the jobs out of boot-time traffic —
  and, in the e2e suites that boot the real `AppModule` with `RUN_JOBS`
  defaulting to true, out of the test window.
- **No jitter.** `RUN_JOBS=true` belongs on exactly one instance, so there is
  no fleet to herd, and deterministic timing is what makes the schedule
  testable with fake timers.
- **Overlap is skipped, not stacked.** A run that outlasts its interval logs
  a warning and the tick is dropped; the next tick is the retry. Failure
  likewise logs at `error` and the schedule continues. Under BullMQ the same
  failure is rethrown so attempts/backoff apply — swallowing there would
  report success for work that never happened. One `executeJob` wrapper owns
  the start/rows/duration/failure log contract for both modes.
- **Timers are `unref`ed** and cleared on `OnApplicationShutdown`, which also
  waits for an in-flight run (bounded by the DB statement timeout). A pending
  daily cleanup must never be why a process refuses to exit.

`RUN_JOBS=false` builds no runner at all — asserted in unit and integration
tests. Manual `runJob`/`enqueueJob` still work with processors off: an
explicit trigger is not a processor starting itself. With BullMQ,
`enqueueJob` puts the job on the `maintenance` queue; with timers it runs
in-process and returns the result. That is the acceptance test's "enqueue
each job manually and assert the SQL effect".

### 22.4 The cleanups needed no privilege change — verified, not assumed

Migration `0002` revokes writes on the ledgers, stock, wallets and payouts,
but not on `otp_codes` or `refresh_tokens`. Checked against `etarkari_test`
before writing code: `app_backend` holds `DELETE` on both, and `SELECT` on
`v_inventory_drift` (columns `product_id, quantity_on_hand, reserved_qty,
ledger_on_hand, ledger_reserved`; count was 0). So the jobs run as the normal
runtime role — no role switch, no grant, no migration. Deletes run in
`withTx(null, ...)` (null actor is documented as exactly the scheduled-job
case) because `DbService.query` returns rows only and the finish log needs
`rowCount`. No audit rows are written for job runs; the log line is the
record, and neither table has an audit trigger to fire.

Cutoffs are bound parameters computed from an injected clock
(`created_at < $1` with `now - 1 day`), not `now() - interval` in the SQL.
That makes the boundary unit-testable and the clock injectable, at the price
of trusting the app clock — which OTP and token expiry already do. Both
cutoffs sit far behind the rows' own expiry, so clock skew shifts a cleanup
boundary, it does not delete live rows. The drift count is `count(*)::text`
parsed to a number, because `bigint` arrives as a string and a silent `NaN`
would read as "no drift"; an unreadable count throws.

The drift fixture in the integration suite is real: the owner bumps one
product's `quantity_on_hand` by one with no ledger movement (only the owner
can write `inventory` — which is the point of the check), the job reports
baseline+1 and alerts through the hook, and the row is restored in a
`finally`. The alert seam is `DriftAlertHook`/`DRIFT_ALERT_HOOK`; the default
implementation logs at `error`. `SENTRY_DSN` is validated in config but
nothing consumes it yet, and a cleanup job is the wrong place to start a
Sentry integration — when observability lands it replaces the hook class, not
the call site.

### 22.5 Partition maintenance stays outside, and now says so in ops docs

`ensure_rlh_partition()` and `drop_old_rlh_partitions()` are plain
`LANGUAGE plpgsql`, `prosecdef = false` (verified in `pg_proc`), executing
DDL the API role does not have. `docs/ops-jobs.md` records the monthly
owner-role cron with the exact calls, why granting DDL to `app_backend` is
not the fix, and the missed-cron trap: rows land silently in the default
partition, and once it holds a month's rows, creating that month's partition
fails until they are moved. Phase-5 jobs (licence expiry, stale offers) are
documented there and in `job-runner.ts` as a new definition in
`maintenance-jobs.ts` — nothing else changes. No HTTP routes were added, so
the OpenAPI document is untouched (`openapi:check` green, 22 paths).

### 22.6 Test counts at the end of T2.17

PostgreSQL was reachable, so the integration suite ran for real; it skips
cleanly without `etarkari_test`. No Redis was reachable and none was needed.

```
@etarkari/shared                      51 passed
@etarkari/api     83 files           994 passed, 19 skipped
  of which         maintenance-jobs (unit, fake db)        9
                   job-runner (unit, fake timers)         10
                   bullmq-job-runner (unit, fake queue)    9
                   jobs.service (unit, selection)         10
                   jobs.integration (real database)        5
pnpm lint, pnpm typecheck, test:e2e (87 passed), openapi:check: all green
```

Verified on a real boot after `nest build` with `RUN_JOBS=true` and no Redis:
`JobsModule dependencies initialized`, the exactly-one-instance and timer-mode
warnings, `job runner started (timer): otp-cleanup, refresh-cleanup,
drift-check`, `/health` 200, and `job runner stopped (timer)` on SIGTERM.
CI must still verify the BullMQ path against a real Redis and a clean
`pnpm install --frozen-lockfile` (see 22.1).

---

#### T2.18 — Audit events and the role-matrix test

### 23.1 The catalog is a type, and it adopted the two existing spellings

`AUDIT_ACTIONS` in `common/audit/audit.service.ts` is the whole vocabulary:
the eleven spec actions plus `auth.logout` (T2.11) and `auth.admin_created`
(T2.13), adopted rather than renamed — renaming would split one event's
trail across two spellings. `AuditEvent.action` is the union of the
catalog's values, every call site now passes a constant, and a unit test
pins the exact set so a rename/removal is a deliberate, reviewed edit.
`create-admin` checks its literal against the `AuditAction` type with a
type-only import, so the CLI does not load the Nest module graph for one
string. `AuditEvent` also gained `oldData`, written to `old_data`;
`user.status_change` is its first user (`{status: previous}` in `old_data`,
reason/new status/revoked count still in `new_data` — `previousStatus`
stays there too, so existing queries keep working). The savepoint
behaviour from §16.5 is unchanged; the integration test now induces the
INSERT failure with an `ip` the `inet` column rejects, because the typed
catalog makes the old over-long-action induction unrepresentable.

### 23.2 Coverage audit: two gaps found and closed, two non-events decided

Every catalog action was checked at its site. Already recorded correctly:
`auth.login` (mobile signup/login, console register/complete-login),
`auth.logout` (all three session-ending paths), `auth.logout_all`
(logout-all, password reset via `revokeAllForUser`, password change's
others with `scope: 'other_sessions'`), `auth.refresh_reuse`,
`auth.password_reset`, `auth.password_change`, `auth.recovery_code_used`,
`auth.mfa_enrolled` (on confirm, in the confirm transaction),
`user.status_change`, `user.delete_account`, `auth.admin_created`, and
console `auth.login_failed`/`auth.login_blocked` (wrong password;
locked/suspended/non-active). Two gaps were closed:

- **Mobile `auth.login_blocked` was missing.** A proved-OTP refusal on
  account state (suspended, non-active, console role on the mobile
  surface) now audits with the reason in the trail only; the caller's
  answer is unchanged. This mirrors the console login's blocked rows.
- **Second-factor failures were not audited.** A wrong/replayed TOTP code
  or a wrong/spent recovery code now writes `auth.login_failed` with
  `method: 'totp' | 'recovery_code'` (and `reason: 'replay'`) — the
  password step was already proved, so the failure is attributable, and
  the presented code never enters the row.

Decided non-events, recorded here so they are not re-litigated as gaps:
an unknown console identifier and a wrong mobile OTP write no audit row
(no proved identity to attribute, and an unauthenticated caller must not
be able to flood the append-only trail; the rate limiter and the OTP
attempt counters are the record). A wrong current password on
password-change is likewise not `login_failed` — it is not a login, it is
rate-limited per user, and inventing a catalog action for it was out of
scope; revisit if credential-stuffing against stolen sessions becomes a
concern.

### 23.3 The matrix is derived, and its expectations are tables that must be completed

`test/role-matrix.e2e.test.ts` (not the spec's `.e2e-spec.ts`: the repo
convention `*.e2e.test.ts` is the only pattern both vitest configs
include, so the suite runs in the plain `test` gate too). Operations and
`x-roles` come from `buildOpenApiDocument()` generated fresh in the test.
28 operations: 11 public, 17 non-public. The public set must equal an
explicit allowlist exactly; the allowed-empty-body expectation table must
cover exactly the non-public set — a new route fails until someone
decides its public/allowed behaviour on purpose. Per non-public
operation: no token → 401, each wrong role → 403, and **each allowed
role** (not just the first — an `any` route that quietly became
admin-only has no wrong-role call to catch it) with an empty body →
the exact recorded status (200/204/404/422, never a guard's 401/403).
Wrong-role is 403 everywhere today, including id-scoped addresses:
`RolesGuard` precedes the service, so hide-existence 404 is the
allowed-role cross-user answer (§19.5, T2.15), never the wrong-role one;
`WRONG_ROLE_OVERRIDES` exists, empty, for a future exception with a
reason. Destructive allowed calls (logout, logout-all, console logout,
DELETE /me, enroll start) run on disposable users/sessions.

The enrollment routes are encoded precisely, not waved through:
enroll/start with no credential reaches the service and answers 401
`UNAUTHORIZED`; enroll/confirm with an empty body is refused by the
validation pipe first (422), and with a well-shaped body and no
credential answers the service's 401 — both asserted. A wrong-role
session on either is the guard's 403.

With `etarkari_test` reachable, fixtures are one real user per role with
sessions minted through `SessionService.issue` (real refresh rows, role
read from the DB). Without a database the deny side still runs on
identically-signed `TokenService` tokens for synthetic ids — the guards
never read the user row, so a guard regression cannot hide behind a
skip; the allowed-role and audit-actor sides skip cleanly. Each call
carries its own `X-Forwarded-For` (trust-proxy set as `main.ts` sets it)
so no rate limiter decides a matrix answer.

### 23.4 Audit-actor and secret-free spot checks

In the same suite, against the real database: an admin status change
through the API leaves exactly one `user.status_change` row with
`actor_user_id` = the admin (never null), `old_data {status:'active'}`,
reason in `new_data`, and a non-null `ip_address`; a wrong console
password leaves one `auth.login_failed` row containing neither the wrong
nor the real password; a suspended mobile login (code issued while
active, then suspended — §17 ordering) leaves one `auth.login_blocked`
row with `reason: 'suspended'` and no OTP code. No routes were added
and no `x-roles` was wrong, so `openapi.json` is untouched
(`openapi:check` green).

### 23.5 Test counts at the end of T2.18

PostgreSQL was reachable, so the matrix and audit suites ran for real
against `etarkari_test`; they skip the DB sides cleanly without it.

```
@etarkari/shared                      51 passed
@etarkari/api     85 files           1105 passed, 19 skipped
  of which         role-matrix.e2e (28 ops: 17 no-token, 36 wrong-role,
                     49 allowed-role, 3 audit-actor/secret-free)  109
                   audit catalog (unit)                            2
                   audit.service.integration (real database)       6
pnpm lint, pnpm typecheck, test:e2e (196 passed), openapi:check: all green
```

---

#### T2.19 — Typed client and shared contracts

### 24.1 The generator is vendored, not `openapi-typescript` — and no dependency was added

The spec names `openapi-typescript` as a new devDependency of
`packages/shared`. It is not in the tree (not even transitively), and adding
it means `package.json` and `pnpm-lock.yaml` moving together or CI's
`pnpm install --frozen-lockfile` breaks. `pnpm add` still cannot rewrite the
lockfile in this workspace (the `chown` `EPERM` from §22.1), and the
scratch-copy transplant used for BullMQ is a manual, error-prone operation
to perform for a pure JSON-to-TypeScript transform over a document this repo
generates itself from Zod schemas. The safest option was to vendor the
transform: `packages/shared/scripts/generate-api-types.mjs`, Node built-ins
only, zero new dependencies, lockfile untouched (verified: no lockfile
diff). Whoever later wants the real tool on a normal filesystem can swap it
in as a generator change, because the output shape deliberately mirrors
`openapi-typescript` — `paths`, `components`, `operations` interfaces with
descriptions as JSDoc. The one addition is `OPERATION_ROUTES`, the runtime
`operationId -> { method, path }` table the fetch wrapper dispatches on;
types alone cannot make a request, and `openapi-typescript` would have left
that table to be hand-maintained next to the generated types, free to drift.

Determinism is stronger than "same input file, same output": paths, schemas,
operations, properties, parameters and status codes are all sorted before
emission (enum/union member order is preserved — that order is authored
meaning), so the output is a function of the document's content, not its key
order. A unit test deep-shuffles the fixture's keys and asserts identical
output; another regenerates from the committed `apps/api/openapi.json` and
asserts byte-for-byte equality with the committed `generated.ts` (2,474
lines, 22 paths, 28 operations, 41 schemas). `generated.ts` is in
`.prettierignore` for the same reason `openapi.json` is (§12.8): the
generator owns its formatting, or the CI drift diff fails on a file nobody
edited.

Scope is explicit and fails loudly. Supported: `$ref` into
`components/{schemas,parameters,responses,requestBodies}`,
`allOf`/`anyOf`/`oneOf`, `enum`, `const`, type arrays including `"null"`,
objects with required/optional properties and `additionalProperties` as a
schema/`false`/absent, arrays, primitives. Annotation-only `allOf` members
(the 422 responses pair the error envelope with a description/example
member) are dropped rather than intersected with `unknown`. Constructs that
would change the type but are not modelled — `not`, `patternProperties`,
`prefixItems`, `if`/`then`, discriminators, a missing or duplicated
`operationId`, a path template that disagrees with its declared path
parameters — throw with the offending location. A generator that guesses
emits a wrong type that compiles; one that stops lands the failure on the
person adding the schema, who extends the generator in the same change.

### 24.2 The client: two call shapes, one implementation, one failure type

`createApiClient({ baseUrl, getAccessToken?, getCsrfToken?, credentials?,
headers?, fetch? })` in `packages/shared/src/api-types/client.ts`, exported
from `@etarkari/shared/api-types` and flat from the package root. Calls come
in two shapes over one implementation: `api.operations.getAddress({ path:
{ id } })` (autocomplete lists every endpoint) and `api.request('requestOtp',
{ body })` for code holding the operation id in a variable. Options are
derived from the generated operation type — `path`/`query`/`headers`/`body`
are required exactly when the document requires them, the options argument
itself may be omitted when nothing is required (`api.operations.getHealth()`),
and the resolved value is the operation's 2xx JSON body (`void` for 204;
`getReadiness` resolves the 200 report, not the 503 one). Fetch is a
structural seam (`ApiFetch`), not DOM lib types, so one build serves the
Next.js console, Expo and Node; tests inject a fake. The access token is
read fresh per call so a refresh between calls is picked up; cookie
console calls pass `credentials: 'include'` and `getCsrfToken`, sent as
`X-CSRF-Token` on unsafe methods only (§7.4). Path parameters are
URL-encoded and a missing one throws before any request; query values
serialize with arrays repeated and nullish values skipped (no current
operation takes query parameters — the transport is ready for the first
list endpoint). No current operation declares header or cookie parameters
either; header parameters are typed into `options.headers` when they
appear, cookie parameters remain the platform's business via `credentials`.

Every failure rejects with `ApiClientError`. With the error envelope,
`code`/`messageKey`/`params`/`requestId` are verbatim and `Retry-After` is
exposed as `retryAfterSeconds`; `Error.message` is the `messageKey`, never
user text. Two answers have no envelope and are mapped onto the same shape
so callers handle exactly one failure type: a non-envelope HTTP error
(`GET /ready` answering 503 with the readiness report is the live example)
keeps its real `status` and parsed `body` with `code` falling back to
`INTERNAL_ERROR` — the same fallback covers an envelope whose code this
build does not know yet, with the raw body preserved for forward
compatibility — and a transport failure gets `status: 0` with the original
error on `cause`. An abort rethrows untouched, and a non-JSON body is
treated as contract drift (a proxy error page) rather than handed to the
caller typed as the operation's response. Compile-time shape assertions
live in `client.typecheck.ts`: typechecked with the rest of `src`, never
imported or bundled, because vitest strips types and test files are
excluded from the shared tsconfig — the negative cases are
`@ts-expect-error` lines that become errors themselves if the contract
loosens.

### 24.3 Error dictionaries: typed export plus a standalone check

`errorMessages: Record<Language, Record<ErrorCode, string>>` and
`translateError(code, language, params?)` are exported from the i18n entry.
The `Record<ErrorCode, string>` annotation is the compile-time half of the
contract: a new code without both strings fails shared typecheck.
`pnpm shared:check-i18n` (root script, delegating to
`packages/shared/scripts/check-i18n.mjs`) is the standalone/CI half: it
parses `ERROR_CODES` from the constants source — so it needs no build — and
fails on a missing or empty `en`/`ne` string or an orphan `errors.*` key
(an orphan hides a rename; the constants test already forbade it, this
fails earlier with a plainer message). A test asserts the source parse
agrees with the imported constant, so the parser cannot silently drift from
the real list. All 46 codes currently pass. No Nepali strings were added or
changed in this task, so nothing new needs human review.

CI's quality job gains two steps after "OpenAPI document is current":
regenerate the client types and `git diff --exit-code` the generated file
(regenerating after the export step means a schema change that was exported
but not regenerated, or a hand edit, fails with the diff visible), then
`pnpm shared:check-i18n`. CI itself was not run here; the workflow YAML was
validated with a parser and both commands were run locally in the same
order. One pre-existing problem was measured and left alone as out of
scope: `pnpm format:check` fails on `main` today on two untouched files
(`apps/api/src/openapi/schemas/{console,mobile}-auth.schema.ts`, verified
against HEAD), which stops the quality job before the new steps until
someone runs Prettier on them.

### 24.4 Test counts at the end of T2.19

```
@etarkari/shared                      85 passed (was 51)
  of which         client (unit, fake fetch)           17
                   generate-api-types (unit)            9
                   check-i18n (unit)                    5
                   i18n error dictionaries (new)        3
@etarkari/api     test:unit          770 passed, 19 skipped (api untouched;
                                     run as a shared-dependency check)
pnpm lint, pnpm typecheck (all 6 packages incl. admin + mobile explicitly),
shared build (tsup, ESM+CJS+dts), shared:check-i18n (46 codes),
check:api-types, generator byte-for-byte reproducibility: all green
pnpm format:check: 2 pre-existing failures on HEAD, none introduced (24.3)
```

No routes, schemas or error codes changed, so `apps/api/openapi.json` is
untouched; no migrations; no dependency or lockfile changes.

---

#### T2.20 — Documentation and final verification (Phase 2 exit)

### 25.1 What was written

- `apps/api/README.md` (new): how to run, the full 44-variable env table
  checked against `env.schema.ts` and `.env.example` (the two lists are
  identical, pinned by test), Mermaid sequence diagrams for mobile OTP,
  console password+MFA and refresh rotation, the rate-limit table from
  `rate-limit.rules.ts` plus the env-tuned OTP/SMS caps, the error-code
  table generated from `packages/shared` constants + `en.json` (46 codes,
  verified complete against `API_ERROR_STATUS` and both dictionaries),
  create-admin, tests (unit/e2e/db, `TEST_DATABASE_URL`, skip behaviour),
  jobs, and OpenAPI/client regeneration.
- Root `README.md`: rewritten from Phase 0 to the actual Phase 2 state —
  status table with test counts, an explicit "does not exist yet" list
  (catalog/orders/payments, real SMS, client UI, push sending, live-Redis
  verification), actual requirements (Node 26 pinned, pnpm 9.12.0, CI
  PostgreSQL 15/16 + PostGIS 3.4, Redis required only in production), the
  full quality-gate list including `format:check`, `shared:check-i18n`,
  `openapi:check` and `check:api-types`, and the ground rules unchanged.
  The duplicated API env table was replaced by a pointer to
  `apps/api/README.md#environment` so the two cannot drift.
- ADRs `0007`–`0020` in `docs/decisions/`, existing format
  (Context/Decision/Consequences/Alternatives rejected): D1 `pg` no ORM,
  D2 Zod validation, D3 pino, D4 `jose` (divergence from `@nestjs/jwt`
  recorded), D5 refresh rotation, D8 TOTP on `node:crypto` (divergence
  from `otplib` recorded), D9 cache port, D10 cookie-vs-bearer, D11 signup
  roles, D12 Vitest, plus guards/`x-roles` single source, the vendored
  api-types generator, the BullMQ/timer job runner, and D7 OTP HMAC storage
  (ADR 0006 already covered D6 Argon2id and primitive selection, so it is
  cross-referenced, not duplicated). `docs/README.md` indexes all twenty
  ADRs and maps D1–D12 to them.

### 25.2 One Phase 2 bug found by verification, fixed

The first forced full test run failed one test:
`jobs.integration > drift-check alerts when inventory disagrees with the
ledger` — `expected undefined to be defined` picking an inventory row.
Cause: the test assumed a seeded/existing inventory row, but
`pnpm db:test-create` leaves an empty, unseeded schema (spec §9); it had
been passing only when a seed or another suite created inventory first —
an order dependence, i.e. a Phase 2 test bug. Fix (test only, no product
code): when no non-drifted inventory row exists, the test builds its own
fixture (store owner + store + product via the owner connection; inventory
auto-created at zero), bumps it, and deletes the store in `finally`
(cascading to product/inventory). Proven standalone on the empty test
database (5/5) and in the forced full run below on a freshly created
`etarkari_test`.

### 25.3 Final verification matrix (exact results)

Environment: PostgreSQL 16 + PostGIS at `127.0.0.1:5433`, `etarkari` +
`etarkari_test` present, **no Redis**, Node v24.22.1, pnpm 9.12.0.
`pnpm install` was not run (filesystem `EPERM`, §22.1/§24.1); the existing
`node_modules` was used. Turbo caches were bypassed for test and build
(`--force`) so counts are real runs, not replays; lint/typecheck replayed
unchanged packages from cache (5/6) and re-ran the API.

| Command                                                       | Result                                                                                                                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                                   | exit 0, 6/6 tasks                                                                                                                                                               |
| `pnpm typecheck`                                              | exit 0, 6/6 tasks                                                                                                                                                               |
| `pnpm format:check`                                           | exit 0, "All matched files use Prettier code style!"                                                                                                                            |
| `pnpm exec turbo run test --force` (on fresh `etarkari_test`) | exit 0; `@etarkari/api` 85 files **1105 passed, 19 skipped** (1124); `@etarkari/shared` 8 files **85 passed**; admin/web/mobile **no test files** (`--passWithNoTests`, exit 0) |
| `pnpm db:test-create && pnpm --filter @etarkari/api test:e2e` | exit 0; 11 files **196 passed**                                                                                                                                                 |
| `pnpm shared:check-i18n`                                      | exit 0, "46 error codes, each with en + ne strings"                                                                                                                             |
| `pnpm --filter @etarkari/api openapi:check`                   | exit 0, "openapi.json is up to date" (22 paths, 28 operations)                                                                                                                  |
| `pnpm --filter @etarkari/shared check:api-types`              | exit 0, "generated.ts is up to date"                                                                                                                                            |
| `pnpm secrets:scan`                                           | exit 0, built-in pattern scan (gitleaks not installed), 8 rules, **0 findings**                                                                                                 |
| `pnpm db:verify`                                              | exit 0; 3 migrations, seed, **157 SQL assertions passed, 0 failed** (135 `sql_tests_v5` + 22 `0003_auth_additions`), **hardening 14/14**, **concurrency 9/9**                   |
| `pnpm exec turbo run build --force`                           | exit 0, 5/5 tasks uncached: shared, api, admin, web, mobile (Expo web export, 795 modules)                                                                                      |
| `pnpm build` (final tree, after docs)                         | exit 0, 5/5 tasks                                                                                                                                                               |

The 19 skipped API tests are exactly the Redis cache-adapter contract
(`cache-store.contract.test.ts`: 35 tests, 19 skipped, log line "Redis at
redis://127.0.0.1:6379 unreachable; the Redis adapter contract is
skipped"). No database suite skipped: PostgreSQL was reachable throughout.
`pnpm db:verify` rebuilt and reseeded the dev database as intended; it is
left in the clean seeded state. `etarkari_test` was recreated fresh for the
e2e and full-test runs and left as a clean schema-only database.

### 25.4 Manual smoke (spec §9 sequence, real HTTP)

Built API (`node apps/api/dist/main.js`) booted against a freshly created
`etarkari_test` with `DEV_FIXED_OTP` set, `SMS_PROVIDER=log`,
`RUN_JOBS=false`, no Redis; driven by a script over HTTP; statuses only
recorded, no secrets printed; server killed afterwards (port verified
closed). Logout was proven on a second session so the first session remained
live for the suspend check.

```
GET  /health                                            -> 200
POST /api/v1/auth/otp/request (signup)                  -> 200
POST /api/v1/auth/otp/verify (signup customer)          -> 200
GET  /api/v1/me                                         -> 200
POST /api/v1/me/addresses                               -> 201
POST /api/v1/auth/refresh (rotation)                    -> 200
POST /api/v1/auth/otp/request (login, 2nd session)      -> 200
POST /api/v1/auth/otp/verify (login)                    -> 200
POST /api/v1/auth/logout (2nd session)                  -> 204
GET  /api/v1/me with logged-out token                   -> 401
create-admin CLI (password via stdin)                   -> exit 0
POST /api/v1/auth/console/login                         -> 200 mfaEnrollmentRequired=true
POST /api/v1/auth/console/totp/enroll/start             -> 200
POST /api/v1/auth/console/totp/enroll/confirm           -> 200 recoveryCodes=10
POST /api/v1/auth/console/login                         -> 200 mfaRequired=true
POST /api/v1/auth/console/login/totp                    -> 200 cookies et_at,et_csrf,et_rt
PATCH /api/v1/admin/users/:id/status (suspend)          -> 200
GET  /api/v1/me as suspended customer                   -> 401
SMOKE: ALL PASS
```

The TOTP codes were computed from the enrollment secret with `node:crypto`
(HMAC-SHA1, RFC 6238); the login code used the next step, inside the ±1
window and not a replay of the confirming code. The API log from the smoke
contains no unmasked phone number and no OTP code (checked by grep).

### 25.5 Definition of done (§12) audit

- [x] **Migration `0003` applied; SQL tests green; hardening 14/14** —
      `pnpm db:verify`: 3 migrations, 157/157 SQL assertions, hardening 14/14,
      concurrency 9/9 (§25.3).
- [x] **Config validation blocks unsafe production settings** — env schema
      cross-field refusals (§25.1, API README env table), covered by
      `env.schema.test.ts`; staging is treated as production-shaped.
- [x] **Login works for all five roles** — customer/rider OTP and
      store_owner/admin console flows in e2e; store_staff console login in
      unit + e2e fixtures; admin mandatory TOTP proven in e2e and the smoke
      (§25.4). Note: no route creates `store_staff` yet (Phase 3, ADR 0015) —
      the login path exists, the provisioning path does not.
- [x] **Refresh rotation with reuse detection; logout/logout-all immediate
      via deny-list** — session integration + mobile/console e2e; smoke logout
      → next call 401.
- [x] **OTP cooldown, per-phone/IP caps, SMS budget guard, brute-force
      lock, anti-enumeration** — OTP service/repository integration and mobile
      e2e (byte-identical request bodies); budget guard unit-tested including
      the Kathmandu-midnight boundary.
- [x] **Role-matrix test green over every route; missing `x-roles` fails
      the build** — matrix derives 28 operations from the generated document
      (196-test e2e gate); drift check at test time and boot (ADR 0017).
- [x] **Every write through `withTx`, audit rows carry the actor** — audit
      integration + role-matrix audit-actor checks (actor never null on user
      changes; secret-free rows). This is enforced by convention, tests and
      review, not by a type-level guarantee (ADR 0007).
- [x] **No secrets or unmasked phone numbers in logs, proven by test** —
      logger redaction test with sentinels against the real pino config;
      smoke log grep clean (§25.4). Caveat: redaction paths are enumerated, so
      a future secret-bearing field needs its paths added with a sentinel
      (ADR 0009).
- [x] **Profile, address book, device tokens, account deletion, admin
      suspend** — users-addresses and devices e2e; smoke covers address create
      and suspend → 401.
- [x] **Job runner active with OTP/refresh cleanup and drift check** —
      jobs integration against real PostgreSQL (timer mode here); ops docs in
      `docs/ops-jobs.md`. **Gap:** BullMQ mode has never run against a live
      Redis in this environment (fake-queue contract tests only, ADR 0019).
- [x] **OpenAPI exported; typed client and error dictionaries in shared;
      CI drift check on** — `openapi:check`, `check:api-types`,
      `shared:check-i18n` all green (§25.3); CI steps present in
      `.github/workflows/ci.yml`. **Gap:** CI itself was not run from here, and
      `pnpm install --frozen-lockfile` could not be verified in this workspace
      (filesystem `EPERM`, §22.1) — first CI run on the pushed branch is the
      proof.
- [x] **README and ADRs written; final verification commands all pass** —
      §25.1 and §25.3. The one failure found was fixed and re-proven (§25.2).

### 25.6 Honest gaps carried out of Phase 2

1. **Redis unverified live.** Cache adapter contract (19 tests) and BullMQ
   scheduling have never run against a real Redis here or in CI (no Redis
   service in the workflow). Production requires Redis, so the first
   staging deploy is also the first live test unless CI gains a service.
2. **SMS is a stub.** Only the `log` provider exists; vendor choice,
   sender id and delivery reports are owner decisions (spec §11). OTP
   delivery to a real phone has never happened.
3. **Nepali copy unreviewed.** All `errors.*` strings and the OTP template
   exist in Nepali and are completeness-checked, but no human Nepali review
   has happened (spec §11).
4. **Recovery codes accumulate across TOTP rotation** — previous
   enrollment's codes cannot be revoked by `app_backend`; needs a migration
   with a `SECURITY DEFINER` revoke function (ADR 0012, §18.5).
5. **Frozen install / CI unproven from this workspace** — lockfile was
   transplanted for BullMQ (§22.1) and the generator vendored to avoid
   touching it (§24.1); `pnpm install --frozen-lockfile` and the full CI
   pipeline must pass on a normal filesystem.
6. **Clients are shells.** Admin/web/mobile build and typecheck but contain
   no product screens and no tests; the typed client has no consumer yet.
7. **Owner decisions still open** (spec §11): admin bootstrap handover,
   retention periods, rider/store-owner account-deletion policy, hosting
   and who runs the owner-role partition cron.
