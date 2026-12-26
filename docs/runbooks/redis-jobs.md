# Runbook: Redis + maintenance jobs (`RUN_JOBS`)

Operational contract for the one Redis instance and the maintenance
jobs. Design: ADR 0013 (cache port), ADR 0019 (job runner); job
catalogue and cadences: [`../ops-jobs.md`](../ops-jobs.md).

**Scheduler selection (`JOB_RUNNER`, 2026-12-26 quota fix):**
`timer` is the default in every environment, production included —
jobs run on in-process timers on the single `RUN_JOBS=true` instance
and Redis is used only for OTP cooldowns, rate limits, the token
deny-list and cache. `bullmq` is explicit opt-in for a dedicated,
non command-metered Redis (requires `REDIS_URL`). Reason: BullMQ's
background polling (blocking pop, stalled checks, per-minute
scheduler re-registration, 15-second-job bookkeeping) burned the
pilot's whole 500k-command/month Upstash free quota in about a day
with almost no users, endangering the fail-closed email-login rate
limits. Sections below that mention schedulers/queue keys apply to
`bullmq` mode; in timer mode there are no queue keys and jobs keep
firing while Redis is down. The T11.02 measurements were taken in
BullMQ mode against Redis 7.0.15 — the staging checklist in §6
mirrors that proof and says which mode each step assumes.

## 1. The `RUN_JOBS` single-instance rule

- Set `RUN_JOBS=true` on **exactly one** API process/instance;
  `RUN_JOBS=false` on every other. With `false`, no processor starts:
  no timers, no queue, no worker (the boot log says so). The instance
  still serves traffic and shares the cache, rate limits and
  deny-list through Redis.
- The boot log of the jobs instance warns: `RUN_JOBS=true: this
process runs scheduled maintenance jobs. Exactly one instance may
set this.` If that line appears in two instances' logs, fix the
  deployment config — do not rely on the safety net below.
- Safety net, not a licence: with BullMQ, two `RUN_JOBS=true`
  instances **share** the work instead of duplicating it (verified
  live at T11.02: 13 schedulers total after both registered — 16 since
  T11.05/T11.07/T11.09 added `push-receipts`, `alert-evaluation`
  and `retention-purge` — each 15-second
  job executed once per tick across both processes, a manual and a
  delayed enqueue each executed exactly once). Registration is an
  upsert keyed by job name, so restarts/redeploys update the same
  schedule. In timer mode (the default) there is no such
  coordination: two `RUN_JOBS=true` instances run every job twice.
  The jobs are idempotent, so that is waste and double drift reports,
  not corruption — but steady state must still be exactly one.
  (Production still requires `REDIS_URL` for rate limits/deny-list;
  it just no longer makes Redis the scheduler.)
- During a rolling deploy, brief overlap of two `RUN_JOBS=true`
  instances is safe for the reason above. Steady state is still one.
- Renaming a job in BullMQ mode strands its old scheduler in Redis
  under the old name; remove it there
  (`DEL <prefix>bull:maintenance:repeat:<old>` and its `:timestamp`
  job keys) as part of the rename deploy. Timer mode strands nothing.

## 2. Redis configuration (staging/production)

- **Version:** Redis 7.x (CI runs `redis:7-alpine`; local proof on
  7.0.15). Managed or self-hosted; one instance is enough for pilot
  scale (the whole keyspace measured ~2 MB with all schedulers,
  counters and deny entries live).
- **`maxmemory-policy noeviction` (required).** Every key class is
  load-bearing: BullMQ schedulers/queue state, rate-limit counters,
  deny-list entries, OTP cooldowns. Eviction (`allkeys-lru` etc.)
  would silently delete schedulers (jobs stop, §5) or deny entries
  (revoked access tokens revive until expiry) under memory pressure
  — exactly when the system is busiest. With `noeviction`, writes
  fail loudly instead, and every subsystem's failure posture (§4) is
  fail-open-and-logged rather than silently wrong. Size memory so
  the limit is never approached: 256 MB is orders of magnitude above
  pilot need; alert at 50 %.
- **Persistence: AOF `appendfsync everysec`** (or the managed
  equivalent). Rationale: the schedulers, counters and deny-list
  survive a Redis restart, so jobs keep cadence and revocations stay
  revoked. Without persistence the system still self-heals (§5) —
  schedulers re-register within ~15 min of Redis returning (BullMQ
  mode; timer mode has no schedulers to lose) — but
  rate-limit windows and deny entries reset, and the first job
  iteration after re-registration fires immediately for all 16 jobs.
  Persistence is cheap at this keyspace size; take it.
