# Runbook: deployment, secrets, rollback

Production shape from T11.03: container images for api/web/admin
(one api image also runs the jobs worker and the migration job),
Caddy terminating TLS, PostgreSQL 16 + PostGIS, Redis 7. Hosting
choice and rationale: [`../decisions/0024-hosting.md`](../decisions/0024-hosting.md).
Redis/jobs operations: [`redis-jobs.md`](./redis-jobs.md).

## 1. Shape and owner prerequisites

`docker-compose.prod.yml` runs: `caddy` (only published ports,
80/443), `web`, `admin`, `api` (`RUN_JOBS=false`), `worker` (same
image, `RUN_JOBS=true`, exactly one), one-shot `bootstrap` +
`migrate`, `db` (PostGIS), `redis`. Frontend network: caddy/web/
admin/api. Backend network is `internal: true`: api/worker/
bootstrap/migrate/db/redis, no published ports, no route out.

Before the first deploy the owner must supply (none exist yet):

1. Hosting account(s) per ADR 0024 (recommended: Hetzner Singapore
   VPS + Neon Singapore PostgreSQL) and a payment method.
2. A domain, with DNS `A`/`AAAA` records for the web, admin, and api
   hostnames pointing at the VPS. Caddy issues certificates
   automatically once DNS resolves and 80/443 are reachable.
3. Generated secrets in `deploy/.env.prod` + `deploy/.env.api`
   (templates beside them; §3). `chmod 600`, never committed.
4. Object storage account + buckets per `storage.md` (T11.04,
   adapter live). Provider contracts: SMS, payments and push
   adapters are implemented (T11.05, `providers.md`) but
   credential-gated — each stays off until its owner credentials
   exist, and production boot refuses the log/local development
   adapters. A COD-only pilot (payments disabled) is a valid
   production shape. **A customer pilot needs real SMS** — OTP
   login cannot work without Sparrow credentials.

Host hardening baseline: SSH keys only, firewall allowing 22/80/443
only, automatic security updates, Docker log rotation is in compose.

### 1.1 Free pilot on Oracle Always Free (chosen 2026-12-16)

The pilot runs this same compose stack on one Oracle Always Free
ARM VM (`VM.Standard.A1.Flex`) with a DuckDNS name; `admin.`/`api.`
under it resolve to the same host (DuckDNS wildcard), so the three
`WEB_DOMAIN`/`ADMIN_DOMAIN`/`API_DOMAIN` values come from that one
name. Deploy-day order, before §2:

1. `sudo bash deploy/oracle-host-setup.sh` — Docker, swap, security
   updates, awscli, and opening 80/443 in the VM's own firewall
   (Oracle's Ubuntu image blocks everything but SSH internally;
   opening the VCN Security List alone is not enough).
2. Fill `deploy/.env.prod` + `deploy/.env.api` (§3), including
   Sparrow SMS and Cloudflare R2 — production refuses to boot
   without them. The R2 public bucket needs public access enabled
   and its `pub-….r2.dev` URL configured, or product image URLs
   come back empty; the private bucket stays fully private.
3. §2 build/up, then §4.1 first admin + reference seed.
4. `sudo bash deploy/install-cron.sh` — schedules the nightly
   database backup to the private R2 bucket
   (`deploy/backup-to-r2.sh`, 02:30) and monthly partition
   maintenance, with log rotation. The self-hosted pilot database
   has no point-in-time recovery (§5), so do not skip this; verify
   the first backup object lands in R2 before calling it done.

### 1.2 Free pilot on Render + Neon (chosen 2026-12-20)

`render.yaml` is the blueprint: three free Docker web services
(`etarkari-api`, `etarkari-web`, `etarkari-admin`, Singapore), Neon
PostgreSQL, Upstash Redis, Cloudflare R2, Sentry. The API runs jobs
in-process (`RUN_JOBS=true`, exactly one instance). Migrations and
the reference seed run against Neon separately as the owner role
(§4); the API service only ever gets the least-privilege
`app_backend` connection string.

