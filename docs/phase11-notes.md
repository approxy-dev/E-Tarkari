# Phase 11 notes — Hardening, deployment, launch

Recorded task by task as Phase 11 lands, in the style of
[`phase10-notes.md`](./phase10-notes.md): decisions where the roadmap
was silent, traps found by checking the running system, and exact
verification counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §13.

Date: 2026-12-14
Branch: `main`
Base commit: `95cb54f` (Phase 10 exit verification)

---

## 1. T11.01 — CI truth

Roadmap acceptance: _CI green from clean clone; 19 previously-skipped
Redis tests run._ GitHub pushes are still blocked from this
environment, so the first hosted run is an owner action (§1.6); what
could be proven locally was proven against a clean scratch copy, a
real Redis, and the exact commands CI will run.

### 1.1 Pipeline map (`.github/workflows/ci.yml`)

Three jobs, all `ubuntu-latest`, 30-minute timeouts, concurrency
cancel-in-progress, `permissions: contents: read`, no repository
secrets (every credential in the file is a published development
placeholder for an ephemeral service container, so fork PRs run the
full pipeline). Every job: checkout → pnpm 9.12.0
(`packageManager` pin) → Node from `.nvmrc` with pnpm cache keyed on
`pnpm-lock.yaml` → `pnpm install --frozen-lockfile`.

| Job        | Services                        | Proves                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quality`  | Redis 7 (`redis:7-alpine`)      | Prettier, lint, typecheck (6/6 packages), unit tests all packages, Redis contract + live BullMQ named explicitly with a `36 passed (36)` count assertion, OpenAPI + generated client types current, error-code i18n (en+ne) and table current, secret scan |
| `database` | PostGIS PG **16 and 15** matrix | `pnpm db:verify` (reset → migrate → seed → SQL suites → hardening → concurrency), then API e2e + `db.service.integration` against a fresh `etarkari_test`                                                                                                  |
| `build`    | —                               | `pnpm build` (turbo: shared, api, web, admin, mobile web export), `expo config` resolves, Android JS bundle exports (`dist-android/metadata.json`)                                                                                                         |

Changes from the Phase 2 workflow: Redis service + `TEST_REDIS_URL`
in `quality`; the count-asserted Redis step; error-code table check;
`db:verify` replacing the hand-unrolled migrate/seed/test/hardening/
concurrency steps; the whole `build` job; timeouts; read-only
permissions; cache-dependency-path. `.nvmrc` aligned to `26.4.0` —
it said `26` while `.node-version` said `26.4.0`, so CI and local
pinned different Nodes; engines remain `>=20`.

Two traps the wiring had to avoid:

- **`db:verify` on a GitHub runner would have raced itself.**
  `db.mjs` auto-detects Docker, runners have Docker, and the repo
  root has a compose file — so verify → reset → up would start a
  compose PostGIS competing with the service container for :5432.
  `ETARKARI_DB_NO_DOCKER=1` (new, `scripts/db.mjs`) forces the
  local-server path; CI sets it. Local behaviour is unchanged.
- **A skipped Redis suite looks exactly like a passing one.** Both
  Redis suites now fail loud when `TEST_REDIS_URL` is set but
  unreachable, and the named CI step greps the exact count. Update
  the count in the workflow when the contract grows.

### 1.2 The 19 Redis tests had never run — two bugs found live

Redis 7.0.15 was obtained without a system install (apt `.deb`
download + extract to scratch, same recipe as the local PostgreSQL;
no apt cache entry existed, the mirror was reachable) and run on
:16379. First run of the cache contract against it: **16 passed, 19
skipped — with Redis up.** The probe lived in `beforeAll`, but
`describe.skipIf` is evaluated at collection time, so the Redis half
was skipped unconditionally, in every environment, since Phase 2.
Fixed by probing at collection time (top-level await, the
`jobs.integration.test.ts` pattern) plus the fail-loud guard above.

That unmasked a second bug: `RedisCacheStore.set/incrWithTtl` were
`async`, so the TTL assertion threw as a rejected promise instead of
synchronously like `MemoryCacheStore` — a caller that does not await
never sees it. Both are now non-`async` wrappers that assert before
returning the client promise. Result: **35/35 contract tests live**
(16 memory + 19 Redis), 16 + 19 skipped with no server and no
`TEST_REDIS_URL`, hard failure with `TEST_REDIS_URL` set to a dead
port.

BullMQ had no live test at all (fake-factory contract only). New
`bullmq-job-runner.live.test.ts`, same skip/fail-loud discipline:
registers a scheduler on a unique key prefix, enqueues, asserts
exactly one manual run. Live finding recorded in the test: BullMQ
fires a newly registered scheduler's first iteration immediately,
whatever the interval — the test baselines that run before counting
the enqueue. **36/36** for the two suites together, which is the
count CI asserts. Staging behaviour (cadence over hours, restart
upsert, `RUN_JOBS` single-instance) remains T11.02.

### 1.3 Lockfile truth and the 8 absent mobile packages

`pnpm install` in the repo still EPERMs on lockfile chown, so the
proof ran in a scratch copy (manifests + full tree, no
`node_modules`, no `.env`; scratch under `~/workspace` because
`/tmp` is a 512M tmpfs at ~95% with the local PG data on it):

1. Clean copy, current lockfile: `pnpm install --frozen-lockfile`
   green (1,081 packages, all from the local store).
2. The 8 packages from phase10-notes §10.2 added to
   `apps/mobile/package.json` at their exact SDK-bundled versions —
   `expo-secure-store ~58.0.4`, `expo-notifications ~58.1.11`,
   `expo-device ~58.0.5`, `expo-location ~58.0.24`,
   `expo-image-picker ~58.0.10`, `expo-crypto ~58.0.9`,
   `@react-native-community/netinfo 12.0.1`,
   `@react-native-async-storage/async-storage 2.2.0` — and the
   lockfile regenerated with `pnpm install --lockfile-only` in a
   manifests-only scratch on tmpfs (the one filesystem where the
   lockfile write does not EPERM; registry metadata/tarballs were
   reachable). The lockfile diff is pure additions (182 lines, no
   existing resolution moved).
3. Transplanted `package.json` + `pnpm-lock.yaml` into the full
   scratch copy, deleted `node_modules`, re-ran
   `pnpm install --frozen-lockfile`: green, 1,097 packages. Only
   then were the two files copied into the repo. The lockfile was
   never hand-edited.

Config that had to land with the install (phase10-notes §2.1/§3.1/
§4.1/§10.2): `app.json` plugins for `expo-secure-store`,
`expo-notifications` (icon, brand colour `#0B5D2E`, production
mode), `expo-location` (foreground-only, existing iOS string), and
`expo-image-picker` (existing camera/photo strings covering returns

- rider documents). `expo-crypto`, `expo-device`, NetInfo and
  AsyncStorage ship no config plugin. `extra.eas.projectId` is still
  absent on purpose — `eas init` is T11.06 and the app reports
  `no-project-id` until then.

`expo-secure-store` also closed its assigned code gap (§1.1):
`SecureStoreTokenStore` now backs the `TokenStore` interface
(guarded require, memory fallback where the native module is
unavailable — web — corrupt stored value treated as no session),
so a cold start restores the session through the `load()` call
app-provider already made. Tokens still never touch plaintext
storage. The other guarded seams (push, location, photo picker,
AsyncStorage persistence) activate unchanged now that the packages
exist; NetInfo connectivity wiring, `expo-device` `isDevice`, and
`expo-crypto` idempotency keys are present-but-unwired follow-ups,
not silently claimed here.

### 1.4 `.env.example` REDIS_URL trap

`apps/api/.env.example` shipped `REDIS_URL=redis://localhost:6379`
live: copying it verbatim on a machine without Redis points the API
at a dead server and OTP requests 500 instead of using the memory
store. The line is now commented out with the reason (an empty
value is not unset — the schema requires min length 1), matching
the `S3_*`/`SENTRY_DSN` pattern in the same file. Production still
refuses to boot without it.

### 1.5 Verification (exact)

- Scratch clean copy: frozen install green before (1,081 pkgs) and
  after (1,097 pkgs) the mobile additions; `pnpm build` 5/5 tasks
  (shared, api, web, admin, mobile web) with placeholder origins and
  no `.env`; `expo config --type public` resolves with the four new
  plugins; `expo export --platform android` produced a 3.6MB Hermes
  bundle + `metadata.json`.
- Repo gates: lint 6/6, typecheck 6/6, mobile tests 287 passed
  (11 files, +4 token-store), Redis suites 36/36 live against Redis
  7.0.15 and the CI grep assertion passes verbatim.
- Workflow YAML parses (python `yaml`); every embedded `run:` block
  passes `bash -n`. `actionlint`/`shellcheck` are not available
  offline and were not installed.
- Not run locally, by design: `pnpm db:verify` against the dev
  database (it resets it) and the hosted workflow itself.

### 1.6 Owner actions and known unknowns

1. **Push and watch the first run.** This is the acceptance step
   that cannot happen from here. Watch especially: Node 26.4.0
   availability on the runner image, `redis:7-alpine` /
   `postgis/postgis:*-3.4` pulls, and the `db:verify` reset path
   against a service container (proven by construction + the
   `ETARKARI_DB_NO_DOCKER` guard, not by a hosted run).
2. If the first run is green, record the run link here; T11.01 is
   then closed. If a job fails on runner specifics (image tags,
   Node patch), fix forward — the local proofs above isolate what
   is already known-good.
3. Local `node_modules` in this workspace still lacks the 8 mobile
   packages (install EPERM); repo gates pass without them because
   every seam is guarded, but the next environment that can install
   should, so local and CI package sets match.

---

## 2. T11.02 — Live Redis verification

Roadmap acceptance: _jobs fire once, on schedule, in staging logs._
No staging exists yet (hosting is T11.03), so the proof ran against a
real Redis 7.0.15 (the T11.01 deb-extract scratch, :16379, persistence
off) and three real API processes on the seeded dev database:
A :4101 and B :4102 both `RUN_JOBS=true` (the misconfiguration the
runbook forbids, started deliberately to measure it), C :4103
`RUN_JOBS=false`, plus a brief D with a different `REDIS_KEY_PREFIX`.
The environment had rotated since T11.01 (no PostgreSQL, no
`/tmp/api.env`): PostgreSQL 16.16 + PostGIS 3.4.2 was restored from
the apt-cache debs (extract to `/tmp/pgroot`, `postgis.control`
symlinks for the Ubuntu `-3` suffix, cluster `/tmp/pgdata` as a new
`postgres` user, :5432), migrated (20) and seeded. The staging
checklist mirroring this proof is in
[`runbooks/redis-jobs.md`](./runbooks/redis-jobs.md) §6.

### 2.1 Evidence (exact)

