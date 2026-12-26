# Ops jobs

Scheduled work for E-Tarkari, in two families that must not be confused:

1. **API maintenance jobs** — run inside the API process, as the
   `app_backend` role, through `apps/api/src/modules/jobs` (T2.17).
2. **Partition maintenance** — runs outside the API, monthly, as the
   **owner role**, from an ops cron. It is deliberately not an API job.

## API maintenance jobs

| Job                        | Cadence (first run)    | Owner            | Idempotency / rerun                                                                | Work                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ---------------------- | ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `otp-cleanup`              | daily (~5 min)         | API (`RUN_JOBS`) | delete predicate; rerun deletes nothing the first took                             | `DELETE FROM otp_codes WHERE created_at < now() - 1 day`                                                                                                                                                                                                                                                                                                                                                                      |
| `refresh-cleanup`          | daily (~6 min)         | API (`RUN_JOBS`) | delete predicate; rerun deletes nothing the first took                             | `DELETE FROM refresh_tokens WHERE expires_at < now() - 7 days`                                                                                                                                                                                                                                                                                                                                                                |
| `drift-check`              | every 15 min (~1 min)  | API (`RUN_JOBS`) | read-only; alert repeats while drift stands                                        | `SELECT count(*) FROM v_inventory_drift`; alert when non-zero                                                                                                                                                                                                                                                                                                                                                                 |
| `upload-cleanup`           | hourly (~7 min)        | API (`RUN_JOBS`) | rows first, bytes best-effort; at most 500 rows/run, rerun finds nothing taken     | delete unconfirmed `file_uploads` past their 1-hour window, then their bytes (T3.02)                                                                                                                                                                                                                                                                                                                                          |
| `batch-expiry`             | daily (~8 min)         | API (`RUN_JOBS`) | only `available` batches flip; rerun flips/audits nothing                          | flip `available` `stock_batches` with `expiry_date` before today (Asia/Kathmandu) to `expired`, auditing `batch.expire` per batch; no spoilage movement (G8) (T3.09)                                                                                                                                                                                                                                                          |
| `cart-cleanup`             | daily (~9 min)         | API (`RUN_JOBS`) | only `active` carts flip; rerun flips nothing                                      | flip `active` `carts` with `updated_at` older than 7 days to `abandoned`; lines stay as history, the next add starts a fresh cart (T4.04)                                                                                                                                                                                                                                                                                     |
| `assignment-expiry`        | every 15 s (~15 s)     | API (`RUN_JOBS`) | per-order lock + re-judge; at most 100 orders/run, rerun no-op                     | flip stale `offered` `rider_assignments` (30 s offers) to `expired` and re-offer each still-ready order to the next riders, auditing `assignment.expire`/`assignment.offer` per row (T6.04)                                                                                                                                                                                                                                   |
| `rider-location-staleness` | every minute (~45 s)   | API (`RUN_JOBS`) | per-rider lock + re-judge; at most 100 riders/run, rerun no-op, no duplicate audit | force `online` riders with no location update for over 10 minutes `offline`, cancelling open offers, auditing `rider.offline` (actor null, `reason: 'location_stale'`); `busy` and active-delivery riders never forced (T6.10)                                                                                                                                                                                                |
| `stale-ready-order-alert`  | every 5 min (~2 min)   | API (`RUN_JOBS`) | alert repeats every run while stale; re-offer capped/excluded, no duplicate offers | alert (hook seam) on `ready_for_pickup` orders older than `stale_ready_order_alert_minutes` (seeded 15, migration 0016) with no accepted assignment, ids/age only, and attempt a re-dispatch within the offer caps (`via: 'stale_ready_redispatch'`); at most 100 orders/run (T6.10)                                                                                                                                          |
| `order-expiry`             | every minute (~30 s)   | API (`RUN_JOBS`) | per-order lock + re-judge; at most 100 orders/run, rerun no-op                     | auto-cancel `pending` orders past the `order_accept_timeout_minutes` accept deadline (seeded 30, migration 0007) with reason `store_timeout`, auditing `order.auto_cancel` per order; stock/coupon release and prepaid refunds are the DB trigger's (T4.10)                                                                                                                                                                   |
| `rider-licence-expiry`     | daily (~11 min)        | API (`RUN_JOBS`) | only `approved` riders flip; rerun no-op                                           | flip `approved` riders whose `license_expiry` is on/before today (Asia/Kathmandu) to `offline` + `kyc_status='expired'` (licence document to `expired` too), auditing `rider.license_expired` per rider; pending/rejected riders untouched (T6.03)                                                                                                                                                                            |
| `money-reconciliation`     | daily (~10 min)        | API (`RUN_JOBS`) | read-only transaction; alert repeats while findings stand                          | read-only checks: per-order `payments`/`refunds` vs `orders.payment_status`, wallet ledger sums vs balances, refunds pending > 48 h; alert on findings, never auto-fix (T5.09)                                                                                                                                                                                                                                                |
| `notification-dispatch`    | every 15 s (~10 s)     | API (`RUN_JOBS`) | claim lease + attempts guard; at most 50 rows/run, rerun no-op for terminal rows   | claim due `pending` push/SMS rows (`FOR UPDATE SKIP LOCKED`, attempts at claim, 2-min lease), send outside the claim tx (push via `PUSH_PROVIDER`; SMS via `SmsService` under the daily budget), mark `sent`/`skipped`/`failed` or retry with backoff (15 s doubling, 5 attempts); prune dead device tokens; Expo sends batch ≤100/request and record tickets for `push-receipts`; redacted `last_error` only (T7.07, T11.05) |
| `push-receipts`            | every 15 min (~12 min) | API (`RUN_JOBS`) | resolved tickets deleted; rerun no-op for resolved rows; at most 1000 checked/run  | read Expo push receipts for tickets ≥15 min old (Expo clears receipts after 24 h; older tickets swept), delete resolved tickets, prune `device_tokens` Expo reports `DeviceNotRegistered`; no-op sweep when the provider has no receipts (T11.05)                                                                                                                                                                             |
| `alert-evaluation`         | every 5 min (~90 s)    | API (`RUN_JOBS`) | read-only signals; per-key cooldown dedupes delivery, resolved sent once           | judge drift / stale refunds (>48 h) / low-stock / stale-ready / queue depths / readiness / job failures against thresholds and route firing+resolved alerts to `ALERT_WEBHOOK_URL` (log fallback), criticals mirrored to Sentry (T11.07; `docs/runbooks/observability.md`)                                                                                                                                                    |
| `retention-purge`          | daily (~13 min)        | API (`RUN_JOBS`) | delete predicates, batch-bounded 5,000/table; rerun deletes nothing the first took | delete terminal `notifications` read > 180 days / unread > 365 days (never `pending`) and `device_tokens` unseen > 180 days; audit logs and location partitions are never purged here (T11.09, `docs/runbooks/data-protection.md` §3)                                                                                                                                                                                         |