No custom domain is needed for login. Bare `*.onrender.com` hosts
are separate sites (`onrender.com` is a public suffix), so
`SameSite=Strict` cookies set by the API host would never be sent
from web/admin. Web/admin therefore run in **same-origin mode**
(`NEXT_PUBLIC_API_URL=same-origin`): the browser calls relative
`/api/v1/*` on the web/admin host, the Next.js server proxies to
`API_INTERNAL_URL` (the API service URL, e.g.
`https://etarkari-api.onrender.com` — confirm the hostname Render
actually assigned; a taken service name gets a suffix), and the
session/CSRF cookies are first-party, host-only
(`COOKIE_DOMAIN` unset — never `.onrender.com`, browsers reject
public-suffix cookie domains), `Secure`, `SameSite=Strict`, CSRF
double-submit unchanged. Mobile/rider, webhooks and `/health` call
the API host directly. `API_INTERNAL_URL` is baked into the
web/admin images at build time (rewrite target) and also read at
runtime for web SSR, so changing it needs a redeploy with rebuild.

Known pilot caveats: proxied web/admin traffic may share per-IP
rate-limit buckets at the API (proxy egress IP;
`TRUST_PROXY_HOPS` stays `1` so direct callers cannot spoof
`X-Forwarded-For` — verify the session IP in API logs at first
deploy), `OTP_DAILY_CAP_PER_IP` is sized up in the blueprint for
that shared bucket, and Next's proxy caps a proxied request at
~30 s (R2 presigned uploads bypass the proxy; only local-adapter
uploads would feel it, and production storage is R2).

When a real domain arrives: point `api.`/`admin.`/apex at the three
services, set web/admin `NEXT_PUBLIC_API_URL=https://api.<domain>`,
set `COOKIE_DOMAIN=.<domain>` and the origin allowlists to the new
hosts, rebuild web/admin — same-origin proxying turns itself off.

## 2. Deploy from a tag

```bash
git fetch --tags && git checkout <release-tag>
# deploy/.env.prod: IMAGE_TAG=<release-tag> (and domains/secrets)
docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml build
docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml up -d
docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml ps
```

`up -d` order is enforced by `depends_on`: db/redis healthy →
`bootstrap` (roles/extensions/grants, superuser) → `migrate`
(owner role) → api/worker → caddy after web/admin/api are healthy.
A failed migration stops the deploy before new code serves; the
previous containers keep running only if the deploy is aborted
before `up` recreates them — take the §5 backup first regardless.

Images are tagged `etarkari-{api,web,admin}:<IMAGE_TAG>`; keep the
previous tag's images on the host (do not `docker image prune -a`
after a deploy) so rollback is a restart, not a rebuild. Web/admin
images bake in `NEXT_PUBLIC_*` origins at build time: a domain
change is a rebuild, not a restart.

Staging is the same file on a separate host/stack with staging
domains, separate secrets, separate database and Redis. Never share
a database or Redis prefix between staging and production.

## 3. Environment and secret inventory

Two files, split by blast radius. `deploy/.env.prod` feeds compose
interpolation only and is never mounted into a container;
`deploy/.env.api` is the api/worker `env_file`. The API never
receives owner/superuser credentials. Warning: `docker compose
config` prints interpolated secrets — never paste its output into
issues or chat.