| Check                  | Result                                                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schedulers             | Exactly 13 after A **and** B registered (upsert, no stacking); intervals exact (`assignment-expiry` 15000, `drift-check` 900000, `otp-cleanup` 86400000, …)                                              |
| First iteration        | All 13 jobs finished once within ~1 min of boot (BullMQ fires a new scheduler immediately), split across A/B, each exactly once; C ran 0                                                                 |
| Cadence                | 15 s jobs once per tick across A+B (4 each in the first ~51 s incl. first iteration; 7 assignment-expiry by ~100 s); 60 s jobs 2 in the same window; zero `failed`                                       |
| Manual/delayed enqueue | `drift-check` enqueue executed exactly once (A); `upload-cleanup` delayed 4 s did not fire early, fired once                                                                                             |
| `RUN_JOBS=false`       | No queue/worker/timers, 0 job logs; still served traffic and enforced the shared deny-list                                                                                                               |
| Cache store            | Production `RedisCacheStore`: set/get/TTL (30→≤30), raw key `etarkari:t1102:k`, `incrWithTtl` 1,2 with TTL, 1 s expiry, `mget`, `del`, `ping`; contract suites 37/37 live (35 + 2 BullMQ)                |
| OTP verify limit       | 10×401 then 429, requests split A/B; `rl:route:otpVerify:phone:…` = 12, service counter `rl:otp:verify:…` = 10                                                                                           |
| Console login limit    | 10×401 then 429 split A/B; `rl:login:ip:…` = 12, `rl:login:id:<sha256>` = 12                                                                                                                             |
| OTP IP daily cap       | Cap 30 (env default, preserved): 28 allowed after 2 prior, then 429; `rl:otp:ip:127.0.0.1:2026-12-14` = 31                                                                                               |
| Deny-list              | Login A → logout A → `etarkari:deny:sid:<family>` TTL 900; access token 401 on B **and** C; refresh after logout 401                                                                                     |
| Refresh reuse          | Rotate on B, replay old on A → 401 `REFRESH_REUSED`; family access token 401 on B; current refresh also revoked; 2 deny keys                                                                             |
| Prefix isolation       | D (`etarkari-t1102:`) got its own 13 schedulers + 13 first runs; main prefix untouched at 13; D's keys cleaned after                                                                                     |
| `FLUSHALL`             | API served, `/ready` 200; deny-list gone (revoked token 200, bounded by 900 s access TTL); rate counters reset (429→401); **schedulers deleted — 0 job runs in 35 s, no recovery** (bug, §2.2)           |
| Redis shutdown         | `/health` 200, `/ready` 503 `redis: down`; deny fail-open (200, 14 ms); rate limits fail open; public routes 200; **OTP request 500** (bug, §2.2); BullMQ error logs ~102 lines/min/instance (bug, §2.2) |
| Redis return (empty)   | `/ready` 200 immediately, cache reconnected, schedulers back to 13 within 5 s (queued upserts) / ≤60 s (re-registration tick); deny entry lost with the data                                             |
| Keyspace size          | ~1.8 MB, 46–111 keys, 10 clients for 3 instances + probes                                                                                                                                                |

### 2.2 Bugs found live, fixed with tests

