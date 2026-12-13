# ADR 0019: Maintenance jobs — BullMQ with Redis, timers without

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D9's job-runner half; operational detail in
  `docs/ops-jobs.md`.

## Context

Phase 2 needs three maintenance jobs — OTP cleanup (daily), refresh-token
cleanup (daily), inventory drift check (every 15 minutes) — running as the
least-privilege `app_backend` role, on exactly one instance. Production has
Redis (ADR 0013 makes it mandatory there); development may not. The jobs
themselves are idempotent SQL; what differs between environments is only
scheduling and coordination.

## Decision

**One job-definition list, two runners, selected by `REDIS_URL` presence;
`RUN_JOBS=true` on exactly one instance.**

- With Redis: BullMQ, queue `maintenance`, one repeatable scheduler per job
  keyed by job name via `upsertJobScheduler` — registration is an upsert, so
  restarts and redeploys update the same schedule instead of stacking
  duplicates (the literal `repeat` + `jobId` spelling strands the old
  schedule when an interval changes). Worker concurrency 1; failures retry
  3 times with exponential backoff; completed/failed jobs are kept in
  bounded numbers for inspection. Keys live under `${REDIS_KEY_PREFIX}bull`.
- Without Redis: in-process timers calling the same definitions, first runs
  staggered minutes after boot (so a frequently restarted deployment still
  cleans up), no jitter (one instance, deterministic timing is testable),
  overlapping ticks skipped and logged, timers `unref`ed and cleared on
  shutdown.
- With `RUN_JOBS=false` no processor starts — no timers, no queue, no
  worker. Manual `runJob`/`enqueueJob` still work; an explicit trigger is
  not a processor starting itself. There is no HTTP trigger endpoint.
- One execution wrapper owns the log contract for both modes
  (`started` / `finished rows=<n> durationMs=<ms>` / `failed …`), and a
  non-zero drift count additionally alerts through the `DriftAlertHook`
  seam — today an `error` log, later Sentry/metrics implementing the hook.
- Redis down at boot does not stop the API serving: scheduler registration
  logs at `error` and lands when Redis returns. Treat that log line as an
  incident.
- Partition maintenance (`ensure_rlh_partition`,
  `drop_old_rlh_partitions`) is **not** an API job: it executes DDL the
  runtime role deliberately does not have, and runs monthly as the owner
  role from ops cron (`docs/ops-jobs.md`). Granting DDL to `app_backend` to
  pull it in-process is explicitly rejected.

## Consequences

- Renaming a job is an operational act, not a refactor: the name is the
  BullMQ scheduler id, and a rename strands the old scheduler in Redis until
  removed there.
- Timer mode has no cross-instance coordination; two `RUN_JOBS=true`
  instances would run every job twice. The jobs are idempotent, so this is
  wasteful rather than corrupting — but set it once.
- At Phase 2 exit the BullMQ adapter is tested through an injected fake
  queue/worker factory asserting the registration contract; it has not run
  against a live Redis in this environment. CI with a Redis service should
  add one live queue round-trip.
- Adding a job is one definition in `maintenance-jobs.ts` (name, interval,
  idempotent `run`); both runners pick it up with the same logging.

## Alternatives rejected

- **BullMQ required everywhere:** rejected for the same reason as ADR 0013 —
  development and tests must run without Redis.
- **External cron hitting an HTTP endpoint:** rejected. It adds an
  authenticated trigger surface to protect, and the schedule would live
  outside the repo that defines the jobs.
- **`@nestjs/schedule`:** rejected. It covers timers only; the Redis mode
  would still need BullMQ beside it, splitting one concern across two
  schedulers.