| Variable                                                                                                                                                                                                                                                   | Where set                       | Notes / rotation                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IMAGE_TAG`                                                                                                                                                                                                                                                | `.env.prod`                     | Release tag; rollback lever (§6)                                                                                                                                                                                                                                                              |
| `WEB_DOMAIN`, `ADMIN_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`                                                                                                                                                                                                   | `.env.prod`                     | DNS + TLS; changing domains rebuilds web/admin                                                                                                                                                                                                                                                |
| `POSTGRES_SUPERUSER_PASSWORD`                                                                                                                                                                                                                              | `.env.prod`                     | Bootstrap only; rotate by updating file + `up bootstrap` (re-runs `ALTER ROLE`)                                                                                                                                                                                                               |
| `DB_OWNER_PASSWORD`                                                                                                                                                                                                                                        | `.env.prod`                     | Migration role; same rotation path                                                                                                                                                                                                                                                            |
| `DB_APP_PASSWORD`                                                                                                                                                                                                                                          | `.env.prod`                     | App role, embedded in `DATABASE_URL`; rotate + recreate api/worker                                                                                                                                                                                                                            |
| `REDIS_PASSWORD`                                                                                                                                                                                                                                           | `.env.prod`                     | `requirepass` + inside `REDIS_URL`; rotate + recreate redis/api/worker (brief jobs pause, self-heals)                                                                                                                                                                                         |
| `NEXT_PUBLIC_IMAGE_BASE_URL`                                                                                                                                                                                                                               | `.env.prod` (build arg)         | Public; CDN origin matching `S3_PUBLIC_BASE_URL` (storage runbook §6)                                                                                                                                                                                                                         |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                                                                                                                                                                                                                  | `.env.api`                      | ≥32 chars, distinct. Rotating invalidates all sessions — schedule it, expect re-login                                                                                                                                                                                                         |
| `ENCRYPTION_KEY`, `ENCRYPTION_KEY_VERSION`, `ENCRYPTION_KEY_PREVIOUS`, `ENCRYPTION_KEY_PREVIOUS_VERSIONS`                                                                                                                                                  | `.env.api`                      | 32-byte base64. **Back up separately from the DB**; loss = TOTP/KYC unreadable. Rotate via version bump + previous-key retention, never by replacement                                                                                                                                        |
| `HMAC_KEY`                                                                                                                                                                                                                                                 | `.env.api`                      | Rotating invalidates outstanding OTP/recovery hashes (short-lived; low impact)                                                                                                                                                                                                                |
| `SMS_PROVIDER=sparrow`, `SMS_API_KEY`, `SMS_SENDER_ID`, `SPARROW_BASE_URL`, `SMS_DAILY_BUDGET`                                                                                                                                                             | `.env.api`                      | Sparrow adapter implemented (T11.05), credential-gated; real values only from the SMS contract; `log` refused in prod; confirm the HTTPS `SPARROW_BASE_URL` for the account (`providers.md`)                                                                                                  |
| `PUSH_PROVIDER=expo`, `EXPO_ACCESS_TOKEN`                                                                                                                                                                                                                  | `.env.api`                      | Expo push implemented (T11.05); token only when enhanced push security is enabled for the EAS project; `log` refused in prod                                                                                                                                                                  |
| `STORAGE_PROVIDER=s3`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_PUBLIC_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `S3_PUBLIC_BASE_URL`, `S3_SIGNED_DOWNLOAD_TTL_SECONDS`                                              | `.env.api`                      | From the storage account; buckets/policies/CORS/lifecycle in `storage.md`; `local` refused in prod                                                                                                                                                                                            |
| `ESEWA_ENABLED`, `ESEWA_MERCHANT_ID`, `ESEWA_SECRET_KEY`, `ESEWA_FORM_URL`, `ESEWA_STATUS_URL`, `ESEWA_CALLBACK_URL`, `KHALTI_ENABLED`, `KHALTI_SECRET_KEY`, `KHALTI_BASE_URL`, `KHALTI_CALLBACK_URL`, `KHALTI_WEBSITE_URL`, `PAYMENT_RETURN_REDIRECT_URL` | `.env.api`                      | eSewa/Khalti adapters implemented (T11.05), credential-gated and disabled until merchant credentials + sandbox proof exist; enabling either requires its full set (HTTPS provider URLs) or boot refuses; `PAYMENT_RETURN_REDIRECT_URL` is the optional storefront landing for browser returns |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE`, `SENTRY_SAMPLE_RATE`                                                                                                                                                                                 | `.env.api` (optional)           | Error reporting (T11.07, `observability.md` §2); unset DSN disables cleanly, malformed DSN refuses boot; keep `SENTRY_RELEASE` = `IMAGE_TAG`                                                                                                                                                  |
| `ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_TOKEN`, `ALERT_COOLDOWN_MINUTES`, `ALERT_LOW_STOCK_COUNT`, `ALERT_QUEUE_DEPTH`                                                                                                                                         | `.env.api` (optional)           | Operational alerts (T11.07, `observability.md` §3/§6); unset webhook = error-log fallback; URL/token never logged                                                                                                                                                                             |
| `DB_POOL_MAX`, `DB_STATEMENT_TIMEOUT_MS`, `DB_IDLE_TX_TIMEOUT_MS`                                                                                                                                                                                          | `.env.api` (optional)           | Defaults 10 / 10000 / 15000; pool math §9                                                                                                                                                                                                                                                     |
| `REDIS_KEY_PREFIX`                                                                                                                                                                                                                                         | `.env.api`                      | Default `etarkari:`; per-environment isolation fallback                                                                                                                                                                                                                                       |
| `OTP_TTL_SECONDS`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_VERIFY_ATTEMPTS`, `OTP_DAILY_CAP_PER_PHONE`, `OTP_DAILY_CAP_PER_IP`                                                                                                                             | `.env.api` (optional)           | Defaults in template; attempts ≤10 (DB CHECK)                                                                                                                                                                                                                                                 |
| `JWT_ACCESS_TTL_SECONDS`, `JWT_REFRESH_TTL_DAYS`, `JWT_ISSUER`, `JWT_AUDIENCE`, `TOTP_ISSUER`                                                                                                                                                              | `.env.api` (optional)           | Issuer/audience must differ per environment                                                                                                                                                                                                                                                   |
| `LOG_LEVEL`                                                                                                                                                                                                                                                | `.env.api`                      | `info` default                                                                                                                                                                                                                                                                                |
| `NODE_ENV`, `PORT`, `APP_URL`, `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGINS`, `CONSOLE_ORIGINS`, `WEB_ORIGINS`, `COOKIE_SECURE=true`, `SWAGGER_ENABLED=false`, `TRUST_PROXY_HOPS=1`, `TZ=Asia/Kathmandu`, `DB_SSL`, `RUN_JOBS`                               | compose `environment:`          | Derived/forced by `docker-compose.prod.yml`; do not duplicate in `.env.api`. `RUN_JOBS` differs api vs worker by design                                                                                                                                                                       |
| `MIGRATION_DATABASE_URL`                                                                                                                                                                                                                                   | **nowhere in prod containers**  | Migration runs via `scripts/db.mjs` env (`PGHOST/PGPORT/PGDATABASE/DB_OWNER_USER/DB_OWNER_PASSWORD`); the API refuses boot if it ever equals `DATABASE_URL`                                                                                                                                   |
| `DEV_FIXED_OTP`, `COOKIE_DOMAIN`, `PHONE_ALLOWED_REGEX`, `STORAGE_LOCAL_DIR`                                                                                                                                                                               | unset in prod                   | `DEV_FIXED_OTP` presence refuses boot; others keep schema defaults                                                                                                                                                                                                                            |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_WEB_URL` (admin legal links, T11.08)                                                                                                                                                           | web/admin build args (compose)  | Public origins baked at build                                                                                                                                                                                                                                                                 |
| `WEB_SENTRY_DSN`, `ADMIN_SENTRY_DSN`, `SENTRY_ENVIRONMENT`                                                                                                                                                                                                 | `.env.prod` (build args)        | Client error reporting (T11.07); empty disables; changing rebuilds web/admin                                                                                                                                                                                                                  |
| `API_INTERNAL_URL`                                                                                                                                                                                                                                         | web runtime (compose)           | `http://api:4000` for SSR                                                                                                                                                                                                                                                                     |
| `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_WEB_URL` (mobile legal links, T11.08), `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_SENTRY_ENVIRONMENT`, `EXPO_PUBLIC_SENTRY_RELEASE`                                                                                        | EAS environment (T11.06/T11.07) | Mobile; never committed                                                                                                                                                                                                                                                                       |