1. **Scheduler loss on Redis data loss was permanent.** The
   schedulers live in Redis; a flush/failover deletes them while
   every process stays healthy and no error is logged — jobs simply
   never fire again until an API restart. Fix: `BullMqJobRunner`
   re-asserts registration every 60 s (`REREGISTER_INTERVAL_MS`,
   unref'd, cleared on stop, recovery logged once). Re-upsert was
   verified cadence-neutral live (existing `next` unchanged), so the
   tick is pure self-heal. Proof: unit tests (fake timers:
   re-register ticks, stop halts, failure→recovery logged once), a
   new live test (wipe the run's keys, scheduler re-registers and
   runs), and the real API healing ~52 s after `FLUSHALL` with no
   restart. CI Redis count assertion updated 36→37.
2. **OTP request/verify failed closed.** The cooldown cache calls in
   `OtpService` were unguarded: Redis down → OTP request 500, and a
   correct verify 500'd _after_ consuming the code. Every other
   cache consumer (limiter, deny-list, SMS budget) fails open with
   the database as backstop. Cooldown read/set/clear are now
   best-effort and logged; OTP login works end-to-end with Redis
   down (measured 200/200 after the fix). Two unit tests with a
   throwing cache.
3. **BullMQ error-log flood.** Queue/worker `error` events were
   logged unthrottled: 34 + 68 lines in ~1 minute per instance
   during the shutdown drill (cache store already throttles to
   1/min). Now one line a minute per object; measured 1 + 1 after
   the fix. Unit test with captured handlers + fake timers.

No other subsystem changed posture: rate limits, deny-list and SMS
budget fail open by documented design, bounded by PostgreSQL caps
and the 900 s access TTL; `/ready` fails closed (503) so a load
balancer drains the instance. That table is now the runbook §4.

### 2.3 Runbook

[`runbooks/redis-jobs.md`](./runbooks/redis-jobs.md): `RUN_JOBS`
single-instance rule (with the measured two-instance safety net and
its limits), Redis config (`noeviction` required with rationale —
eviction would silently delete schedulers/deny entries; AOF
everysec; prefix isolation; sizing), monitoring keys and alerts
(scheduler count = 13, 15 s job heartbeat), per-subsystem Redis-down
symptoms, incident steps, and the 9-step staging checklist.

### 2.4 Verification and environment state

- Gates: lint 6/6, typecheck 6/6, prettier clean (see task report
  for exact commands); API unit suites for jobs/auth/cache green
  including 5 new tests (2 re-registration, 1 throttle, 2 OTP
  cache-down) and the new live heal test; Redis suites **37/37**
  live against Redis 7.0.15.
- Final state: proof instances A/B/C/D stopped; a single dev API
  restored on :4000 **without** `REDIS_URL` (timer-mode jobs,
  memory cache — the pre-existing dev shape, so later smokes are
  unchanged), `/tmp/api.env` recreated from `.env.example` with dev
  placeholders and default OTP caps (10/phone, 30/IP); Redis left
  running on :16379 (persistence off, scratch) and PostgreSQL on
  :5432 with the seeded dev database, both documented here for
  T11.03.
- Owner actions: none for this task. Staging repetition of the
  checklist (§6 of the runbook) happens when T11.03 provides
  hosting; the first hosted CI run (T11.01) now asserts 37.

---

## 3. T11.03 — Deployment

Roadmap acceptance: _staging deploy from tag; rollback rehearsed._
No hosting account, domain, or Docker daemon exists in this
environment, so everything credential-free was built and the
acceptance was proxied locally (§3.3); the first real staging deploy
is an owner action (§3.4). Design: ADR 0024; procedure:
[`runbooks/deploy.md`](./runbooks/deploy.md).

### 3.1 What landed

- **Images** (`apps/{api,web,admin}/Dockerfile`, context = repo
  root, `.dockerignore` excludes secrets/build output): multi-stage,
  pnpm 9.12.0 pinned, `--frozen-lockfile`, non-root `node`,
  healthchecks (`/health` for api, `/` for the Next apps). Web/admin
  use Next `output: 'standalone'` (new in both `next.config.ts`,
  tracing root = repo root); `NEXT_PUBLIC_*` origins are required
  build args via compose so an image cannot silently bake in the
  localhost fallbacks. The api image carries `dist`, migrations,
  `db/init`, `scripts/db.mjs`, and `postgresql-client`, so one
  artifact serves as api, worker, bootstrap, and migrate.
- **The hoisted-linker trap:** the repo `.npmrc` sets
  `node-linker=hoisted` for Expo/Metro. Measured in a scratch copy,
  a filtered production install under hoisting materialised the
  whole workspace (724 packages, including Next and Expo); with
  `--config.node-linker=isolated` the same install is 171 packages
  and no Next/Expo. All three Dockerfiles override the linker.
- **`docker-compose.prod.yml`:** caddy (only published ports
  80/443), web, admin, api (`RUN_JOBS=false`), worker (same image,
  `RUN_JOBS=true`, backend network only), one-shot `bootstrap`
  (superuser: roles/extensions/grants) → `migrate` (owner) gating
  api/worker via `service_completed_successfully`, PostGIS 16,
  Redis 7 (`noeviction`, AOF everysec, requirepass). Backend network
  `internal: true`; restart policies, log rotation, memory limits.
  Secrets split by blast radius: `deploy/.env.prod` (compose
  interpolation only, never mounted) vs `deploy/.env.api`
  (api/worker env_file); the API never receives owner/superuser
  passwords and `MIGRATION_DATABASE_URL` is absent from its
  environment. The dev init script (hardcoded published dev
  password) is never mounted in production.
- **`deploy/Caddyfile`:** domains + ACME email from env (no invented
  domain), automatic TLS, security headers via `header_down`,
  request-body caps (15 MB api — above the 10 MiB upload limit;
  5 MB web/admin), no websocket handling (polling by design, ADR
  0022). API trusts exactly one proxy hop.
- **ADR 0024 (recommendation, pending owner):** Hetzner Singapore
  VPS (compute/Caddy/Redis) + Neon Singapore PostgreSQL
  (PostGIS + PITR history), criteria matrix vs all-in-one VPS,
  Supabase Mumbai, AWS Mumbai, and PaaS Singapore; prices/latency
  labelled estimates to verify at signup; co-location rule
  (all-Singapore or all-Mumbai) and revisit triggers recorded.
- **`docs/runbooks/deploy.md`:** deploy-from-tag, full env/secret
  inventory (all 64 schema variables + compose/build vars, where
  set, rotation), migration-on-deploy owner procedure with
  expand-first rule, PITR ≥7-day requirement, rollback by image
  tag (migrations forward-only; restore is the incompatible case),
  managed-PostgreSQL compose override, smoke checklist, scaling
  (`api` replicas, one `worker`, pool math, Redis config).
- **`scripts/prod-boot-check.mjs`** (`pnpm smoke:prod-boot`) and a
  `scripts/db.mjs` production guard: `up`/`migrate` under
  `NODE_ENV=production|staging` refuse unset or dev-default role
  passwords.

### 3.2 Traps found by checking

- **SIGTERM exit code is signal termination, not 0.** The API
  closes the DB pool and exits in ~30–250 ms on SIGTERM, but the
  process ends by signal (code `null`). The first prod-boot-check
  run reported a false failure by treating `code === null` as
  "still running"; the check now tracks exit + signal. Docker's
  stop grace is ample either way.
- **Production boot requires naming stub providers.** With
  `SMS_PROVIDER=log`/`PUSH_PROVIDER=log`/`STORAGE_PROVIDER=local`
  refused, a production-shaped boot must select the fail-loud stubs
  (`sparrow`/`expo`/`s3` + dummy-shaped credentials). COD works;
  OTP delivery, uploads, and push answer `NOT_IMPLEMENTED` until
  T11.04/T11.05. A customer pilot therefore still needs the real
  SMS contract — recorded in the runbook §1, not papered over.
- **Local owner password is the published dev default**, so the new
  db.mjs guard correctly refused a production-mode migrate locally
  until the role password was temporarily rotated (then restored).

### 3.3 Verification (exact, local proxy)

No Docker/podman/hadolint in this environment; images were proven
by simulating their stages:

- Builds: shared, api, web, admin green; web/admin standalone
  layout `apps/<app>/server.js` as the Dockerfiles expect; baked
  `api.example.invalid` origin found in client chunks.
- Standalone runtime simulation (standalone + static + public,
  exactly the runtime COPY set): web `/` 307, `/en` 200; admin `/` 307. Repeated for web built under the isolated linker.
- API builder simulation in scratch (manifests-only copy, isolated
  filtered install, shared+api build) and runtime assembly
  (prod-deps `node_modules` + `apps/api/node_modules` symlinks +
  dists + migrations + db.mjs, 152 MB): production-mode boot
  `/health` up, SIGTERM exit ~37 ms; `node scripts/db.mjs migrate`
  from the assembled layout: 0 applied, 20 total.
- `pnpm smoke:prod-boot` against local PostgreSQL :5432 + Redis
  :16379, ephemeral generated secrets, `.invalid` provider hosts:
  **22/22 PASS** — unsafe prod env exits 1 naming REDIS_URL,
  SMS_PROVIDER, PUSH_PROVIDER, STORAGE_PROVIDER, SWAGGER_ENABLED,
  COOKIE_SECURE, DEV_FIXED_OTP, CORS_ORIGINS, with no secret value
  in output; complete prod-shaped env boots, `/ready` database+redis
  up, `/api/v1/app/config` 200 (`codEnabled=true`), `/docs` 404,
  SIGTERM shutdown. Deploy + rollback rehearsal = two consecutive
  runs (same artifact locally; tag swap is the host procedure).
  Worker mode (`RUN_JOBS=true`, isolated prefix): boot green, 13
  named BullMQ scheduler keys, keys cleaned after.
- Migration guard: production migrate with dev-default owner
  password refused (exit 1); with rotated password, 0 applied /
  20 total; password restored to dev default after.
- Seeded smoke on the dev API: `smoke:api` public + authenticated
  OTP leg **16 passed, 0 failed, 1 skipped** (cart read skipped:
  seed store id is not an RFC 4122 UUID — pre-existing).
- Static validation: compose + workflow YAML parse; 33 compose/
  Dockerfile/inventory invariants checked programmatically (only
  caddy publishes ports, backend internal, RUN_JOBS split, migrate
  gating, required interpolation vars all in the template, every
  Dockerfile multi-stage/non-root/healthchecked/frozen, all 64
  schema vars in the runbook inventory). `deploy/.env.prod` and
  `deploy/.env.api` are gitignored; templates are not.
- Gates: lint 6/6, typecheck 6/6, prettier clean on changed files,
  secrets scan 0 findings.

Not proven (needs Docker/host): actual image builds, compose
orchestration, Caddy TLS issuance, `COPY --from` symlink
preservation in BuildKit (layout simulated with `cp -rd`), and
registry/tag flow. First staging deploy must run the runbook §8
checklist plus `redis-jobs.md` §6 and record results here.

### 3.4 Owner actions

1. Create hosting accounts (ADR 0024 recommendation: Hetzner +
   Neon), register a domain, point DNS at the host.
2. Fill `deploy/.env.prod` + `deploy/.env.api` from the templates
   (generation recipes inside), `chmod 600`.
3. Verify at signup: Neon PostGIS extensions + `app_backend` role
   DDL + PITR retention ≥7 days + always-on compute; Hetzner
   Singapore pricing/traffic; measured Nepal→Singapore RTT.
4. First staging deploy from a tag + rollback rehearsal on the
   host; then production. Real SMS/storage/push contracts remain
   T11.04/T11.05 — pilot launch needs SMS at minimum.

---

## 4. T11.04 — Object storage live

Roadmap acceptance: _KYC document URL expires; product image loads
via CDN/public path._ No cloud account exists yet, so the adapter is
real and the acceptance was proven against a real S3-compatible
server (MinIO) plus a full API process; pointing it at the provider
bucket is the owner action (§4.4). Procedure:
[`runbooks/storage.md`](./runbooks/storage.md).

### 4.1 Design

- **Hand-rolled SigV4, no AWS SDK.** The SDK is not in the
  dependency tree and five operations do not justify its transitive
  weight. `src/storage/sigv4.ts` implements presigned URLs and
  header signing on `node:crypto`, pinned byte-for-byte to the two
  worked examples in the AWS documentation (presigned GET signature
  `aeeed9bb…`, ranged-GET Authorization signature `f0e8bdb8…`,
  canonical-request hash `7344ae5b…`).
- **Two-bucket split.** Private purposes always land in `S3_BUCKET`;
  public purposes in `S3_PUBLIC_BUCKET` when set, else the same
  bucket under purpose prefixes with a prefix-scoped public-read
  policy. Boot refuses public bucket = private bucket. Keys are
  identical in both layouts.
- **Presigned PUT binds content-type, content-length and the
  `etarkari-state=unconfirmed` tag** into the signature; confirm
  still verifies size + magic bytes server-side (HEAD + ranged GET)
  and retags `confirmed` before the row transitions. The bucket
  lifecycle rule expires only the unconfirmed tag after 2 days —
  a prefix rule could not tell a confirmed KYC document from an
  abandoned one. Layers: grant expiry (1 h) → hourly
  `upload-cleanup` job → lifecycle backstop.
- **Private download** is a presigned GET, TTL from
  `S3_SIGNED_DOWNLOAD_TTL_SECONDS` (schema-capped 30–300 s, adapter
  re-enforces ≤300). Difference from local: the minting actor is
  the mint-time audit row, not bound into the signature, and the
  fetch is unaudited (the provider serves it). The API signed route
  answers its one 404 under S3.
- **Config**: `S3_PUBLIC_BUCKET`, `S3_FORCE_PATH_STYLE` (virtual-host
  default for AWS; path style for MinIO/R2/B2),
  `S3_SIGNED_DOWNLOAD_TTL_SECONDS` added; plaintext endpoint refused
  outside loopback. Schema is now 67 variables; deploy inventory and
  both env templates updated. Logger redacts `*.uploadUrl` beside
  `*.signedUrl` (sentinel test) — presigned URLs are bearer
  capabilities in both directions; adapter errors name operation +
  provider code only, never key/URL/secret.
- `pnpm smoke:storage` (`scripts/storage-smoke.mjs`) is the owner
  acceptance check against any endpoint; objects are cleaned up,
  credentials/signed URLs never printed.

### 4.2 Proof (exact)

- Unit: SigV4 vectors 6/6; adapter contract vs an in-process fake
  S3 that recomputes signatures from received requests and enforces
  expiry/binding/policy shape 11/11 (grant→PUT→stat/prefix/stream,
  public anonymous 200 / private 403, presigned GET live→tampered
  403→expired 403, wrong type/size PUT 403, PUT grant expiry,
  delete idempotent, error mapping without key/secret, single-bucket
  and virtual-host layouts, tag lifecycle). Storage suites 34/34.
- Live MinIO (`RELEASE.2025-04-22`, GitHub binary to scratch,
  loopback :19000, path style, two buckets, §3 public policy + §5
  tag lifecycle applied to both): `smoke:storage` **14/14** —
  including KYC URL 403 after TTL and product image via public
  path. Tag readback verified (`unconfirmed` → `confirmed`);
  browser CORS preflight 204 reflecting origin with
  `content-type,x-amz-tagging` allowed. Findings recorded in the
  runbook: MinIO CE takes CORS from env, not the bucket API, and
  rejects an abort-multipart lifecycle rule with empty prefix
  (uploads are single PUT; rule omitted).
- Full stack: real API process (`STORAGE_PROVIDER=s3` → MinIO,
  seeded dev DB) HTTP proof **18/18**: OTP login, grant → presigned
  PUT direct to MinIO → confirm → `publicUrl` fetch 200, API public
  route streams from S3, rider document anonymous bucket GET 403 /
  owner download 200 / public route 404, API content PUT 422 under
  S3. Cleanup: unconfirmed grant backdated, API restarted with jobs
  on; `upload-cleanup finished rows=1 filesDeleted=1 filesFailed=0`,
  row and object both gone.
- Gates: lint 6/6, typecheck 6/6, prettier clean on changed files,
  secrets scan 0 findings, API unit **1818 passed / 21 skipped**
  (162 files), uploads + admin-riders e2e **15/15** against
  `etarkari_test`, `smoke:prod-boot` 22/22. Environment repair
  en route: the local cluster's `postgis.control` symlink chain
  pointed outside the extracted tree; repointed to the extracted
  `postgis-3.control` so `db:test-create` works.

### 4.3 Known limits

- Provider quirks beyond MinIO (R2 tag-filter lifecycle support,
  B2 addressing) are runbook-noted, not proven; the smoke is the
  check when the account exists.
- Confirm retag failure fails confirm (retryable by design); a
  provider without object tagging cannot use the lifecycle layer
  and relies on the cleanup job alone.

### 4.4 Owner actions

1. Create the storage account + two buckets (private/public),
   scoped API key, policies, CORS and lifecycle per
   `runbooks/storage.md` §§1–7; fill `deploy/.env.api` (+
   `NEXT_PUBLIC_IMAGE_BASE_URL` in `.env.prod` for the CDN origin).
2. Run `pnpm smoke:storage` against staging buckets; record the
   result here. That closes the acceptance on real infrastructure.

## 5. T11.05 — Provider go-live (SMS, eSewa/Khalti, push)

Roadmap acceptance: _providers live or fail-loud with owner steps
recorded; COD-only pilot valid._ No provider account or credential
exists, so every adapter below is implemented only against the
provider's public documented contract, gated by env credentials,
and disabled by default. Procedure:
[`runbooks/providers.md`](./runbooks/providers.md).

### 5.1 Sources (read 2026-12-14) and their limits

- **Sparrow SMS** — Sparrow's own API guide,
  <https://sparrowsms.com/blog/send-sms-with-sparrow-api/>
  (published 2025-11-11, updated 2025-11-18): form POST
  `token`/`from`/`to`/`text` to `api.sparrowsms.com/v2/sms/`,
  `to` a 10-digit mobile, success HTTP 200 + `response_code: 200`,
  errors HTTP 403 + `response_code` 1002/1008/1011/1013. The
  guide documents an incoming-SMS webhook but **no domestic
  delivery-receipt contract**, and shows plain HTTP — both are
  owner questions in the runbook, neither was guessed.
- **eSewa ePay v2** — <https://developer.esewa.com.np/pages/Epay>.
  Direct fetch of the page was rejected by eSewa's edge
  ("Request Rejected"); the contract was read from the official
  page's indexed content: signed form fields, HMAC-SHA256/base64
  over `total_amount,transaction_uuid,product_code`, base64
  success payload signed over
  `transaction_code,status,total_amount,transaction_uuid,product_code`,
  status-check API (`COMPLETE` the only paid verdict), sandbox
  hosts `rc-epay`/`rc.esewa.com.np`, UAT product code `EPAYTEST`.
  **No refund API is documented there**, so eSewa refund refuses
  `NOT_IMPLEMENTED` and stays pending for the dashboard. Printed
  example signatures in secondary sources do not reproduce, so
  tests compute fixture signatures independently from the
  documented algorithm.
- **Khalti ePayment** — <https://docs.khalti.com/checkout/diy-banking/>
  and <https://docs.khalti.com/api/refund/> read directly:
  `POST /api/v2/epayment/initiate/` + `/epayment/lookup/` with
  `Authorization: Key <secret>`, amounts in paisa, unsigned
  return parameters, only lookup `Completed` is success,
  cancelled/expired lookups answer HTTP 400 with the same JSON.
  Caveats: the refund page's extracted text omitted its endpoint
  table, so `POST /api/merchant-transaction/<id>/refund/` comes
  from secondary references summarising Khalti's docs; the
  partial-refund amount is "paisa" in text but decimal in the
  example; the Rs 10 minimum is corroborated but one official
  sample says Rs 100 for its flow. All three are mandatory
  sandbox proofs in the runbook before production.
- **Expo Push** — <https://docs.expo.dev/push-notifications/faq/>
  (updated 2026-11-02) read directly: `POST
https://exp.host/--/api/v2/push/send`, receipts at
  `/push/getReceipts`, 600 notifications/second/project,
  `DeviceNotRegistered` means stop sending, production builds
  need own APNs/FCM credentials. Batch/receipt limits (100
  messages/request, 1000 receipt ids/request, check ~15 min,
  cleared after 24 h) and ticket/receipt shapes come from
  summaries of Expo's sending-notifications guide; enhanced
  push security (`Authorization: Bearer`) likewise. Real
  delivery is owner-gated on the EAS project (T11.06).

### 5.2 What landed

- **Sparrow live** (`src/sms/adapters.ts`): documented form
  shape, E.164 → 10-digit recipient (foreign/malformed refused,
  never truncated), documented error mapping to stable codes,
  budget guard unchanged ahead of it. `SMS_PROVIDER=sparrow`
  boot-requires `SMS_API_KEY` + `SMS_SENDER_ID`;
  `SPARROW_BASE_URL` defaults to the documented endpoint and
  boot warns in production/staging while it is `http:`. Aakash
  stays a fail-loud stub.
- **eSewa live initiate/verify**: deterministic signed form
  (payment id as `transaction_uuid`), callback HMAC + status
  check, `PENDING`/`AMBIGUOUS` → 502 `PAYMENT_PROVIDER_UNAVAILABLE`
  (new shared error code, en/ne, README table regenerated to 91
  codes) with the payment left pending. Refund stub as above.
- **Khalti live initiate/lookup/refund**: paisa-exact, Rs 10
  floor before HTTP, lookup-only verdict, refund POST as §5.1.
- **Two-phase initiation** (the shape the Phase 5 port
  prescribed): transaction A writes the pending payment +
  method switch + audit; the provider call runs outside any
  transaction; transaction B binds `payments.provider_ref`
  (migration 0021: Khalti `pidx`, eSewa `transaction_uuid`,
  partial-unique per provider, frozen once decided by the
  payment guard trigger) or marks the attempt failed with a
  `payment.initiate` audit outcome. Replay/reuse re-answers
  Khalti's stored payment URL (no second live link) or
  re-signs eSewa's form; a crash between phases re-runs phase 2
  for the same row. Disabled providers refuse 501 after
  replay/payable judgement (paid/terminal/foreign keep their
  precise refusals) and write nothing. Order placement accepts
  `esewa`/`khalti` only when the provider is enabled.
- **Callback binding**: judgement refuses a callback whose
  provider reference does not match the stored one
  (`provider_ref_mismatch` audit, 409) — with Khalti's
  secret-key lookup this is what stops a `pidx` being replayed
  against another payment. Browser returns
  `GET /webhooks/payments/:provider/return` judge through the
  same service; `GET …/esewa/return/failure` judges nothing
  (no documented signed payload) and only lands the customer;
  `PAYMENT_RETURN_REDIRECT_URL` optionally 302s to the
  storefront with `paymentId` + `outcome`. OpenAPI regenerated
  (178 paths, +2), shared generated types regenerated
  (operation count 227 → 229).
- **Expo live** (`src/push/adapters.ts`): documented send +
  receipts, chunking at documented limits, ticket/receipt
  `DeviceNotRegistered` → prune, other ticket errors transient
  per device. Dispatcher batches via `sendBatch`, records
  tickets in `push_tickets` (0021; app role INSERT/SELECT/
  DELETE, no UPDATE); new `push-receipts` job every 15 min
  (first run ~12 min) resolves receipts and prunes dead
  devices, sweeping tickets past Expo's 24 h retention.
  `EXPO_ACCESS_TOKEN` sent when configured; boot warns while
  unset. FCM direct stays a stub.
- **Config/templates**: `ESEWA_BASE_URL`/`KHALTI_MERCHANT_ID`
  replaced by the documented sets (`ESEWA_FORM_URL`,
  `ESEWA_STATUS_URL`, `KHALTI_WEBSITE_URL`, …); enabled
  providers boot-require their full set and HTTPS URLs;
  empty template values read as unset. Public config publishes
  `esewaEnabled`/`khaltiEnabled`. Both env templates, deploy
  template, prod-boot safe env (dummy sender id; asserts
  online payments disabled) and `docs/ops-jobs.md` (fourteen
  jobs) updated. Web/mobile checkout + top-up still render
  eSewa/Khalti disabled — client handoff is a recorded
  follow-up, so env-enabling alone does not offer online
  payment in the apps.
- **Redaction**: provider HTTP goes through
  `src/common/provider-http.ts` (10 s timeout, manual
  redirects); adapters throw stable codes only — secrets,
  signatures, OTPs, tokens, bodies and provider payloads are
  never logged, asserted by sentinel tests per adapter.

### 5.3 Proof (exact)

- Unit, mocked HTTP with independently computed fixtures:
  Sparrow 11/11 (exact form shape, each documented error code,
  transport redaction, unconfigured fail-loud); Expo 9/9
  (send/receipt shapes, Bearer only when configured, 101→100+1
  and 1001→1000+1 chunking, ticket/receipt mapping); receipts
  service 4/4 (15 min/24 h boundaries, prune, retain
  not-ready, no-receipts sweep); dispatcher batch/ticket tests
  added; eSewa/Khalti 24/24 (signed form vs independent HMAC,
  bad signature 401 with status API uncalled, `PENDING` 502,
  status mismatch refused, Khalti paisa initiate/lookup/refund
  shapes, unsigned callback status ignored, 400-cancelled
  judges failed, amount parsers exact); env schema/example
  62/62; payments/wallet two-phase + disabled-no-writes unit
  tests. API unit overall **1851 passed / 21 skipped**
  (163 files passed, 1 skipped, chunked by directory);
  shared **87/87**; web checkout 18/18; mobile
  foundation/checkout-orders 76/76.
- DB: `db:test-create` applied migrations incl. 0021 to
  `etarkari_test`; `0021_provider_go_live.test.sql` **8/8**
  (column, partial unique, ticket PK/FK cascade/default/index,
  grants, provider_ref frozen after paid).
- E2E against `etarkari_test` (PG :5432, Redis :16379):
  payment-initiation + payment-webhook + wallet-topup +
  phase5-smoke + refunds-provider **23/23** (incl. disabled
  501 writing nothing, return-route 501s, eSewa failure
  landing, provider_ref mismatch 409 then bound callback
  pays); notification-delivery **9/9** (incl. batch ticket
  recorded, receipt `DeviceNotRegistered` prunes device +
  ticket); notifications + devices + role-matrix **1193/1193**.
- Gates: lint **6/6**, typecheck **6/6**
  (`npx pnpm@9.12.0`), Prettier clean on changed files,
  secrets scan **0 findings** (built-in pattern scan; gitleaks
  absent), `openapi:check` current, error-code table check
  current (91 codes), `smoke:prod-boot` **22/22** against the
  test DB + local Redis (production-shaped env boots with
  Sparrow/Expo selected, payments disabled, public config
  reports both online providers off).
- Environment notes: root `.env` still names PGPORT 5433 while
  PostgreSQL listens on 5432 (overridden per command, file
  untouched); `/tmp` tmpfs filled during gates (the local PG
  tree lives there) — npm caches were cleared/moved, PG data
  untouched. Nothing was committed or pushed for this task.

### 5.4 Proven vs owner-gated

Proven here: every adapter's documented request/response
contract, signature and lookup verification, idempotency and
binding, batching/pruning, disabled fail-loud behaviour, and
the COD-only pilot boot. **Not** proven, because no account
exists: any live send/payment/push, Sparrow HTTPS + delivery
receipts, eSewa sandbox end-to-end (official page itself was
unreachable), Khalti refund endpoint/unit/minimum in sandbox,
Expo delivery to a real device. Owner actions per provider
are the runbook checklist; the sandbox proofs there are
mandatory before production credentials are used.

---

## 6. T11.06 — Mobile release + client payment handoff

Roadmap acceptance: _internal-track release installable;
force-update gate proven._ No EAS/store account or signing
credential exists, so the installable internal build is the
owner's first run of the release runbook; everything
credential-free landed and was proven, including the T11.05
client handoff this task carried: web + mobile checkout/top-up
now offer eSewa/Khalti exactly when public config enables them.
Procedure: [`runbooks/mobile-release.md`](./runbooks/mobile-release.md).

### 6.1 Client payment flows (web + mobile)

- **Gating.** `esewaEnabled`/`khaltiEnabled` from
  `GET /app/config` decide selectability in checkout and wallet
  top-up on both clients (`lib/online-payment.ts` per app, the
  duplicated-lib pattern). Both flags off renders the disabled
  coming-soon exactly as before — the COD pilot is unchanged.
  A method selected while offered and then disabled (or named by
  a restored mobile draft) blocks placement
  (`online-unavailable`) instead of failing at the API.
- **Order flow.** Placement with an online method leaves the
  order unpaid; the confirmation screen shows the delivery code
  first (it exists once, in memory — leaving for the provider
  before showing it would lose it), then the pay panel initiates
  (`POST /me/orders/:id/payments`) and hands off. Order detail
  carries the same panel while money is due, so a failed or
  abandoned attempt retries from there; initiation switches the
  order's method server-side, so paying by the other provider
  is the same call.
- **Handoff.** Web POSTs eSewa's signed fields as a real form
  and navigates to Khalti's fieldless URL. Mobile can only open
  URLs (`Linking.openURL` cannot POST), so eSewa goes through a
  new API auto-submit page,
  `GET /webhooks/payments/esewa/handoff?paymentId&signature`:
  the caller presents the initiation form's own signature, the
  service re-derives the form from the stored pending payment
  and requires an exact match (disabled 501, unknown 404,
  decided/unbound 409, forged 401), and the page renders with
  `no-store`/`no-referrer`/CSP form-action pinned to eSewa.
  The signature is an HMAC of amount/uuid/product — presenting
  it can only re-post that same payment's form. OpenAPI
  178 → 179 paths, generated operations 229 → 230.
- **Return + verification.** `PAYMENT_RETURN_REDIRECT_URL`
  points at the new storefront landing `/{locale}/payments/return`;
  mobile polls on return to the foreground. Neither trusts the
  outcome parameter: the verdict comes from re-reading the
  payment (order payments list / wallet ledger credit), polled
  2 s × 15, then honest "still being confirmed — do not pay
  again" copy. eSewa's failure landing (no payment named,
  attempt stays pending server-side) shows not-completed after
  confirming polls; retry supersedes. Pending record +
  initiation idempotency key persist across the trip
  (sessionStorage web, persistent store mobile), so a retry
  replays the same payment instead of superseding the attempt
  being paid. All new copy bilingual en+ne.
