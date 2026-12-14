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