Generation recipes are in the two templates. Passwords embedded in
URLs must be URL-safe (base64url). The API validates everything at
boot and names offending variables without printing values
(`apps/api/src/config/env.schema.ts`); `pnpm smoke:prod-boot` proves
both refusal and clean boot (§8).

## 4. Migrations on deploy (owner role)

- Migrations are forward-only SQL in `db/migrations/`, applied in
  order by `scripts/db.mjs migrate` as `etarkari_owner`, recorded in
  `schema_migrations` with checksums. The app role `app_backend`
  has no DDL rights; hardening checks prove it.
- `bootstrap` (superuser) creates/rotates roles, installs
  extensions, and sets grants/default privileges. It is idempotent
  and runs on every `up`. The dev init script
  `db/init/01-extensions.sql` hardcodes a published development
  password and is **never** mounted in production.
- `scripts/db.mjs` refuses `up`/`migrate` under
  `NODE_ENV=production|staging` when the passwords are unset (the
  built-in defaults are published dev passwords).
- Write migrations expand-first (add columns/tables, backfill,
  switch code, contract in a later release) so the previous image
  can run against the new schema during rollback (§6). A migration
  that breaks the previous image makes rollback a restore.
- Before a deploy containing migrations: confirm the §5 backup/PITR
  point exists, read the migration diff, and watch `migrate` logs
  (`docker compose logs migrate`) before declaring the deploy done.