- **Listing honesty.** `store-listing.md` keeps COD/wallet copy
  for the pilot and records the conditional online-payment copy
  (both languages, keywords, screenshot, data-safety row) to
  swap in only when a provider is enabled in production. The
  web footer already lists eSewa/Khalti in its payment-methods
  row (pre-existing brand row, server-rendered); it becomes
  accurate when providers enable and is noted here rather than
  silently changed.

### 6.2 Proof (exact)

- Unit logic: web `online-payment` 15/15, mobile 16/16
  (config gating incl. both-off pilot, form-vs-redirect-vs-
  missing handoff, mobile handoff-URL signature binding,
  pending-record round-trip/staleness, initiation-key scope,
  return-hint parsing, verdict + poll budget); checkout blocker
  tests +1 per client; API handoff judgement/rendering 8/8
  (match re-issues, 501 before read, 404/409/401 refusals,
  attribute escaping, CSP origin). Full suites: web **263/263**
  (23 files), mobile **305/305** (12), shared **87/87** (8),
  API payments directory **89/89** (10 files).
- Smoke, dummy credentials + stub providers on loopback, API
  spawned by the script (`scripts/smoke-client-payments.mjs`,
  `pnpm smoke:client-payments`): **7/7** — config flags on;
  Khalti top-up redirect → return → lookup-paid → 302 landing →
  ledger credit (500.00); eSewa top-up signed form (HMAC
  verified independently in the script) → handoff page renders
  the form, forged signature 401 → signed return → status-check
  paid → credit (800.00); eSewa failure landing credits
  nothing; Khalti cancelled return fails, credits nothing;
  order placed by eSewa → initiation form total equals order
  total → return → `paymentStatus: paid`. The order leg clones
  a real-UUID fixture store (seeded ids 422 on `format_uuid`,
  phase8-notes §5.4) and remains in the dev DB as a fixture.
  Never real money or credentials; the script refuses
  production and requires the fixed dev OTP.
