# Ops jobs

Scheduled work for E-Tarkari, in two families that must not be confused:

1. **API maintenance jobs** — run inside the API process, as the
   `app_backend` role, through `apps/api/src/modules/jobs` (T2.17).
2. **Partition maintenance** — runs outside the API, monthly, as the
   **owner role**, from an ops cron. It is deliberately not an API job.

## API maintenance jobs

| Job                    | Cadence      | Work                                                                                                                                                                                                                                                            |
| ---------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `otp-cleanup`          | daily        | `DELETE FROM otp_codes WHERE created_at < now() - 1 day`                                                                                                                                                                                                        |
| `refresh-cleanup`      | daily        | `DELETE FROM refresh_tokens WHERE expires_at < now() - 7 days`                                                                                                                                                                                                  |
| `drift-check`          | every 15 min | `SELECT count(*) FROM v_inventory_drift`; alert when non-zero                                                                                                                                                                                                   |
| `upload-cleanup`       | hourly       | delete unconfirmed `file_uploads` past their 1-hour window, then their bytes (T3.02)                                                                                                                                                                            |
| `batch-expiry`         | daily        | flip `available` `stock_batches` with `expiry_date` before today (Asia/Kathmandu) to `expired`, auditing `batch.expire` per batch; no spoilage movement (G8) (T3.09)                                                                                            |
| `cart-cleanup`         | daily        | flip `active` `carts` with `updated_at` older than 7 days to `abandoned`; lines stay as history, the next add starts a fresh cart (T4.04)                                                                                                                       |
| `assignment-expiry`    | every 15 s   | flip stale `offered` `rider_assignments` (30 s offers) to `expired` and re-offer each still-ready order to the next riders, auditing `assignment.expire`/`assignment.offer` per row; at most 100 orders per run, rerun no-op (T6.04)                            |
| `order-expiry`         | every minute | auto-cancel `pending` orders past the `order_accept_timeout_minutes` accept deadline (seeded 30, migration 0007) with reason `store_timeout`, auditing `order.auto_cancel` per order; stock/coupon release and prepaid refunds are the DB trigger's (T4.10)     |
| `rider-licence-expiry` | daily        | flip `approved` riders whose `license_expiry` is on/before today (Asia/Kathmandu) to `offline` + `kyc_status='expired'` (licence document to `expired` too), auditing `rider.license_expired` per rider; pending/rejected riders untouched, rerun no-op (T6.03) |
| `money-reconciliation` | daily        | read-only checks: per-order `payments`/`refunds` vs `orders.payment_status`, wallet ledger sums vs balances, refunds pending > 48 h; alert on findings, never auto-fix (T5.09)                                                                                  |

(The SQL binds the cutoff as a parameter computed from the app clock; the
effect is the statement above. The seven-day grace on refresh tokens keeps
recently expired rows available for reuse-detection forensics.)

### Which instance runs them

`RUN_JOBS=true` on **exactly one** process/instance; `false` everywhere
else. With `RUN_JOBS=false` no processor starts — no timers, no queue, no
worker.

- With `REDIS_URL` set (always, in production): BullMQ, queue `maintenance`,
  one repeatable scheduler per job keyed by the job name. Registration is an
  upsert, so restarts and redeploys update the same schedule instead of
  stacking duplicates. A second `RUN_JOBS=true` instance would mostly share
  work rather than duplicate it, but do not rely on that — set it once.
- Without `REDIS_URL` (development): in-process timers calling the same job
  functions. There is no cross-instance coordination in this mode, so two
  instances would run every job twice. Production cannot be in this mode:
  the env schema refuses production without `REDIS_URL`.

First runs after boot are staggered (assignment-expiry ~15 s,
order-expiry ~30 s, drift-check
~1 min, otp-cleanup ~5 min, refresh-cleanup ~6 min, upload-cleanup
~7 min, batch-expiry ~8 min, cart-cleanup ~9 min,
rider-licence-expiry ~11 min, money-reconciliation ~10 min) rather than a full
interval later, so a frequently restarted deployment still cleans
up — and orders that expired while the API was down are cancelled
first. The jobs are idempotent; an extra run is harmless.

### Logs and failures

Every run logs `job <name> started`, then
`job <name> finished rows=<n> durationMs=<ms>` (drift-check adds
`drift=<n>`, batch-expiry `expired=<n>`, cart-cleanup `abandoned=<n>`,
assignment-expiry `expired=<n> reoffered=<n> failed=<n>`,
order-expiry `cancelled=<n> failed=<n> timeoutMinutes=<n>`,
rider-licence-expiry `expired=<n>`, money-reconciliation `findings=<n> orderMismatches=<n> walletMismatches=<n> staleRefunds=<n>`), or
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
  `ready_for_pickup` for the admin manual assign — the
  stale-ready alert is T6.10. One order failing to expire does
  not fail the run — it counts as `failed`, logs at `error`
  with the order id, stays offered, and the next run (15
  seconds later) retries it.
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
- Timer mode: a failed run is logged and the next tick is the retry. A tick
  that arrives while the previous run is still going is skipped and logged,
  never stacked.
- BullMQ mode: a failed run is retried 3 times with exponential backoff
  (from 60 s); after that the next scheduled run is the retry. Completed
  jobs are kept (last 50) and failed jobs (last 100) in Redis for
  inspection.
- Redis down at boot does not stop the API from serving. Scheduler
  registration is logged at `error` and the queued registration lands when
  Redis returns; until then no maintenance job runs. Treat that log line as
  an incident, not noise.

There is no HTTP endpoint to trigger a job. `JobsService.runJob(name)` /
`enqueueJob(name)` are the manual triggers for tests and a future ops CLI.

Renaming a job is an operational act, not a refactor: the name is the
BullMQ scheduler id, so a rename strands the old scheduler in Redis until
it is removed there.

### Adding a job

Stale-offer-expiry landed with dispatch (T6.04) and licence
expiry at T6.03; the stale `ready_for_pickup` alert and rider
location staleness are T6.10. To add a job: add a definition in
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