- **Key prefix:** `REDIS_KEY_PREFIX` namespaces everything
  (`etarkari:` cache keys, `etarkari:bull:maintenance:...` queue
  keys). Two environments may share one Redis only with different
  prefixes (verified live: a second prefix got its own schedulers (13 at T11.02; 16 now)
  and ran its own jobs; the first environment was untouched).
  Prefer separate instances per environment anyway; prefix isolation
  is the fallback, not the plan.
- **Auth/TLS:** `REDIS_URL` with password (and `rediss://` where the
  provider offers it). Redis must never be reachable from the public
  internet; it holds session-revocation and abuse-control state.
- **Clients:** timer mode (default): 1 connection per API instance
  (cache). BullMQ mode: the `RUN_JOBS=true` instance holds ~3
  (cache, queue, worker); `RUN_JOBS=false` instances hold 1.

## 3. What lives in Redis (monitoring keys)

Prefix below is `REDIS_KEY_PREFIX` (default `etarkari:`).

| Keys                                             | Meaning                                                                                                             | Healthy shape                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `<prefix>bull:maintenance:repeat:<job>` (×15)    | One BullMQ scheduler per maintenance job                                                                            | Exactly 15. Fewer = data loss or wrong prefix; more = renamed job stranded or second environment |
| `<prefix>bull:maintenance:delayed`               | Next iterations waiting                                                                                             | Non-empty; next due within 15 s (fastest cadence)                                                |
| `<prefix>bull:maintenance:completed` / `:failed` | Bounded job history (50 / 100 kept)                                                                                 | `failed` not growing; inspect entries after any `job <name> failed` log                          |
| `<prefix>rl:*`                                   | Rate-limit counters (`rl:global:ip:…`, `rl:route:otpVerify:phone:…`, `rl:login:id:<hash>`, `rl:otp:ip:…:<date>`, …) | TTLs ≤ window; a counter far above its limit = active abuse or a stuck client                    |
| `<prefix>deny:sid:<family>`                      | Revoked-session deny-list                                                                                           | TTL ≤ 900 s (access-token TTL); count ≈ recent logouts/revocations                               |
| `<prefix>otp:cd:<purpose>:<phone>`               | OTP resend cooldowns                                                                                                | TTL ≤ 60 s                                                                                       |
| `<prefix>sms:budget:<date>`                      | SMS daily budget counter                                                                                            | Below `SMS_DAILY_BUDGET`; 80 % warning in logs                                                   |

Alert on: `/ready` reporting `redis: down` (503), any
`could not register maintenance schedulers` error, scheduler count
≠ 15, `used_memory` > 50 % of `maxmemory`, and absence of
`job notification-dispatch finished` / `job assignment-expiry
finished` log lines for > 2 minutes from the `RUN_JOBS` instance
(the 15-second jobs are the heartbeat; silence means jobs stopped).

## 4. Redis down: symptoms per subsystem (measured)

The API keeps serving. Coarse limits and the deny-list fail open;
credential/OTP limits fail **closed** by design (email login codes
are refused while Redis errors — the 2026-12-26 quota-exhaustion
symptom). The database remains authoritative where it matters.