- Environment note: the dev database was still at 20
  migrations; `db:migrate` applied 0021 (21 total) before the
  smoke — initiation 500'd without `provider_ref`, which is how
  it was found. Root `.env` PGPORT still stale (5433 vs 5432),
  overridden per command, file untouched.

### 6.3 Force-update rehearsal

`scripts/smoke-force-update.mjs` (`pnpm smoke:force-update`):
throwaway admin via the documented `create-admin` CLI +
console login/TOTP enrollment, then through the real admin
settings API — snapshot, raise `min_app_version` to 99.0.0,
public config publishes it immediately (shipped 1.0.0 below it
on both platforms), maintenance flipped on alongside, snapshot
restored in a `finally` and verified: **6/6**. The gate
decision (maintenance wins, platform minimum, exact version
does not gate, restore un-gates) is unit-proven in
`foundation.test.ts` (+1 rehearsal-shape test). The gate screen
gained an Android update button deep-linking the Play listing
by package id (`market://details?id=np.etarkari.app` — no store
URL invented; iOS keeps retry + support call until an App
Store id exists).

### 6.4 Release audit, runbook, owner actions

- `eas.json`/`app.json` audited against T10.10 (runbook §1):
  profiles, submit-to-internal, local version source, plugins,
  localhost API fallback (fail-closed gate, env must be set per
  EAS environment), `extra.eas.projectId` absent on purpose.
  No config change was needed; the audit is recorded so the
  first build is a checklist, not a rediscovery.
- [`runbooks/mobile-release.md`](./runbooks/mobile-release.md):
  owner actions in order (confirm package id, Expo org account
  - `eas init`, per-environment API origins, Play account +
    manual first upload, service-account key, push credentials,
    listing prerequisites, Apple when ready), build/submit
    commands per profile, signing/key custody (Play App Signing
    vs upload key, who holds, backup, rotation), version-bump +
    internal → closed → staged-production promotion, OTA decision
    (`expo-updates` absent — store builds only, revisit criteria
    recorded), rollback (halt rollout, fix forward, min-version
    lever, maintenance brake), per-release checklist.
- Proven here: config resolves and the Android JS/Hermes
  bundle exports (3.7 MB) from a frozen-lockfile scratch
  install (1,097 packages — local `node_modules` still lacks
  the 8 mobile packages, T11.01 §1.6, so `expo config` fails in
  the repo and succeeds in scratch; CI's build job is the
  standing proof). **Not** proven, because no account exists:
  an EAS build, internal-track install, Play submission,
  signing, push delivery, gate screen on a device. Those are
  the runbook's owner actions; the §10.5 device checklist plus
  a gate spot-check is the acceptance run.

### 6.5 Gates

Lint **6/6**, typecheck **6/6** (`npx pnpm@9.12.0`), Prettier
clean on changed files, secrets scan **0 findings**,
`openapi:check` + generated-types check current,
`shared:check-i18n` ok (91 error codes en+ne). Nothing was
committed or pushed for this task.

---

## 7. T11.07 — Observability

Roadmap acceptance: _induced error appears in Sentry without
secrets; alert fires on drift._ No Sentry/monitoring account
exists, so both sinks are credential-gated and the acceptance was
proven against fake ingest/webhook servers plus a live boot with
seeded drift (§7.2). Runbook:
[`runbooks/observability.md`](./runbooks/observability.md).

### 7.1 What landed

- **Error reporting port + Sentry envelope adapter**
  (`apps/api/src/observability/`): `@sentry/node` is not in the
  workspace and cannot be installed into the repo here; rather
  than transplant a large SDK tree for capture-only needs, the
  adapter implements Sentry's documented envelope ingest protocol
  (newline-delimited JSON to `/api/<project-id>/envelope/` with
  `X-Sentry-Auth`) behind a port, so the official SDK can replace
  it in one file if tracing/replay are ever wanted. `SENTRY_DSN`
  unset = no-op reporter; set but malformed = boot refusal naming
  the variable (the schema validates with the adapter's own DSN
  parser). Captures: API 5xx/DB/unhandled (exception filter,
  request id/method/path/code only), job failures (`job` tag),
  unhandled rejections (reported, process continues) and uncaught
  exceptions (reported, bounded flush, exit 1). Release/env tags,
  `SENTRY_SAMPLE_RATE`, 429 `Retry-After`/`X-Sentry-Rate-Limits`
  backoff by dropping, never throws into a request.
- **Redaction extended to the sink** (`scrub.ts`, ADR 0009):
  secret-bearing keys at any depth (passwords, OTP/TOTP, tokens,
  push tokens, `accountRef`, citizenship/license numbers,
  signed/upload URLs, DSN, webhook URL/token, phone, coordinates)
  plus free-text patterns (Bearer/JWT, signed-URL query
  capabilities, DSN keys, Nepali phones). Logger redaction gained
  the observability credentials too. Sentinel tests plant every
  shape and assert absence from the bytes that leave.
- **Client hooks**: web/admin/mobile error boundaries report
  through a small gated envelope client per app
  (`NEXT_PUBLIC_SENTRY_DSN` / `EXPO_PUBLIC_SENTRY_DSN`, build-time;
  compose/Dockerfile args wired, release = `IMAGE_TAG`). Unset =
  exactly the previous behaviour. Source-map upload is not wired
  (no SDK/build plugin) — recorded in the runbook, not claimed.
- **Alerts**: new `alert-evaluation` job (every 5 min, first run
  ~90 s; **15 jobs** now — ops-jobs and the redis-jobs scheduler
  count updated, historical T11.02 evidence kept labelled)
  judging drift, refunds pending >48 h (T5.09 definition),
  low-stock count, stale-ready (T6.10 rule), queue depths
  (admin-queues predicates + stuck/failed notifications),
  readiness, and job failures (new in-process job-health
  registry; no runs table). Thresholds env-tunable
  (`ALERT_LOW_STOCK_COUNT` 10, `ALERT_QUEUE_DEPTH` 50,
  `ALERT_COOLDOWN_MINUTES` 60). Delivery: generic HTTPS webhook
  with the documented v1 JSON shape (`text` field for
  Slack/Telegram/email bridges; owner picks the bridge), bearer
  token optional, https-only outside loopback, URL/token never
  logged; unset = `error` log fallback; failure retries next
  cycle; standing alerts re-fire once per cooldown; clearing
  sends one `resolved`. Criticals mirror to Sentry as message
  events. The existing drift/money/stale-ready hooks stay the
  immediate log lines — one routing path, no double-alert.
- **Structured logs**: JSON-lines-to-stdout contract documented
  (no log files in the container; platform collects stdout);
  every line now stamps `service`/`env`/`release` beside
  level/time/requestId, verified by parsing a real pino line in
  test. Query strings were already stripped; `/health`/`/ready`
  stay unlogged.
- **Dashboard**: `GET /admin/ops/summary` (OpenAPI 179 → 180
  paths, operations 230 → 231) — today (Kathmandu) orders/GMV/
  payments/dispatch, live alert signals, readiness, alert/job
  state — rendered as the admin dashboard's “Operations today”
  section (bilingual en+ne). Range history stays on the existing
  reports; the summary reuses their definitions. Alert dispatch
  state is worker-local on a split deployment and the payload
  says so (`evaluatedInThisProcess`) instead of implying quiet.
- **Runbook** `docs/runbooks/observability.md`: Sentry project
  setup, alert bridge options, log-shipping contract, uptime
  monitor targets (`/health`, `/ready`, web/admin `/`), threshold
  table, incident first-look, owner checklist. Deploy env
  inventory and API README updated; `.env.example` files cover
  every new variable (schema/example parity test).

### 7.2 Proof (exact)

- **Smoke** (`pnpm smoke:observability`, fake ingest + webhook on
  loopback, real `dist` classes): **20/20 PASS** — induced error
  with sentinel bearer/OTP/signature/password/`accountRef`/phone
  arrived as one envelope at `/api/42/envelope/` with
  `X-Sentry-Auth` version+key, env/release/service/code tags,
  path kept and query stripped, **no sentinel in the envelope
  bytes**; seeded drift judged critical and delivered to the
  webhook **exactly once inside the cooldown** across three
  evaluations, v1 payload shape, token in header only, one
  `resolved` on clearing; no-DSN reporter disabled and silent.
- **Live boot** (API + worker in one process, real PostgreSQL
  :5432 / Redis :16379 isolated prefix, fake ingest/webhook):
  seeded drift by bumping one inventory row as owner
  (`v_inventory_drift` = 1), booted with DSN + webhook set —
  boot logs named both sinks enabled (values never logged),
  `/health` ok, `/ready` database+redis up, BullMQ first
  iteration ran `alert-evaluation` within ~20 s:
  `firing=1 delivered=1 drift=1`; the webhook received the
  critical `inventory_drift` firing and Sentry ingest received
  the mirrored error event (`service=api-jobs`,
  `alert_key=inventory_drift`, env/release tags). Unauthenticated
  `GET /admin/ops/summary` answered the standard 401 envelope.
  Drift reverted (`v_inventory_drift` = 0), processes stopped,
  isolated Redis prefix deleted (54 keys).
- **Unit**: observability suites (scrub sentinels, reporter vs
  fake ingest incl. 429 backoff/sampling/transport failure,
  alert rules + dispatcher cooldown/resolved/refusal, evaluation
  wiring), env-schema observability rules, logger JSON-shape +
  credential redaction, client reporter ×3, admin ops judgement.
  Full suites: API unit **1886 passed / 21 skipped** (168 files;
  the skipped are the Redis suites, run live separately:
  **37/37**), web **266/266** (24), admin **231/231** (16),
  mobile **308/308** (13), shared **87/87** (8). A precedence bug
  in the web/admin client path fallback (`??` vs `?:`) was caught
  by the new client test and fixed.