### 4.1 Operator one-shots from the api image

The deploy host needs no repo checkout or pnpm for operator tasks:
the api image carries the compiled `create-admin` CLI, the db CLI
(`scripts/db.mjs`, incl. `seed-reference`) and
`scripts/partition-maintenance.sh`. All three run as the **owner
role**, never the app role, so they are invoked with owner
credentials supplied for that one command — never added to
`deploy/.env.api` (the API must not hold them, §3). The examples
below read the owner password from `deploy/.env.prod` into the
shell without printing it; with managed PostgreSQL, substitute the
provider host/credentials (`PGHOST`/`PGSSLMODE`, §7) and build
`MIGRATION_DATABASE_URL` from the secret store instead.

```bash
cd <deploy-checkout>   # docker-compose.prod.yml + deploy/.env.*
set -a; . deploy/.env.prod; set +a   # IMAGE_TAG + DB passwords, shell only
COMPOSE="docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml"

# First admin (password prompted, no echo; --confirm-production is
# required because NODE_ENV=production). Full handover:
# data-protection.md §5.
$COMPOSE run --rm -e NODE_ENV=production \
  -e MIGRATION_DATABASE_URL="postgres://etarkari_owner:${DB_OWNER_PASSWORD}@db:5432/etarkari" \
  api node apps/api/dist-scripts/scripts/create-admin.js \
  --phone +97798XXXXXXXX --email <owner email> --name "<Full Name>" \
  --confirm-production

# Production reference seed (categories/settings only, idempotent,
# refuses demo rows). db.mjs reads PGHOST/DB_OWNER_* like `migrate`.
$COMPOSE run --rm -e NODE_ENV=production \
  -e PGHOST=db -e PGPORT=5432 -e PGDATABASE=etarkari \
  -e DB_OWNER_USER=etarkari_owner -e DB_OWNER_PASSWORD \
  api node scripts/db.mjs seed-reference

# Monthly partition maintenance (cron this; alert on non-zero exit,
# exit 2 = stranded default-partition rows — data-protection.md §3).
$COMPOSE run --rm \
  -e MIGRATION_DATABASE_URL="postgres://etarkari_owner:${DB_OWNER_PASSWORD}@db:5432/etarkari" \
  api sh scripts/partition-maintenance.sh
```

`docker compose run` starts the service's dependencies unless told
otherwise; on a host where the stack is already up that is a no-op
check. Add `--no-deps` only when `db` is known healthy. Note the
password travels in the one-shot container's environment (visible
in `docker inspect` to anyone with Docker access on the host, who
already owns the deployment); it is never written into `.env.api`
or the long-running api/worker containers.

## 5. Backup and PITR requirement

Production requirement: **point-in-time recovery with ≥7 days
retention** on the managed PostgreSQL (ADR 0024), verified by a
restore rehearsal before launch and drilled in T11.09. Plus a
nightly logical `pg_dump` copied off the provider (object storage,
T11.04) as a provider-independent copy.

Full policy, the timed local restore drill, retention and the
admin handover: `data-protection.md`. Incident procedure:
`incident.md`.

If PostgreSQL is self-hosted in compose (staging/fallback shape),
there is no PITR: minimum is a nightly `pg_dump` shipped off-host
plus host volume snapshots, RPO ~24 h, stated plainly wherever that
shape runs. Do not run production money data on that RPO without
the owner accepting it in writing.

Redis needs no backup: AOF `everysec` on its volume, and total loss
self-heals (schedulers re-register ≤~60 s; deny-list/rate counters
reset within their TTL bounds — `redis-jobs.md` §4–5).

## 6. Rollback

1. Set `IMAGE_TAG` in `deploy/.env.prod` to the previous release
   tag (images kept on host per §2).
2. `docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml up -d`
   — bootstrap/migrate re-run as no-ops (migrations already applied
   are skipped); api/worker/web/admin return to the previous image.
3. Run the §8 smoke checklist; watch job heartbeat logs from
   `worker` (15-second jobs) for 2 minutes.

Database: migrations are **not** rolled back. Expand-first
migrations (§4) keep the previous image compatible. If a deploy
corrupted data or a migration is incompatible, stop writes (scale
api/worker to 0 or put Caddy in maintenance), restore via PITR to
just before the deploy, then start the previous image — that is a
restore, with data loss bounded by the restore point, and it is an
owner decision. Rehearse image rollback on staging every release;
rehearse PITR restore per
`data-protection.md` §1 (local logical drill proven T11.09).

