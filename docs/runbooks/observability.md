# Observability runbook (T11.07)

Error reporting, structured-log shipping, uptime/readiness alerts,
operational alerts routed to a human, and the ops dashboard. Everything
here is **credential-gated**: with no Sentry DSN and no alert webhook the
system runs exactly as before (error log lines only), and each sink turns
on by setting its variables — no code change, no redeploy of anything but
config (client DSNs are build-time, see §2).

Proof without any account, repeatable any time:

```sh
pnpm --filter @etarkari/api build && pnpm smoke:observability
```

That induces an error carrying sentinel secrets through the real reporter
to a fake Sentry ingest (asserting envelope shape and that no sentinel
left), seeds a drift signal through the real alert rules to a fake webhook
(exactly once per cooldown, then resolved), and checks the disabled mode.

## 1. What reports where

| Signal                                          | Sink                                                                             | Gate                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| API 5xx / DB error / unhandled throw            | Sentry event (`service=api`/`api-jobs`, error code + request id tags)            | `SENTRY_DSN`                                   |
| Job failure                                     | Sentry event (`job=<name>` tag) + job-health registry                            | `SENTRY_DSN`                                   |
| Unhandled rejection / uncaught exception        | Sentry event (`source=…` tag); uncaught also exits 1 after a bounded flush       | `SENTRY_DSN`                                   |
| Web/admin boundary crash                        | Sentry event (`service=web`/`admin`)                                             | `NEXT_PUBLIC_SENTRY_DSN` (per app, build-time) |
| Mobile boundary crash                           | Sentry event (`service=mobile`)                                                  | `EXPO_PUBLIC_SENTRY_DSN`                       |
| Drift / stale refunds / stale-ready / readiness | **Critical** alert → webhook, mirrored to Sentry as a message event              | `ALERT_WEBHOOK_URL` (log fallback)             |
| Low stock / queue depth / job failure           | **Warning** alert → webhook                                                      | `ALERT_WEBHOOK_URL` (log fallback)             |
| Everything operational                          | One JSON log line per event on stdout (§4)                                       | always                                         |
| Today + signals + alert/job state               | Admin dashboard “Operations today” + `GET /admin/ops/summary`                    | admin login                                    |
| Liveness / readiness                            | `GET /health`, `GET /ready` on the API; `/` on web/admin — external monitor (§5) | owner monitor account                          |

Redaction (ADR 0009 extended to every sink): events and alerts pass
through `apps/api/src/observability/scrub.ts` — secret-bearing keys at any
depth (passwords, OTP/TOTP, tokens, push tokens, `accountRef`, citizenship
/license numbers, signed/upload URLs, DSN, webhook URL/token, phone,
coordinates) and value patterns in free text (Bearer/JWT, signed-URL query
capabilities, DSN keys, Nepali phone numbers). Callers attach only ids,
counts, codes and paths; request bodies/headers/query strings are never
attached, and no `user` object is sent — join to the audit trail / request
log by `requestId`. Sentinel tests: `scrub.test.ts`,
`error-reporter.test.ts`, logger redaction test, client
`error-reporting.test.ts` in each app. **A new secret-bearing field gets a
scrub key and a sentinel in the same change.**