- Environment note: `/tmp` hit 100% during parallel test runs
  (PG data + SWC cache live there); suites were run sequentially
  with caches under `~/workspace/.cache` and test temp dirs
  cleared — no pgdata touched.

### 7.3 Gates and owner actions

Lint **6/6**, typecheck **6/6** (`npx pnpm@9.12.0`), Prettier
clean on changed files, secrets scan **0 findings**,
`openapi:check` + generated-types check current,
`shared:check-i18n` ok (91 error codes en+ne). Nothing was
committed or pushed for this task.

Owner actions (runbook §9): create the Sentry org/projects and
set DSNs (API env, web/admin build args, EAS env); choose and
configure the alert bridge (`ALERT_WEBHOOK_URL`/token) and
receive a test alert; create uptime monitors for
`/health`/`/ready`/web/admin; decide log retention/forwarder;
review thresholds at pilot scale. Until then the system runs in
the designed unrouted mode: alerts are error log lines and the
admin dashboard states that plainly.

---

## 8. T11.08 — Human review gates

Roadmap acceptance: _signed-off copy merged; legal pages live._
No native-speaker reviewer and no Boss sign-off were available
for this task, so **neither half of the acceptance is claimed**:
the Nepali copy is still machine-written and unreviewed, and
every pricing/commission/COD default is still an engineering
default, not approved policy. What landed is everything that
makes the human gates one sitting each, plus the legal pages
themselves as drafts. Packets:
[`nepali-review.md`](./nepali-review.md) (reviewer),
[`policy-signoff.md`](./policy-signoff.md) (Boss).

### 8.1 Nepali QA — automated audit, objective fixes only

New gate `pnpm shared:audit-i18n`
(`packages/shared/scripts/audit-i18n.mjs`, wired into CI beside
`shared:check-i18n`, unit tests in
`packages/shared/src/i18n/audit-i18n.test.ts`): key parity,
placeholder sets, empty/double-space, Devanagari coverage with
a justified allowlist, forbidden glossary variants, and
notification title/body shape fail the gate; Latin leftovers,
ASCII-digit strings, glossary variant counts and length
outliers are reported for the reviewer without failing.

Findings at 3,109 keys (before legal copy): parity exact,
placeholders exact on every key, **zero untranslated
leftovers** (3,089 Devanagari + 20 allowlisted brand/format/
interpolation strings), 34 notification templates complete.
**19 objective defects, all fixed:** `स्टोर` → `पसल` (the one
non-`पसल` store in 230), currency `रू {amount}` → `रु {amount}`
(9 notification bodies — `रू` is the plural suffix; wallet
copy already used `रु`), English `Rs.` → `Rs` (9, matching
`formatMoney`). The audit now fails CI if any variant returns.
One formatting inconsistency fixed in code:
`renderNotification` rendered numeric params (amount, order
number, distance, quantity) in ASCII digits inside Nepali
sentences — the one surface that did — now Devanagari digits
plus localised distance unit (`किमि`/`मिटर`); stored params
stay ASCII, names are never rewritten. E2e/unit expectations
updated to the new rendering (notifications e2e, phase7 smoke,
web account, API notification service).

Subjective material is in the review packet, not silently
"fixed": glossary counts (पसल 249, अर्डर 321, डेलिभरी 210,
राइडर 113, वालेट 42, फिर्ता 169, कमिसन 17 at 3,176 keys),
open questions (सहयोग 38 vs सहायता 13; डेलिभरीमा नगद in-app vs
सामान पाएपछि नगद in the store listing; लगइन/साइन इन split
mirroring English; फिर्ता covering both refund and return),
Latin leftovers (KYC×33, COD×24, …), the 37 ASCII-digit
strings (console input examples, deliberate, plus 3
rider-facing exceptions to confirm), review order
(OTP/SMS → money → legal → errors → notifications → customer
→ console → listing), merge procedure and sign-off checklist.

### 8.2 Legal pages — bilingual, drafted from behaviour, DRAFT

`/{en,ne}/terms`, `/privacy`, `/refund` on the web store, copy
in the dictionaries (`web.legal.*`, 65 keys/language; terms 11
sections, privacy 10, refund/COD 7), drafted from actual
behaviour: data collected per the store-listing data-safety
table, COD + 5% weighing tolerance (prepaid 0%), per-product
return windows, refund destinations by original method,
wallet bounds and no-cash-out, account deletion/anonymisation,
support via order report + published phone. No company
registration, address, email or phone was invented; the
missing entity details are a sign-off item
(`policy-signoff.md` §4). Draft status is in page metadata
(`etarkari:legal-status: draft-pending-owner-signoff`), code
comments and the two packets — deliberately no visible banner;
Boss decides. Linked from the web footer (with the published
support phone, client-read from `GET /app/support` so it
updates without a rebuild), mobile customer + rider account
screens and console auth screens — the latter two only when
the web origin is configured (`EXPO_PUBLIC_WEB_URL` /
`NEXT_PUBLIC_WEB_URL`, env examples, compose build arg and
runbooks wired; unset renders no links, no URL invented).
Sitemap lists all three routes in both locales; `smoke:web`
checks them. `legal.test.ts` pins section lists to the
dictionary in both languages and tripwires the stated 5% /
Rs 10 / Rs 100,000 defaults against silent drift.

### 8.3 Policy sign-off sheet and support phone

`docs/policy-signoff.md`: all 11 platform settings with
current defaults (store commission 10%, rider 100% of
delivery fee + Rs 0 bonus, weight tolerance 5%, COD on,
accept timeout 30 min, dispatch radius 5 km, stale-ready
15 min, support phone empty, default language `ne`,
min version 1.0.0), store/rider/product defaults (min order
Rs 0, no free-delivery default, **no platform delivery-fee
tariff** — demo tiers Rs 30/60 need approval as the pilot
recommendation, return window 24 h), and code-fixed policy
(wallet Rs 10–100,000, no cash-out/expiry, scheduling window,
cancellation states, refund destinations, **no refund SLA**
— ops alert at 48 h, return amount excludes delivery fee,
OTP 5 min, deletion). Each row: where changed, decision
needed, recommendation with rationale. Couplings are called
out (tolerance ↔ legal copy; COD refunds → wallet ↔
no-cash-out).

Support-phone wiring verified end to end: one
`support_phone` setting → `GET /app/config` + `/app/support`
→ web help/footer/legal/order-report, mobile account/
confirmation/gate screens, all hiding the call action while
empty. Staffing the number, publishing it, and agreeing the
lost-code / COD-refusal / refund-target procedures are the
owner actions (`policy-signoff.md` §5).

### 8.4 Verification (exact)

- `pnpm shared:audit-i18n`: ok — 3,176 en / 3,176 ne keys, 34
  notification templates, 3,156 Devanagari + 20 allowlisted,
  37 ASCII-digit strings listed for the reviewer, 0 defects.
  `pnpm shared:check-i18n`: ok (91 error codes en+ne).
- Lint **6/6** and typecheck **6/6** (`npx pnpm@9.12.0`),
  including the hardcoded-string gates (web 81, mobile 49,
  admin 83 tsx files).
- Tests: shared **92/92** (9 files, +5: audit 4, notification
  digits 1), web **272/272** (25, +6 legal/footer), mobile
  **311/311** (14, +3 legal links), admin **234/234** (17, +3
  legal links), API notifications+SMS **77/77** (7 files).
  Full API suite and e2e not re-run (no API behaviour changed
  beyond notification rendering, covered above; e2e
  expectations updated but the DB suites were not executed —
  no API/PG was running in this environment).
- Web build green (legal routes in both locales); served
  locally and `smoke:web` **24 passed / 0 failed / 1 skipped**
  (product metadata, API down) including the 6 new legal
  checks; `/en/terms`, `/ne/privacy`, `/en/refund` 200 with
  draft-status metadata and no raw dictionary keys.
- Prettier clean on changed files; secrets scan: see task
  report. Nothing committed or pushed.

### 8.5 Owner / human actions (the actual gates)

1. Native-speaker review per `nepali-review.md` §2 order;
   record reviewer + date; merge per sitting.
2. Boss policy sign-off per `policy-signoff.md` §6, including
   legal entity details for the terms and the pilot delivery
   tariff.
3. Staff and publish the support phone (§8.3); verify it on
   web + both mobile account screens.
4. Set `EXPO_PUBLIC_WEB_URL` / `NEXT_PUBLIC_WEB_URL` with the
   production web origin so mobile/console legal links render;
   paste the production privacy URL into the store listings.

## 9. T11.09 — Data protection + ops

Roadmap acceptance: _restore drill timed and documented; runbooks
in `docs/runbooks/`._ Both landed credential-free:
[`runbooks/data-protection.md`](./runbooks/data-protection.md)
(backup/PITR policy, drill, retention table, deletion policy,
admin handover) and [`runbooks/incident.md`](./runbooks/incident.md)
(severity, first look, levers, per-failure playbooks, bilingual
comms templates). What is **not** claimed: PITR itself — no managed
database exists yet, so the PITR procedure is the ADR 0024
requirement with owner verification steps, and the drill below is
a local logical-backup restore, stated as such.

### 9.1 Restore drill (local, timed)

Against the seeded local database (20 MB, migrations through
0021, 55 public tables): `pg_dump -Fc` 376,076 bytes in **0.35 s**,
`pg_restore` into a scratch database in **1.07 s**, verification
**0.13 s** — **1.55 s total**. Row counts for all 55 tables and
MD5 checksums (`schema_migrations` version+checksum pairs, full-row
text of `users`/`orders`/`audit_logs`) matched exactly; 4 location
partitions and citext/pg_trgm/postgis restored. Two honest limits,
both now in the runbook: a logical dump's RPO is ≤ 24 h (PITR is
the production answer, ≥ 7 days, owner-verified at signup), and
`--no-owner --no-privileges` does **not** reproduce least
privilege — the scratch restore lacked `app_backend`'s
notifications DELETE and left partition functions PUBLIC-executable,
so a real restore bootstraps roles first or re-applies grants and
re-checks the shape SQL test R3–R5 asserts. Scratch DB and dump
deleted after. (Environment note: the local `/tmp` tmpfs filled
during a second with-privileges restore attempt and
`pg_available_extensions` broke on a dangling alternatives symlink
in the pgroot tree; both fixed locally, neither is repo state.
`db:verify` then rebuilt and reseeded the local database as
designed.)

### 9.2 Retention — implemented and decided