All sixteen are owned by the one API instance with `RUN_JOBS=true`
(see below) and run as `app_backend` with a null actor; none needs
the owner role or DDL. The only scheduled work outside that
instance is the monthly partition cron at the end of this file.

(The SQL binds the cutoff as a parameter computed from the app clock; the
effect is the statement above. The seven-day grace on refresh tokens keeps
recently expired rows available for reuse-detection forensics.)

### Which instance runs them

`RUN_JOBS=true` on **exactly one** process/instance; `false` everywhere
else. With `RUN_JOBS=false` no processor starts — no timers, no queue, no
worker.

- `JOB_RUNNER=timer` (default, production included): in-process timers
  calling the job functions. Redis — still required in production for
  OTP/rate-limit/deny-list/cache — is not the scheduler, so queue polling
  cannot burn a metered command quota (2026-12-26: BullMQ polling used
  the pilot's whole 500k/month Upstash free quota in about a day). There
  is no cross-instance coordination in this mode, so two
  `RUN_JOBS=true` instances would run every job twice (idempotent, but
  wasteful) — set it once.
- `JOB_RUNNER=bullmq` (explicit opt-in, requires `REDIS_URL`, dedicated
  non command-metered Redis only): BullMQ, queue `maintenance`, one
  repeatable scheduler per job keyed by the job name. Registration is an
  upsert, so restarts and redeploys update the same schedule instead of
  stacking duplicates. A second `RUN_JOBS=true` instance would mostly share
  work rather than duplicate it, but do not rely on that — set it once.

First runs after boot are staggered (notification-dispatch ~10 s,
assignment-expiry ~15 s,
order-expiry ~30 s, rider-location-staleness ~45 s, drift-check
~1 min, alert-evaluation ~90 s, stale-ready-order-alert ~2 min, otp-cleanup ~5 min,
refresh-cleanup ~6 min, upload-cleanup ~7 min, batch-expiry
~8 min, cart-cleanup ~9 min, money-reconciliation ~10 min,
rider-licence-expiry ~11 min, push-receipts ~12 min,
retention-purge ~13 min) rather than a full interval later,
so a frequently restarted deployment still cleans up — and
orders that expired while the API was down are cancelled first.
The jobs are idempotent; an extra run is harmless (the two
alert jobs re-alert while their finding stands, by design).

### Logs and failures

Every run logs `job <name> started`, then
`job <name> finished rows=<n> durationMs=<ms>` (drift-check adds
`drift=<n>`, batch-expiry `expired=<n>`, cart-cleanup `abandoned=<n>`,
assignment-expiry `expired=<n> reoffered=<n> failed=<n>`,
rider-location-staleness `forcedOffline=<n> cancelledOffers=<n> failed=<n>`,
stale-ready-order-alert `stale=<n> reoffered=<n> failed=<n> thresholdMinutes=<n>`,
order-expiry `cancelled=<n> failed=<n> timeoutMinutes=<n>`,
rider-licence-expiry `expired=<n>`, money-reconciliation `findings=<n> orderMismatches=<n> walletMismatches=<n> staleRefunds=<n>`,
notification-dispatch `claimed=<n> sent=<n> skipped=<n> failed=<n> retried=<n> prunedDevices=<n>`,
push-receipts `checked=<n> resolved=<n> prunedDevices=<n> expired=<n>`,
alert-evaluation `firing=<n> delivered=<n> resolved=<n> drift=<n> staleRefunds=<n> lowStock=<n> staleReady=<n>`, retention-purge
`notifications=<n> deviceTokens=<n>`), or
`job <name> failed durationMs=<ms>: <error>` at `error`.

- A non-zero cart-cleanup count additionally logs at `warn` with the
  count. No audit rows: a cart is not consequential. Every cart
  mutation bumps `carts.updated_at`, so the boundary is last
  activity; a cart being mutated holds its row lock and is not
  abandoned underneath the mutation.
- A non-zero batch-expiry count additionally logs at `warn`: expired
  stock was sitting on a shelf. The job writes no spoilage movement
  (G8) — each flip's `batch.expire` audit row carries the remainder,
  and the store reconciles stock by hand.
- A non-zero assignment-expiry count additionally logs at
  `warn` with the expired/re-offered counts. Each flip audits
  `assignment.expire` (actor null) and each re-offer
  `assignment.offer`; an order whose offers are spent (fifteen
  total) or that nobody is in radius for stays
  `ready_for_pickup` for the admin manual assign and the
  stale-ready alert below. One order failing to expire does
  not fail the run — it counts as `failed`, logs at `error`
  with the order id, stays offered, and the next run (15
  seconds later) retries it.
- A stale ready order additionally logs at `error` through the
  `StaleReadyOrderAlertHook` seam, with the order/store ids,
  order number, ready age and offer counts (never a customer
  name, phone, address or location; at most 100 orders a run,
  oldest ready first). Stale is `ready_for_pickup`, unassigned,
  no accepted assignment, and `ready_at` at least
  `stale_ready_order_alert_minutes` old (seeded 15 by migration
  0016; integer 5–240, anything malformed falls back to 15).
  `ready_at` is the first ready stamp — a rider drop does not
  restamp it — so the age is the customer's total wait. Each
  run also attempts a re-dispatch (`via:
'stale_ready_redispatch'`) through the ordinary dispatch
  guards: five open offers, fifteen total, nearest eligible
  riders, never re-asking a rider previously assigned the
  order. That rescues an order when a rider came online after
  the original rounds and is a no-op once the offers are spent;
  the fallback remains the admin manual assign and the rider
  pull listing. **The alert repeats every five-minute run
  while an order waits and writes no audit row** — the
  money-reconciliation rule: the finding stands until a human
  fixes it, the cadence is the rate limit, and the re-offers
  audit themselves. One order failing to judge counts as
  `failed`, logs at `error` with the order id, and is retried
  next run; an order decided between scan and lock is neither
  alerted nor offered. Clean data is silent. When
  Sentry/metrics land, they implement the hook; until then the
  error log is the alert.
- A non-zero rider-location-staleness count additionally logs
  at `warn` with the forced-offline and cancelled-offer
  counts. Only `online` riders silent for over 10 minutes
  flip (a null `location_updated_at` counts as silent);
  dispatch already stopped offering them work at five silent
  minutes, so this takes the row itself offline and cancels
  its open offers, auditing `rider.offline` (actor null,
  `reason: 'location_stale'`, silence age — never the
  location). A `busy` rider is never forced — mid-delivery
  silence must not disturb the delivery — and neither is an
  `online` rider who nevertheless holds an active delivery.
  The 10 minutes is a constant, not a setting (the roadmap's
  line, like the 30-second offer TTL). A ping or accept that
  locks first wins the per-rider re-judgement; one rider
  failing counts as `failed` and is retried next minute. The
  rider returns by going online with a fresh pin.
- A non-zero order-expiry count additionally logs at `warn` with
  the count and timeout: a store let orders die unaccepted, which
  is operator-visible. Each cancellation audits `order.auto_cancel`
  (actor null). One order failing to cancel does not fail the run —
  it counts as `failed`, logs at `error` with the order id, stays
  pending, and the next minute's run retries it. The timeout is the
  `order_accept_timeout_minutes` platform setting (seeded 30 by
  migration 0007; integer 5–1440, anything malformed falls back to
  30). Scheduled orders expire a timeout before their scheduled
  time (never sooner than a timeout after placement, never later
  than a day after it); a run cancels at most 100 orders.
- A non-zero rider-licence-expiry count additionally logs at
  `warn` with the count and the Kathmandu date: a rider just lost
  the ability to work and operations may need to chase renewal.
  Only `approved` riders flip (a pending rider stays in the
  review queue, where approval itself refuses a lapsed licence);
  a busy rider is forced offline too, their order stays assigned
  and they may keep pinging until it ends, but they cannot go
  online or take new work. Between runs the online gate also
  refuses a lapsed licence, so the daily cadence bounds how long
  the row says `approved`, not whether the rider can work.
  Renewal is the rider updating the licence date, which re-pends
  KYC for re-approval.
- A non-zero drift count additionally logs at `error` through the
  `DriftAlertHook` seam. Stock is written only through
  `inventory_movements`, so drift means a bug or a manual edit: investigate
  before the next stock movement. When Sentry/metrics land, they implement
  that hook; until then the error log is the alert.
- A non-zero money-reconciliation finding count additionally logs at
  `error` through the `MoneyReconciliationAlertHook` seam, with the
  offending order/user/refund ids and amounts (lists capped at 100
  per check, counts true; never names, phones or provider
  payloads). The job is report-only — its transaction is read-only,
  it writes no audit row, and it never recomputes a payment status,
  touches a balance or processes a stale refund: a discrepancy means
  some other path is broken, and healing the cached value would
  destroy the evidence. Findings stay visible live on
  `GET /admin/reports/payments` (the same checks, same snapshot
  rules) until a human fixes the cause and corrects the rows, so
  the alert repeats daily while a finding stands. Clean data is
  silent. When Sentry/metrics land, they implement the hook; until
  then the error log plus the report are the alert.
- Notification dispatch is at-least-once by design (T7.07): the
  claim transaction increments `attempts` and leases the row for
  two minutes in `next_attempt_at`; provider calls happen with no
  transaction held, and each outcome marks in its own transaction
  guarded by the claimed attempt count. A crash after the provider
  accepted but before the mark therefore re-sends after the lease
  — a duplicate push, never a lost one — and a row that kills
  every dispatcher still exhausts its five attempts and parks
  `failed`. `skipped` means nothing to send to (no device tokens,
  every token dead and pruned, recipient deleted, SMS daily
  budget exhausted); a fail-loud stub adapter (`PUSH_PROVIDER=fcm`,
  SMS `aakash`) parks `failed` at once with
  `push_not_implemented`/`sms_not_implemented` rather than
  spinning. The live Sparrow/Expo adapters (T11.05) retry
  transport/provider errors with the same backoff; Expo
  `DeviceNotRegistered` tickets/receipts prune the device row.
  `last_error` and the dispatch logs carry only redacted codes
  (`push_provider_error`, `no_device_tokens`, …) plus the
  notification id — never a body, token or phone. A non-zero
  `failed` count additionally logs at `warn`. Retention is the
  `retention-purge` job below (T11.09).
- Retention purge (T11.09) deletes terminal notifications read
  over 180 days ago or unread over 365 days ago — never `pending`
  rows, however old: an undelivered push/SMS row is a stuck queue
  for the queue-depth alert to surface, not history to erase —
  and device tokens unseen for over 180 days (provider-evidenced
  dead tokens prune sooner; re-registering refreshes
  `last_seen_at`). Each delete is bounded to 5,000 oldest rows
  per run (migration 0022 indexes), so a backlog drains over
  successive days. It never touches `audit_logs` (evidence;
  `app_backend` holds no DELETE) or `rider_location_history`
  (owner-cron partition DROP below). Policy:
  `docs/runbooks/data-protection.md` §3.
- Timer mode: a failed run is logged and the next tick is the retry. A tick
  that arrives while the previous run is still going is skipped and logged,
  never stacked.
- BullMQ mode: a failed run is retried 3 times with exponential backoff
  (from 60 s); after that the next scheduled run is the retry. Completed
  jobs are kept (last 50) and failed jobs (last 100) in Redis for
  inspection.
- Redis down at boot does not stop the API from serving. In timer mode
  jobs keep firing; in BullMQ mode scheduler registration is logged at
  `error` and the queued registration lands when Redis returns (until
  then no maintenance job runs). Either way, credential rate limits
  fail closed while Redis errors, so treat it as an incident, not noise.

There is no HTTP endpoint to trigger a job. `JobsService.runJob(name)` /
`enqueueJob(name)` are the manual triggers for tests and a future ops CLI.

Renaming a job is an operational act, not a refactor: in BullMQ mode the
name is the scheduler id, so a rename strands the old scheduler in Redis
until it is removed there. Timer mode strands nothing.

### Adding a job

Stale-offer-expiry landed with dispatch (T6.04), licence
expiry at T6.03, the stale `ready_for_pickup` alert plus
rider location staleness at T6.10, and notification dispatch
at T7.07, push receipts at T11.05, alert evaluation at
T11.07 and retention purge at T11.09 — sixteen API jobs in
all, confirmed against the
definitions in `maintenance-jobs.ts` (names,
cadences, first runs, batch limits and log details above). To add a job: add a definition in
`apps/api/src/modules/jobs/maintenance-jobs.ts` (name, interval, idempotent
`run`), and it is scheduled by both runners with the same logging. A job
that needs DDL or the owner role does not belong there — see below.

## Partition maintenance (owner-role cron, monthly)

`rider_location_history` is partitioned by month. Two functions from
`0001_baseline.sql` maintain it:

```sql
SELECT ensure_rlh_partition((now() + interval '1 month')::date);
SELECT drop_old_rlh_partitions(3);
```

Run both **monthly**, as the **owner role** (`MIGRATION_DATABASE_URL`),
from cron on the ops host or the database host — for example on the 1st of
the month, `ensure` first, then `drop`:

```cron
# E-Tarkari rider-location partitions: owner role, monthly.
# MIGRATION_DATABASE_URL comes from the ops environment/secret store.
15 3 1 * * psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT ensure_rlh_partition((now() + interval '1 month')::date);" -c "SELECT drop_old_rlh_partitions(3);"
```

- The API's location ping (T6.03) inserts into
  `rider_location_history` as `app_backend` (INSERT grant only is
  needed; no DDL, no owner switch). History appends are throttled
  to one row per rider per 30 seconds in the database, so a
  missed partition month grows the default partition slowly —
  but it still grows, and the sticky-default warning below
  applies.
- `ensure_rlh_partition` creates next month's partition if it does not
  exist and returns its name. Running it monthly keeps one month of
  headroom; running it more often is harmless.
- `drop_old_rlh_partitions(3)` drops monthly partitions older than the
  retention window and returns how many it dropped. Retention is a `DROP`,
  because row `DELETE` on this table is blocked by the append-only trigger
  by design.

### Why this is not an API job

Both functions are plain `LANGUAGE plpgsql` with **no `SECURITY DEFINER`**,
and they execute DDL (`CREATE TABLE ... PARTITION OF`, `DROP TABLE`). The
API connects as `app_backend`, which has no DDL rights — deliberately
(least privilege, migration `0002`). Calling them from the API would fail,
and granting DDL to `app_backend` to make it work would hand every API bug
the ability to drop tables. Do not do that. If this ever moves into the
application, it needs its own design (a `SECURITY DEFINER` wrapper with a
fixed, reviewed body, or a separate worker running as the owner), not a
grant.

### If the cron is missed

Rows for a month with no partition land in
`rider_location_history_default` instead of failing, so a missed month is
silent. It is also sticky: once the default partition holds rows for a
month, creating that month's partition fails until those rows are moved.
Check after any missed run, and alert on the cron's exit code:

```sql
-- Partitions that exist:
SELECT inhrelid::regclass FROM pg_inherits
 WHERE inhparent = 'rider_location_history'::regclass;

-- Rows stranded in the default partition (should be 0):
SELECT count(*) FROM rider_location_history_default;
```