The Sentry client is a hand-rolled envelope adapter
(`error-reporter.ts`), not `@sentry/node`: the package is not in the
workspace and could not be installed into the repo in this environment;
the envelope format is Sentry's documented ingest protocol
(<https://develop.sentry.dev/sdk/envelopes/>) — newline-delimited JSON
POSTed to `<host>/api/<project-id>/envelope/` with `X-Sentry-Auth`. It
honours 429 `Retry-After`/`X-Sentry-Rate-Limits` by dropping (not
queueing), samples by `SENTRY_SAMPLE_RATE`, and never throws into a
request. If tracing/replay/session-health are ever wanted, swap the
adapter for the official SDK behind the same port and move `scrub.ts`
into its `beforeSend`.

## 2. Sentry setup (owner actions)

1. Create a Sentry organisation and **four projects** (or one project with
   `service` tag filtering — four is cleaner for alert rules):
   `etarkari-api` (platform: Node), `etarkari-web`, `etarkari-admin`
   (JavaScript), `etarkari-mobile` (React Native/JavaScript).
2. Copy each project's DSN (Project → Settings → Client Keys (DSN)).
   A DSN looks like `https://<public-key>@<host>/<project-id>`; the API
   refuses to boot on anything else, naming `SENTRY_DSN`.
3. Set, per environment:
   - API/worker (`deploy/.env.api`): `SENTRY_DSN=…`,
     `SENTRY_ENVIRONMENT=production` (or `staging`),
     `SENTRY_RELEASE=<image tag>` (keep equal to `IMAGE_TAG`),
     optionally `SENTRY_SAMPLE_RATE` (default `1` — all errors; lower
     only if volume/cost demands, and never below what alerting needs).
   - Web/admin build (`deploy/.env.prod`): `WEB_SENTRY_DSN=…`,
     `ADMIN_SENTRY_DSN=…`, `SENTRY_ENVIRONMENT=production`. These are
     baked into the client bundles at image build; changing them means
     rebuilding the web/admin images. Release is wired to `IMAGE_TAG`.
   - Mobile (EAS environment per profile): `EXPO_PUBLIC_SENTRY_DSN=…`,
     `EXPO_PUBLIC_SENTRY_ENVIRONMENT=production`,
     `EXPO_PUBLIC_SENTRY_RELEASE=<app version+build>`.
4. In Sentry, set per-project alert rules (new issue → notify the same
   channel as §3), data-scrubbing defaults on, and retention per your
   privacy policy. Events contain stack traces and request paths — treat
   the Sentry org as production-data-adjacent for access control.
5. Verify: deploy, check the API boot log says
   `Sentry error reporting enabled`, trigger a controlled 5xx in staging
   (or run the smoke against the real DSN shape locally), and confirm the
   event arrives with `service`, `environment`, `release` and no secrets.
   Source-map upload is **not** wired (no SDK/build plugin); client stack
   frames are minified filenames until the owner adds it — recorded as a
   known limit, not silently claimed.

## 3. Alert routing (owner choice of bridge)

The `alert-evaluation` job (every 5 minutes, `RUN_JOBS=true` instance)
judges the signals in §6 and POSTs each firing/resolved alert as JSON to
`ALERT_WEBHOOK_URL` with optional `Authorization: Bearer
$ALERT_WEBHOOK_TOKEN`. Body (version 1, defined in
`apps/api/src/observability/alerts.ts`):

```json
{
  "version": 1,
  "source": "etarkari-api",
  "environment": "production",
  "sentAt": "2026-12-14T16:45:00.000Z",
  "event": "firing",
  "alert": {
    "key": "inventory_drift",
    "severity": "critical",
    "title": "Inventory drift detected",
    "detail": "2 product(s) disagree with the inventory ledger …",
    "value": 2,
    "threshold": 1
  },
  "text": "[critical] Inventory drift detected — 2 product(s) …"
}
```

`text` is the one-line rendering a bridge can forward verbatim. Pick one
bridge (owner decision; none is bundled because each needs the owner's
account):

- **Slack**: an incoming-webhook URL does **not** accept this shape
  directly (it wants `{"text": …}`) — put a tiny relay (Cloudflare
  Worker / n8n / Make) in front that forwards `text`, or use a Slack
  workflow webhook that maps fields. Point `ALERT_WEBHOOK_URL` at the
  relay, set `ALERT_WEBHOOK_TOKEN` to a secret the relay checks.
- **Telegram**: relay to `sendMessage` with the bot token in the relay
  (never in this repo/env), forwarding `text` to the ops chat.
- **Email**: relay via any transactional sender; subject = `[severity]
title`, body = `detail` + dashboard link.

Rules: `ALERT_WEBHOOK_URL` must be https (loopback http excepted for the
smoke); the URL and token are never logged (bridge URLs embed tokens);
delivery failure logs the alert at `error` and retries next cycle (the
key is not marked fired); a standing alert re-fires once per
`ALERT_COOLDOWN_MINUTES` (default 60); clearing sends one `resolved`.
**Unset webhook = log fallback**: alerts are `ALERT …` error lines, and
the admin dashboard says so in plain language — visible, but only to
someone reading logs. Route it before pilot traffic.

## 4. Structured logs: shipping contract

- The API writes **one JSON object per line to stdout** (pino; pretty
  printing is development-only and never in the shipping shape). There
  are **no log files in the container** — do not add file transports;
  the platform collects stdout (Docker `json-file` with the compose log
  rotation, or the host's journal/agent on a VPS, or the PaaS log drain).
- Fields on every line: `level` (numeric: 30 info, 40 warn, 50 error,
  60 fatal), `time` (epoch ms), `pid`, `service=etarkari-api`, `env`,
  `release` (when set), `msg`, and `requestId` on request-scoped lines
  (also echoed as the `x-request-id` response header and in the error
  envelope — the join key between a customer report, the log, and the
  Sentry event's `extra.requestId`).
- Request lines carry method + **path only** (query string stripped),
  status and duration; headers/bodies pass the ADR 0009 redaction list.
  `/health` and `/ready` are not auto-logged (probe noise).
- Job lines keep the `job <name> started|finished rows=<n>
durationMs=<ms> …|failed …` contract (`docs/ops-jobs.md`) — graph
  `rows=` per job and alert on absence: the 15-second jobs
  (`assignment-expiry`, `notification-dispatch`) are the heartbeat that
  the worker is alive; scheduler count and Redis-down symptoms are in
  `docs/runbooks/redis-jobs.md`.
- Shipping guidance by hosting shape: single VPS + compose → Docker log
  rotation is already configured; add a forwarder (Vector/Fluent Bit/
  journald upload) only when you need off-box retention, parsing JSON
  and indexing `level`, `service`, `env`, `requestId`, `msg`. Managed
  platform → enable its stdout drain to the same fields. Retention:
  keep at least the Sentry retention window so a `requestId` join works
  for any event still visible there.

## 5. Uptime + readiness monitors (owner actions)

Create external monitors (UptimeRobot/Better Stack/healthchecks.io or
the host's equivalent — owner account) at 1-minute intervals, alerting
the §3 channel:

| Target                        | Expect                | Meaning when it fires                                   |
| ----------------------------- | --------------------- | ------------------------------------------------------- |
| `https://<api-domain>/health` | 200 `{"status":"ok"}` | Process down / host down — restart path, deploy runbook |
| `https://<api-domain>/ready`  | 200, checks `up`      | DB or Redis unreachable; body names which               |
| `https://<web-domain>/`       | 200/307 to locale     | Storefront down                                         |
| `https://<admin-domain>/`     | 200/307 to login      | Console down                                            |

`/health` never touches dependencies (a DB blip must not restart-loop
healthy processes); `/ready` fails closed (503) so a load balancer
drains. The in-process readiness alert (§6) covers the same ground from
inside; the external monitor is the one that fires when the whole host
is gone — both are needed. TLS expiry alerting on the same domains is
the monitor's other job (Caddy renews, but verify).

## 6. Alert thresholds

Evaluated every 5 minutes by `alert-evaluation`; signals are the same
reads the dashboard shows.

| Key                     | Severity | Fires when                                                                                                                                                                                              | Tunable                      |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `inventory_drift`       | critical | `v_inventory_drift` rows > 0                                                                                                                                                                            | — (healthy is exactly 0)     |
| `refunds_pending_stale` | critical | refunds `pending` > 48 h, count > 0 (T5.09 definition)                                                                                                                                                  | — (matches reports/queues)   |
| `stale_ready_orders`    | critical | ready, unassigned, past `stale_ready_order_alert_minutes`                                                                                                                                               | platform setting (5–240)     |
| `readiness_database`    | critical | DB unreachable from the jobs instance                                                                                                                                                                   | —                            |
| `readiness_redis`       | critical | Redis configured but unreachable                                                                                                                                                                        | —                            |
| `low_stock`             | warning  | low-stock products ≥ threshold                                                                                                                                                                          | `ALERT_LOW_STOCK_COUNT` (10) |
| `queue_depth:<queue>`   | warning  | one queue depth ≥ threshold (refunds/returns/payouts/settlements/notifications-stuck/failed-24h)                                                                                                        | `ALERT_QUEUE_DEPTH` (50)     |
| `job_failure:<job>`     | warning  | a job's latest run failed and has not since succeeded                                                                                                                                                   | —                            |
| `sms_provider_failures` | critical | ≥5 SMS provider failures in the last hour and ≥50% of attempts failing (OTP failures are silent to users by anti-enumeration design; counters are shared-cache buckets written by the sending instance) | —                            |

Cooldown `ALERT_COOLDOWN_MINUTES` (default 60) suppresses re-fires per
key, including flapping. Alert state (active, last fired, routing
configured, evaluated-in-this-process) is on the admin dashboard and
`GET /admin/ops/summary`; on a split api/worker deployment the dispatch
state lives on the worker — the summary says so
(`evaluatedInThisProcess`) while signals stay live from the database.

## 7. Dashboards

- **Admin dashboard → Operations today**: orders placed/delivered, GMV,
  payments paid, dispatch offers/accepts/riders online (Kathmandu day),
  the four headline signals, alert routing/readiness state, failing
  jobs — above the work queues.
- **Range history**: `GET /admin/reports/overview` (orders by status,
  GMV, commission, refunds, signups), `/admin/reports/payments`
  (reconciliation findings live), `/admin/reports/riders` (deliveries,
  earnings, COD outstanding), store sales per store. The ops summary
  deliberately does not duplicate ranges.
- **Queues**: `GET /admin/queues` counts + oldest waits, drill-down per
  worklist.
- **Sentry**: issue volume by `service`/`error_code`/`job` tag is the
  error dashboard; **logs**: `level>=50` rate and job heartbeat (§4).

## 8. Incident first look

1. **Alert fired** → open the admin dashboard: which signal, since when
   (`lastFired`), readiness state. Then the matching surface:
   drift → `SELECT * FROM v_inventory_drift;` (investigate before the
   next stock movement; never hand-edit `inventory` to silence it);
   stale refunds → admin refunds queue + `/admin/reports/payments`;
   stale-ready → manual assign / rider coverage; queue depth → the
   queue's worklist; job failure → log lines `job <name> failed` and
   `docs/ops-jobs.md`; readiness → `docs/runbooks/redis-jobs.md` /
   deploy runbook.
2. **Sentry issue** → note `requestId`, find the request in logs
   (`requestId=<id>`), check `release` against the last deploy
   (rollback lever is `IMAGE_TAG`, deploy runbook §6).
3. **Uptime monitor** → `/health` vs `/ready` split tells process-down
   from dependency-down (§5); host/container state next.
4. **No alerts but something is wrong** → check routing state on the
   dashboard first (webhook configured? evaluated in this process?
   Sentry on?) — the unrouted mode is designed to be visible there,
   not silent.

## 9. Owner actions checklist

- [ ] Sentry org + projects created; DSNs set (§2); test event seen.
- [ ] Alert bridge chosen and `ALERT_WEBHOOK_URL`/`ALERT_WEBHOOK_TOKEN`
      set on the worker; test alert received (seed drift in staging or
      temporarily lower `ALERT_LOW_STOCK_COUNT` to 1).
- [ ] Uptime monitors on the four targets (§5) alerting the same channel.
      Interim implementation 2026-12-25: `.github/workflows/uptime.yml`
      probes the four live Render targets (`etarkari-api` `/health` +
      `/ready`, `etarkari-web` `/`, `etarkari-admin` `/`) every
      6 hours with cold-start-tolerant retries; a red run emails the
      repo owner. 6-hourly is deliberate on Render free (750 shared
      instance-hours/month; frequent pings would keep all three
      services awake and exhaust it). Replace with a 1–5 minute
      external monitor when hosting is always-on. Sentry DSNs
      verified present (names only) in Render env on 2026-12-25:
      `SENTRY_DSN` + `SENTRY_ENVIRONMENT` on etarkari-api,
      `NEXT_PUBLIC_SENTRY_DSN` + `NEXT_PUBLIC_SENTRY_ENVIRONMENT`
      on etarkari-web and etarkari-admin; a test event in Sentry is
      still the owner's to confirm.
- [ ] Log retention/forwarder decision made (§4).
- [ ] Thresholds reviewed for pilot scale (`ALERT_LOW_STOCK_COUNT`,
      `ALERT_QUEUE_DEPTH`, cooldown).