| Subsystem          | Behaviour while Redis is down                                                                                                                      | Bound / backstop                                                                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health`          | 200                                                                                                                                                | —                                                                                                                                                           |
| `/ready`           | **503**, `redis: down` — load balancer should drain the instance                                                                                   | Recovers on Redis return, no restart needed                                                                                                                 |
| Maintenance jobs   | Timer mode: keep firing (jobs are DB work). BullMQ mode: do not run; queue/worker/cache errors logged (throttled to ~1 line/min each since T11.02) | BullMQ schedulers re-register ≤ ~15 min after Redis returns (queued upserts usually land immediately); first iteration of each job fires on re-registration |
| Rate limits        | Coarse/global fail open; credential + OTP limits fail closed (429)                                                                                 | OTP per-phone daily cap and verify attempts are enforced in PostgreSQL                                                                                      |
| Deny-list          | Fail open: a revoked access token works again                                                                                                      | ≤ access-token TTL (900 s); refresh token stays revoked in PostgreSQL                                                                                       |
| OTP request/verify | Refused 429 while Redis errors (fail-closed limiter); cooldown/budget checks fail open                                                             | Recovers when Redis/quota returns; DB caps above; SMS budget counter resets                                                                                 |
| Login / refresh    | Email-code login refused 429 (above); refresh of a live session works normally                                                                     | Refresh rotation/reuse detection is PostgreSQL state                                                                                                        |

## 5. Incidents

**Redis restarted / flushed / failed over to empty (data loss).**
Symptoms: scheduler count 0, job heartbeat stops, deny-list and
counters empty, `/ready` green again once Redis answers. Since
T11.02 the runner re-asserts scheduler registration periodically
(cadence-neutral upsert; every 15 min since the 2026-12-26 quota
fix — the original 60 s tick cost one upsert per job per minute),
so BullMQ jobs resume within ~15 minutes with no
API restart — verified live after `FLUSHALL` (healed in ~52 s) and
after a full Redis shutdown/restart. Expect one immediate run of
every job on re-registration (idempotent by design). No operator
action needed beyond confirming the heartbeat and scheduler count
return; investigate the data loss itself (persistence config, §2).

**Redis down for minutes.** Follow §4: traffic serves, credential
limits fail closed, timer jobs keep firing (BullMQ jobs pause).
Restore Redis; confirm `/ready` 200, heartbeat present, scheduler
count 15 in BullMQ mode, and a
`maintenance schedulers re-registered after Redis failure` log line
(or queued upserts landing silently). Order-expiry/assignment-expiry
catch up on their next ticks; nothing needs manual replay.

**Jobs not firing but Redis healthy.** Check, in order: exactly one
instance logs `RUN_JOBS=true`; scheduler count is 15 under the
expected prefix; the `failed` set / `job <name> failed` logs (a job
failing repeatedly retries 3× with backoff, then waits for its next
scheduled run); worker connected (`CLIENT LIST`).

**Memory pressure.** `noeviction` means writes start failing:
symptoms look like §4 (fail-open) plus Redis `OOM` errors in the API
log. Raise `maxmemory` / instance size; do not switch to an
eviction policy to make the errors stop (§2).

## 6. Staging verification checklist (mirrors the T11.02 local proof)

Run once per staging environment, and after any Redis/provider
change. Record results in the phase notes. Steps 1–4 and the
scheduler counts assume `JOB_RUNNER=bullmq`; in the default timer
mode there are no schedulers — verify instead that the jobs
instance logs `JOB_RUNNER=timer`, the 15-second heartbeat lines
appear, and no `bull:` keys are created.

1. Boot one API with `RUN_JOBS=true`, one with `false`, both with
   `REDIS_URL` set. Logs: jobs instance registers 15 schedulers;
   other logs `RUN_JOBS=false`. `/ready` shows `redis: up` on both.
2. Scheduler count in Redis is exactly 16
   (`--scan --pattern '<prefix>bull:maintenance:repeat:*'`, excluding
   `:timestamp` job keys); intervals match `docs/ops-jobs.md`
   (15 s assignment/notification, 60 s order-expiry/staleness,
   15 min drift, daily cleanups).
3. Watch logs 2 minutes: all 16 jobs finish once (first iteration is
   immediate on registration); 15-second jobs repeat on cadence;
   nothing runs on the `RUN_JOBS=false` instance.
4. Start a second `RUN_JOBS=true` instance briefly: scheduler count
   stays 16 and each tick still executes once across both. Remove it.
5. Rate limits: 11 OTP verifies for one phone → 429 from the 11th,
   counter key `rl:route:otpVerify:phone:<phone>` = 11+; 11 console
   logins for one identifier → 429, `rl:login:id:<hash>` present.
   Split requests across both instances — the counter is shared.
6. Deny-list: OTP login on instance A, logout, `deny:sid:<family>`
   exists with TTL ≤ 900, the access token is 401 on instance B.
   Rotate a refresh token, replay the old one → 401
   `REFRESH_REUSED`, the family's access token is 401 everywhere.
7. Flush/failover drill (staging only): `FLUSHALL` or restart Redis
   without persistence. Jobs pause, API serves, `/ready` reflects
   Redis state; schedulers return to 15 and the heartbeat resumes
   within ~15 min **without** an API restart (BullMQ mode; in timer
   mode jobs never paused — only counters/deny-list reset).
8. Redis-down drill: stop Redis for 2 minutes. `/health` 200,
   `/ready` 503, OTP login still works, error logs are throttled
   (~1/min/source, not a flood). Restore; confirm §5 recovery.
9. Confirm `CONFIG GET maxmemory-policy` = `noeviction` and
   persistence (AOF) is on.