## 7. Managed PostgreSQL / Redis override

With managed PostgreSQL (ADR 0024 recommendation), the `db` service
and `bootstrap` are replaced by the provider. Create a
`docker-compose.managed.yml` override on the host (not committed —
it contains the provider hostname):

```yaml
services:
  api:
    environment:
      DATABASE_URL: postgres://app_backend:<pw>@<provider-host>:5432/etarkari?sslmode=require
      DB_SSL: 'true'
    depends_on: !override
      migrate: { condition: service_completed_successfully }
      redis: { condition: service_healthy }
  worker:
    environment:
      DATABASE_URL: postgres://app_backend:<pw>@<provider-host>:5432/etarkari?sslmode=require
      DB_SSL: 'true'
    depends_on: !override
      migrate: { condition: service_completed_successfully }
      redis: { condition: service_healthy }
  migrate:
    environment:
      PGHOST: <provider-host>
      PGSSLMODE: require
    depends_on: !override {}
  bootstrap: { profiles: ['disabled'] }
  db: { profiles: ['disabled'] }
```

One-time provider setup replaces `bootstrap`: create the database,
extensions (`postgis`, `citext`, `pg_trgm`), the `app_backend` role
with the grants/default privileges from `scripts/db.mjs` `up()`,
and confirm the migration role owns the schema. Verify role DDL is
permitted before committing to the provider (ADR 0024). Managed
Redis similarly replaces `REDIS_URL` and the `redis` service, but
only after verifying `noeviction` semantics and BullMQ behaviour
against `redis-jobs.md` §2/§6 — the default remains self-hosted
Redis on the VPS.

## 8. Smoke checklist (every deploy)

```bash
curl -fsS https://<api-domain>/health
curl -fsS https://<api-domain>/ready        # database + redis up
SMOKE_API_BASE_URL=https://<api-domain> pnpm smoke:api
DATABASE_URL=… REDIS_URL=… pnpm smoke:prod-boot   # against staging/local, not prod data
```

- [ ] `/health` 200, `/ready` 200 with database+redis `up`
- [ ] `smoke:api` public leg green (config, categories, banners,
      store catalog when `SMOKE_STORE_SLUG` set)
- [ ] Web store loads over HTTPS, Nepali/English switch works,
      catalog images render; admin console login page loads
- [ ] `worker` logs show 16 schedulers registered and 15-second job
      heartbeat; `api` logs show `RUN_JOBS=false`
- [ ] TLS certificates valid for all three hostnames; HTTP
      redirects to HTTPS
- [ ] OTP login end-to-end **only once real SMS credentials exist**
      (T11.05); without them production boot refuses the log adapter,
      so a booted API with `SMS_PROVIDER=sparrow` and no delivery is a
      provider-account problem, not a stub
- [ ] No demo seed data in production (demo seed refuses production
      and is not in the image; reference seed only, run from the api
      image as in §4.1, which itself refuses a database containing
      demo rows — T11.10)
- [ ] Pilot launches only through `pilot.md` §7 go/no-go + §8 sign-off

## 9. Scaling notes

- Scale `api` replicas freely (`--scale api=N` behind Caddy's
  `reverse_proxy api:4000` DNS round-robin); every replica keeps
  `RUN_JOBS=false`. `worker` stays at exactly one replica —
  BullMQ makes brief overlap safe during deploys, steady state is
  one (`redis-jobs.md` §1).
- DB connections: `DB_POOL_MAX` (10) × (api replicas + worker) must
  stay under the PostgreSQL/provider connection limit; use the
  provider pooler for the API if replicas grow, direct connection
  for migrations.
- Redis: `noeviction` + AOF `everysec`, 256 MB cap in compose
  (keyspace measured ~2 MB); alert at 50% (`redis-jobs.md` §3).
  Never switch to an eviction policy to relieve pressure.
- Next standalone servers are stateless; scale web/admin the same
  way. Uploads are object storage (T11.04), never container disk —
  `STORAGE_PROVIDER=local` is refused in production for this reason.
- First bottleneck will be the single VPS / single PostgreSQL;
  ADR 0024 lists the revisit triggers toward AWS Mumbai.