- **New API job `retention-purge`** (16th job, daily, ~13 min
  first run): terminal notifications read > 180 days / unread >
  365 days deleted, `pending` **never** (undelivered work is a
  stuck queue for the queue-depth alert, not history); device
  tokens unseen > 180 days deleted. Batch-bounded 5,000/table,
  oldest first, null actor, `app_backend` DELETE already held —
  no new grant. Migration **0022** adds the two scan indexes
  only. This closes the Phase 7 deferral ("no retention purge
  yet" in `ops-jobs.md`, now rewritten).
- **Location partitions:** functions already existed and are
  owner-only; the missing piece was the cron itself —
  `scripts/partition-maintenance.sh` ensures current/+1/+2
  months, drops past **3-month** retention (~90–120 days),
  exits 2 on rows stranded in the default partition. Proven on
  the scratch restore: a 2019 partition dropped, a stranded
  default row failed the script with exit 2, unset
  `MIGRATION_DATABASE_URL` exits 1 without echoing it.
- **Audit logs: kept, no purge at any age.** Evidence; the DB
  already refuses (`app_backend` no UPDATE/DELETE, append-only
  trigger). Owner archive-export procedure documented instead of
  silent deletion; pre-0017 PII copies noted.
- Verified existing: OTP 1-day, refresh 7-days-past-expiry,
  upload 1-hour, push-ticket ≤ 24 h sweep, provider-evidenced
  device-token pruning. One retention table for every family in
  `data-protection.md` §3; `policy-signoff.md` updated from
  "once T11.09 decides" to sign-off of the decided periods.

### 9.3 Account-deletion policy final + two code gaps fixed

Policy documented aligned with the T11.08 legal draft and ADR
0023 (self-delete vs admin-mediated, wallet lost-not-blocked,
retention exceptions: backups age out, audit counts remain, KYC
bytes lifecycle-swept, order snapshots retained). Comparing the
paths found self-delete weaker than admin anonymisation; fixed:

- `DELETE /me` now also blocks on money in motion — pending
  refund / open return on finished orders refuse 409
  `ACCOUNT_ANONYMISATION_BLOCKED` with `params.blockers`
  (previously a COD refund could land in a wallet nobody can
  sign into). Active-order refusal unchanged.
- Self-delete now deletes notifications and favourites in the
  same transaction (admin path already did), counts in the
  `user.delete_account` audit row. OpenAPI + shared types
  regenerated (180 paths, description-only diff).

### 9.4 Incident + admin handover runbooks

`incident.md`: SEV1–4 table, 5-minute first look (ops summary →
health/ready → what changed → Sentry/logs), levers in speed order
(maintenance mode — placement refused, in-flight drains; provider
kill switches; worker stop; image rollback; stop writers; PITR),
playbooks for DB/Redis/SMS/payment/push/storage/bad-deploy/
breach, EN+NE comms templates (Nepali machine-drafted, joins the
review queue), contacts table owner-fill. Job counts corrected
15 → 16 in `ops-jobs.md`, `redis-jobs.md`, `deploy.md` smoke.
Admin handover (`data-protection.md` §5): `create-admin` +
immediate TOTP enrolment, recovery-code custody, second-admin
rule, break-glass ladder (recovery code → owner-role MFA reset
two-person → fresh admin via CLI), compromised-admin procedure,
seed/demo admin removal out-of-band; demo admin exists only in
seeded dev databases (`db:seed` refuses production).

### 9.5 Verification (exact)

- `pnpm db:verify` (local PG16, `PGPORT=5432` override): **22
  migrations applied**, SQL **384 passed / 0 failed across 21
  suites** (+6 new `0022_retention_indexes` R1–R6, incl. the
  purge predicate on fixtures and the privilege shape),
  hardening **49/49**, concurrency **13/13**.
- API unit: **1888 passed / 21 skipped** (168 files; +2:
  retention-purge job, deletion money-blocker). Targeted:
  maintenance-jobs + users.service + jobs integration **50/50**
  — integration proves retention-purge as `app_backend` against
  real PostgreSQL (rows=3: notifications=2 deviceTokens=1,
  pending/recent kept, rerun 0). Users e2e **8/8**.
- Lint **6/6**, typecheck **6/6** (`npx pnpm@9.12.0`).
  Prettier clean on changed files; secrets scan **0 findings**
  (8 rules). Nothing committed or pushed.

### 9.6 Owner actions

1. Provider signup: PITR ≥ 7 days verified, restore-to-branch
   rehearsed/timed, exact provider steps written into
   `data-protection.md` §1; nightly dump cron + off-provider
   bucket; encryption-key backup stored separately.
2. Install the monthly partition cron with alerting on non-zero
   exit; schedule the quarterly restore drill.
3. Sign off retention periods + deletion policy with the legal
   pages; fill incident contacts; staff the support phone;
   native-speaker review of incident Nepali templates.
4. At handover: two named admins created + TOTP-enrolled,
   recovery-code custody confirmed, demo users absent.

---

## 10. T11.10 — Launch rehearsal + pilot readiness (final Phase 11 task)

Roadmap acceptance: _pilot orders delivered end-to-end; go/no-go
signed._ No staging, pilot store, rider or credential exists in
this environment, so the acceptance is proxied exactly as the
earlier tasks were: everything that can be rehearsed locally was,
and the real pilot + sign-off are the consolidated owner checklist
in [`runbooks/pilot.md`](./runbooks/pilot.md) §7 (31 rows across
T11.01–T11.10, each done / proxied / blocked-owner, pilot-critical
rows marked, sign-off block §8 for Boss). **The honest headline:
the software is launch-ready; the launch is blocked-owner** —
hosting/domain, SMS contract, storage bucket, EAS/Play accounts,
Sentry/alert bridge, Nepali review, policy sign-off, support
phone, PITR verification and the first hosted CI run are all
things no amount of local work can substitute for. COD-only pilot
remains valid without eSewa/Khalti.

### 10.1 Load smoke (`scripts/load-smoke.mjs`, `pnpm smoke:load`)

New rehearsal script against a running API + its PostgreSQL
(fixtures via psql app role, tokens minted with the API's secret —
OTP sign-up for 70 actors would measure the OTP limiter, not
placement; refuses `NODE_ENV=production` and non-loopback APIs
without an explicit override). Defaults: 50 distinct customers
build carts then place COD in parallel; 12 buyers race for 5
scarce units; one wallet covering exactly 3 orders fires 10
parallel wallet placements; 20 riders claim 5 ready orders; 6
fresh riders receive dispatch offers and 5 contenders accept in
parallel. Invariants asserted, not just latencies: paisa-exact
totals, DB sum = response sum, reserved = sold, exactly-stock
winners + `OUT_OF_STOCK` losers, wallet winners =
floor(balance/total) with exact final balance and ledger debits,
one claim/accept winner per order in the DB.

Recorded run (local API process, PostgreSQL 16 on tmpfs, Redis
7.0.15, `RUN_JOBS=false`, `TRUST_PROXY_HOPS=1` so simulated
clients carry distinct IPs): **20/20 invariants held, 0 5xx in
every phase**. Latency: cart adds n=50 p50 402 ms / p95 506 ms;
COD placements n=50 p50 408 ms / **p95 702 ms** / max 714 ms;
stock race n=12 p95 102 ms; wallet race n=10 p95 109 ms; claims
n=20 p95 81 ms; assignment reads n=6 p95 14 ms; offer accepts
n=5 p95 211 ms. Reading: at 50-way concurrency the queue is the
default `DB_POOL_MAX=10` — placements are correct but wait for
connections; that is ample for a one-store pilot (50 simultaneous
checkouts is far beyond pilot peak) and the first tuning knob if
it ever is not. Two launch facts the script documents: without a
trusted proxy overwriting `X-Forwarded-For`, one source IP gets
the global 120 req/min total (a NAT'd campus shares it); and the
script must be re-run on staging at pilot-peak ×3 before sign-off
(pilot.md row 28). First run also caught a script bug (offers
went to claim-phase riders sharing the fixture pin) — fixed by
taking them offline before the offer phase; no product change.

### 10.2 Security pass

Existing suites re-run serially against `etarkari_test`:
role-matrix, uploads, security (rate limits/CORS/helmet),
payment-webhook, payment-initiation, console-auth (CSRF),
authorization — plus ownership integration, token service,
eSewa/Khalti adapter units. New probes for the gaps
(`apps/api/test/security-probes.e2e.test.ts`, 5 tests): JWT
forgery at the HTTP guard (role escalation, edited payload,
expired, wrong audience/issuer, `alg: none`, purpose-token
confusion — one 401 on customer and admin routes); confirmed
upload grant re-PUT byte-swap refused with public bytes unchanged;
SVG declaration refused, traversal filename cannot shape the
storage key, traversal against the public file route 404;
cross-store staff and another rider's assignment are the
ownership 404 identical to a missing id, offer untouched; forged
eSewa callback (bad HMAC, providers enabled) 401, malformed data
422, forged Khalti "Completed" callback refused 502 with no
payment created (verdict is the authenticated lookup).

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                      | Severity                          | Disposition                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------- |
| S1  | Role-matrix expectation tables had drifted: T11.06's public `GET /webhooks/payments/esewa/handoff` was not in the public allowlist and T11.07's `GET /admin/ops/summary` had no allowed-status entry — 3 tests failing on `main`, i.e. two routes joined without the matrix review the suite exists to force. Both routes are correctly guarded (handoff signature is the credential; ops summary admin-only, customer 403 proven in probes) | Medium (process, not exploitable) | Fixed: allowlist + table entries with justifications; role-matrix **1183/1183** |
| S2  | Everything else probed held: ownership 404s, webhook signatures, upload abuse, JWT/audience confusion, CSRF, rate limits                                                                                                                                                                                                                                                                                                                     | —                                 | No code change; probes kept as regression suite                                 |
| S3  | Global 120/min/IP limit is a shared ceiling behind NAT (see §10.1)                                                                                                                                                                                                                                                                                                                                                                           | Low (availability, by design)     | Documented in load script + pilot.md; revisit only with real traffic data       |

Counts: security batch **1244 passed / 3 failed** before the S1
fix (the 3 were S1), role-matrix **1183/1183** after; probes
**5/5**; ownership + token + provider adapters **65/65**. Full
e2e was not re-run for this task (targeted suites + gates, per
coordinator instruction); the last full counts stand in §9.5 and
earlier sections.

### 10.3 Production reference seed + demo UUID trap closed

- `db/seeds-reference/0100_reference.sql` + `pnpm
db:seed-reference`: categories (8) and platform settings (11)
  only — no users/stores/riders/products/banners (banners need a
  real image; admin creates them). Idempotent
  `ON CONFLICT DO NOTHING`, so it repairs missing reference rows
  and never overwrites admin-edited policy. Refuses when demo-seed
  users/stores are present. Allowed in production (that is its
  purpose) under the same production-password guard as migrate;
  the api image now carries `db/seeds-reference` (demo seeds stay
  out of the image). Proven on a scratch database: deleted
  category + setting restored (7→8, 10→11), second run inserted
  0/0, an edited commission value survived, 0 users/stores/
  banners throughout, demo row present → refused exit 1, scratch
  DB dropped. `pnpm db:seed` with `NODE_ENV=production` re-proven
  refused exit 1.
- **Demo UUID trap fixed** (phase8-notes §5.4, carried since):
  every fixed demo/test id moved from unversioned
  `00000000-0000-0000-0000-…` to RFC 4122-shaped
  `00000000-0000-4000-8000-…` across the demo seed, SQL suites,
  hardening/concurrency and web test fixtures (209 lines,
  mechanical). The seeded store is now orderable: `smoke:api`
  against the reseeded dev DB **17 passed, 0 failed, 0 skipped**
  — the cart read that used to skip on the seed id now runs.
  `smoke-api`'s dead skip branch removed; historical notes keep
  their original wording.

### 10.4 Pilot runbook + go/no-go

[`runbooks/pilot.md`](./runbooks/pilot.md): one-store Dhangadhi
shape and non-goals, store/rider recruitment + onboarding +
training checklists, COD float cap / daily remittance / weekly
payout+settlement cadence, support staffing, success metrics
with sources and thresholds, stop/rollback criteria with an
orderly-stop procedure, the 31-row go/no-go consolidation of
every T11.01–T11.09 owner action plus T11.10's own (status:
done / proxied / blocked-owner, pilot-critical marked), and the
Boss sign-off block with explicit waivers. README final status
updated to Phases 2–11 complete-by-proxy with the blocked-owner
list named instead of the stale Phase 10 text.

### 10.5 Verification (exact)

- Load smoke: **20/20 invariants, 0 5xx** (§10.1 numbers).
- Security: probes **5/5**; role-matrix **1183/1183** after S1
  fix; targeted batch 1244/1247 before it; ownership/token/
  adapters **65/65**; web catalog fixtures **38/38**.
- Seed: reference-seed scratch proof + demo refusal + prod
  `db:seed` refusal (§10.3); seeded-store `smoke:api` **17/17**.
- `pnpm db:verify`: 22 migrations, SQL **384 passed / 0 failed
  across 21 suites**, hardening **49/49**, concurrency **13/13**
  (with the versioned demo ids).
- Lint **6/6**, typecheck **6/6** (`npx pnpm@9.12.0`), Prettier
  clean on changed files, secrets scan **0 findings** (8 rules).
- Nothing committed or pushed for this task.

### 10.6 What remains (the whole list, honestly)

Everything in pilot.md §7 marked blocked-owner — in short: push

- first hosted CI run; hosting/domain/DNS + staging deploy +
  rollback on the host; storage buckets; Sparrow SMS (pilot-
  critical), eSewa/Khalti sandbox (waivable, COD pilot), push
  credentials; EAS/Play + device checklist; Sentry + alert bridge +
  uptime monitors; Nepali native review; policy + legal sign-off;
  staffed support phone; PITR verification + partition cron + two
  named admins; pilot store/riders onboarded, rehearsal order
  delivered, first real orders, Boss go/no-go signature. Phase 11
  is complete as far as this environment can take it; the pilot
  itself is Boss's to start.

---

## 11. Final verification — Phases 2–11 exit (uncommitted)

One batched pass at `d2113cd` (124 commits on `main`, 107 ahead of
`origin/main`, nothing pushed from this environment), 2026-12-14.
Environment: Node 24.22.1, pnpm 9.12.0 via `npx pnpm@9.12.0`,
PostgreSQL 16.16 + PostGIS on 127.0.0.1:5432 (root `.env` `PGPORT`
is stale at 5433 and was overridden to 5432 for every command),
Redis 7.0.15 on 127.0.0.1:16379 (`TEST_REDIS_URL` set, so the Redis
contract suites ran instead of skipping), caches under
`~/workspace/.cache`. No code was changed for this pass and no test
was weakened; the only file changes are this section and the README
status lines, left uncommitted for the coordinator.

### 11.1 Gate table (exact)

| Gate                                         | Result                                                                                                                                                                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint + typecheck, turbo `--force` uncached   | **11/11 tasks, 0 cached** (lint + typecheck × 5 packages + shared build dependency); root `eslint scripts` clean; hardcoded-string gates web 81 / admin 83 / mobile 49 tsx                                                                                                        |
| `format:check`                               | clean, all matched files                                                                                                                                                                                                                                                          |
| Shared unit                                  | **92/92** (9 files)                                                                                                                                                                                                                                                               |
| Web unit                                     | **272/272** (25 files)                                                                                                                                                                                                                                                            |
| Admin unit                                   | **234/234** (17 files)                                                                                                                                                                                                                                                            |
| Mobile unit                                  | **311/311** (14 files)                                                                                                                                                                                                                                                            |
| API unit (`test:unit`, `src/`)               | **1909/1909** (169 files, 0 skipped — Redis live)                                                                                                                                                                                                                                 |
| Unit total                                   | **2818/2818**                                                                                                                                                                                                                                                                     |
| API e2e serial, fresh `etarkari_test`        | **1601/1601 passed, 66/66 files** — 2 failures, §11.2                                                                                                                                                                                                                             |
| i18n audit                                   | ok: 3176 en = 3176 ne keys, 34 templates, 3156 Devanagari, 20 allowlisted, 37 ASCII-digit reviewer list; human review still required                                                                                                                                              |
| i18n check                                   | ok: 91 error codes, en + ne                                                                                                                                                                                                                                                       |
| OpenAPI check                                | up to date: **180 paths / 231 operations**                                                                                                                                                                                                                                        |
| `db:verify`                                  | green: **22 migrations**, seed, **384 SQL checks / 21 suites**, hardening **49/49**, concurrency **13/13**                                                                                                                                                                        |
| Builds                                       | shared + api + web + admin **4/4** in-repo; mobile web/Android export not re-run here — local `node_modules` still lacks the 8 native packages (§6.4), proven from the frozen-lockfile scratch install at T11.06 (Android Hermes bundle 3.7 MB) and by CI's build job once pushed |
| COD lifecycle smoke (scripted, seeded store) | **25/25**: OTP signup → address → cart 1 kg tomato → quote 130.00 (100 + 30) → COD place, code once → owner console login → accept → preparing → weigh 1.000 kg → ready → rider claim → picked up → code verify → delivered, customer detail delivered/due 0                      |
| `smoke:api` (auth leg, seeded store)         | **17 passed, 0 failed, 0 skipped**                                                                                                                                                                                                                                                |
| `smoke:prod-boot`                            | **22/22** (unsafe env refused naming 8 variables, no secret leak, prod-shaped boot `/ready` database+redis up, Swagger off, clean SIGTERM)                                                                                                                                        |

Two environment incidents during the pass, recorded so the counts
above are read correctly. The first e2e attempt ran in parallel
with the uncached lint/typecheck and unit runs; the shared-package
rebuild raced e2e imports and the 512 MB `/tmp` tmpfs (PostgreSQL
data + binaries live there) filled, crashing PostgreSQL with
`ENOSPC` mid-suite (1126 passed / 455 skipped / 2 failed — not a
product signal). PostgreSQL was restarted from its data directory,
regenerable `/tmp` caches were cleared, `etarkari_test` was
recreated fresh, and the e2e gate was re-run **serially alone**:
the 1601/1601 above. The API unit failure in the parallel attempt
likewise disappeared in the serial re-run (1909/1909). Lesson,
again: on this machine the database suites and the build gates do
not run concurrently.

### 11.2 The two e2e failures are stale tests, not product bugs

Both fail identically in the parallel and clean serial runs, and
both are expectation drift from Phase 11 changes whose targeted
batches never re-ran these two suites in full:

1. `admin-settings.e2e` — "admin reads exactly the allowlist":
   the public config now also returns `esewaEnabled` and
   `khaltiEnabled` (added T11.05, `795a9f1`, env-gated, both
   `false` in the COD-only pilot; unit-covered in
   `public-config.service.test.ts`). The e2e expectation still
   lists the pre-T11.05 six keys.
2. `phase7-smoke.e2e` — the Nepali notification body now renders
   the order number in Devanagari digits (T11.08 digit
   localisation), so `toContain(orderNumber)` with ASCII digits
   no longer matches. The notification itself is correct.

Both expectations were then updated by the coordinator (config
key list gains the two flags; customer body asserted in
Devanagari digits, admin body stays ASCII) and the two files
re-run serially: **9/9 passed**, taking the e2e gate to
**1601/1601**. **Verdict: every gate green.**

### 11.3 Per-phase summary (Phases 2–11)

Exit counts are each phase's own recorded verification; the
Phase 11 row is this pass.

| Phase                    | Exit commit                      | Recorded exit counts                                                                                                                                                    |
| ------------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 Backend foundation     | `2121c76`                        | API 1105 + 19 skipped, e2e 196, shared 85, 3 migrations, SQL 157 / hardening 14 / concurrency 9, OpenAPI 22 paths / 28 ops                                              |
| 3 Catalog & stores       | `86627c5`                        | API 1755 + 19 skipped, e2e 592, shared 85, OpenAPI 60 / 91                                                                                                              |
| 4 Cart, checkout, orders | `56fafd7`                        | API 2278 + 19 skipped, e2e 874, shared 85, 7 migrations, SQL 218 / 32 / 11, OpenAPI 85 / 127                                                                            |
| 5 Payments & wallet      | `ffdb708`                        | API 2617 + 19 skipped, e2e 1056, shared 85, 11 migrations, SQL 295 / 44 / 13, OpenAPI 108 / 151                                                                         |
| 6 Rider & dispatch       | `8ee3d15`                        | API 3132 + 19 skipped, e2e 1374, shared 85, 16 migrations, SQL 331 / 44 / 13, OpenAPI 150 / 197                                                                         |
| 7 Admin & notifications  | `8af83d3`                        | API 3462 + 19 skipped, e2e 1565, shared 85, 20 migrations, SQL 370 / 49 / 13, OpenAPI 170 / 221                                                                         |
| 8 Customer web           | `ed288ec`                        | web 247, shared 87, API unit 1794 + 19 skipped, e2e 1588, OpenAPI 176 / 227                                                                                             |
| 9 Admin console          | `6559614`                        | admin 225, web 247, shared 87, API unit 1794 + 19 skipped, e2e 1588, day-in-life smoke 61/61                                                                            |
| 10 Mobile                | `95cb54f`                        | mobile 283, admin 225, web 247, shared 87, API unit 1794 + 19 skipped, e2e 1588, Nepali COD smoke 70/70                                                                 |
| 11 Hardening & launch    | final exit commit (this section) | unit 2818/2818, e2e 1601/1601 (§11.2), 22 migrations, SQL 384 / 49 / 13, OpenAPI 180 / 231, COD smoke 25/25, `smoke:api` 17/17, prod-boot 22/22, load smoke 20/20 (§10) |

Totals at final verification: **2818 unit tests + 1601 e2e tests
(all passing after §11.2 fix) + 384 SQL checks + 49 hardening + 13 concurrency**,
22 forward-only migrations (`0001`–`0022`), OpenAPI 180 paths /
231 operations, 3176 bilingual i18n keys, 91 bilingual error codes.

### 11.4 What remains — owner-blocked, and the Drive bundle

Nothing credential-free remains. The launch is blocked-owner on
the 31 rows of [`runbooks/pilot.md`](./runbooks/pilot.md) §7,
in short: push `main` + first hosted CI run; hosting/domain/DNS +
staging deploy and rollback on the host; storage buckets; Sparrow
SMS (pilot-critical), eSewa/Khalti sandbox (waivable — COD pilot),
push credentials; EAS/Play accounts + real-device checklist;
Sentry + alert bridge + uptime monitors; native-speaker Nepali
review; policy/legal sign-off; staffed support phone; PITR
verification + partition cron + two named admins; pilot store and
riders onboarded, rehearsal order delivered, first real orders,
and Boss's go/no-go signature (pilot.md §8).

**Drive bundle flag for the coordinator:** Boss's standing
instruction is that the completed project is uploaded to his
Google Drive as a bundle with full git history after Phase 11 +
final verification, with the final report carrying the Drive
link. This pass is that final verification; the bundle upload and
final report are now owed. The bundle should be taken from the final exit commit,
so the archived tree contains its own exit record.
