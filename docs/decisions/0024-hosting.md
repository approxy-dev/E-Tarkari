# ADR 0024: Hosting — Singapore VPS compute + managed PostgreSQL

- **Date:** 2026-12-14
- **Status:** Recommendation, pending owner account creation (no
  hosting account, domain, or credential exists yet; nothing in this
  ADR has been provisioned)
- **Task:** T11.03 (deployment), roadmap §13

## Context

What has to run: three containers (api, web, admin — plus the same
api image as the single `RUN_JOBS` worker), PostgreSQL 16 with
PostGIS/citext/pg_trgm, Redis 7 with `noeviction` + AOF
(`docs/runbooks/redis-jobs.md` §2), TLS on three hostnames, and
forward-only migrations as the owner role. Pilot scale is one store
in Kathmandu, cash-on-delivery first; the whole Redis keyspace
measured ~2 MB in T11.02 and the database is small. The scarce
resources are money and operator attention, not CPU.

Roadmap criteria: **PostGIS, PITR backups, region latency to Nepal,
cost.** Two structural facts drive the choice:

1. **Co-locate compute, database, and Redis in one region.** A single
   API request makes many database round-trips; splitting compute in
   Singapore from a database in Mumbai taxes every query with the
   inter-region RTT. The real choice is therefore all-Singapore or
   all-Mumbai (no major provider offers Nepal itself).
2. **PostgreSQL holds the irreplaceable data** (orders, money,
   KYC ciphertext); Redis holds rebuildable state whose loss the
   system already self-heals from (T11.02). PITR matters for
   PostgreSQL; for Redis, exact `noeviction`/AOF configuration
   matters more than who operates it.

Latency figures below are planning estimates for Nepal (Kathmandu /
Kathmandu) to each region, to be measured from a Nepali connection
before signup — routing in Nepal varies by ISP. Prices are
list-price estimates gathered 2026-12-14 and **must be verified at
signup**; several providers repriced during 2026.

## Options

| Option                                | Shape                                                                                 | PostGIS                                                                                     | PITR                                                           | Nepal latency (est.)                     | Cost (est./mo)                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| A. Single VPS, all-in-one             | Hetzner Singapore VPS running `docker-compose.prod.yml` incl. self-hosted PG + Redis  | Yes (our image)                                                                             | No — nightly `pg_dump` + snapshots only, RPO ~24 h             | Singapore ~70–100 ms RTT                 | ~€15–35 (4 vCPU/8 GB class + backups)                               |
| **B. VPS + managed PG (recommended)** | Hetzner Singapore VPS (api/web/admin/worker/Caddy/Redis) + Neon PostgreSQL, Singapore | Yes (listed extension)                                                                      | Yes — history window up to 7 days on Launch tier               | Singapore ~70–100 ms; app↔DB same region | VPS as A (smaller ok) + Neon usage-based, est. $15–40 at pilot load |
| C. Supabase PG                        | Supabase Mumbai project + compute must then also be Mumbai to co-locate               | Yes                                                                                         | Add-on, est. ~$100/mo per 7 days retention, on top of ~$25 Pro | Mumbai ~30–50 ms if compute co-located   | ~$125+ before compute                                               |
| D. AWS Mumbai                         | EC2/ECS + RDS PostgreSQL + ElastiCache Redis, ap-south-1                              | Yes                                                                                         | Yes — automated backups, retention up to 35 days               | Mumbai ~30–50 ms, best available         | est. $80–150 small always-on footprint; most moving parts           |
| E. PaaS Singapore                     | Render / Railway / Fly.io services + their Postgres/Redis                             | Verify per provider (templates vary; Railway/Fly Postgres extension sets must be confirmed) | Varies by plan; confirm retention before signup                | Singapore ~70–100 ms                     | est. $50–100 for 4 services + PG + Redis                            |

Notes per option:

- **A** is the cheapest and the stack in this repo runs it with zero
  changes, but the operator owns PostgreSQL backups, upgrades, and
  disk failure. For a system holding settlement money, RPO ~24 h
  from nightly dumps is the weakest point; WAL archiving
  (pgBackRest to object storage) would close it and is real work to
  operate. Acceptable for staging; thin for production.
- **B** spends the managed-service money exactly where data loss is
  unrecoverable. Neon is usage-billed with no monthly minimum,
  Singapore is its Asian region, PostGIS is a listed extension, and
  point-in-time restore is the history window rather than a paid
  add-on. Redis stays self-hosted on the VPS because our
  `noeviction` + AOF + BullMQ requirements are exact, the keyspace
  is tiny, and managed Redis eviction semantics (e.g. Upstash's
  disk-backed model) would need a fresh verification round against
  `redis-jobs.md` §2 before adoption. Upstash (Mumbai/Singapore
  primaries, fixed 250 MB tier est. $10/mo) is the named candidate
  if Redis ever leaves the VPS.
- **C** has the best database region (Mumbai) but PITR pricing
  dominates the pilot budget, and co-location then forces Mumbai
  compute (AWS or similar), at which point option D is the honest
  comparison.
- **D** is the scale-up destination: best latency, real PITR,
  Multi-AZ when needed, ElastiCache parameter groups can set
  `maxmemory-policy noeviction`. It is also the most accounts,
  IAM, VPC, and billing surface to operate for a one-store pilot.
- **E** removes server care but multiplies per-service pricing,
  splits the worker/api topology across platform concepts, and the
  Postgres/Redis offerings need PostGIS/noeviction/PITR verification
  per provider. The Dockerfiles from T11.03 keep this door open:
  every PaaS here can run our images.

## Decision (recommendation)

**Pilot on option B: one Hetzner Singapore VPS running the compose
stack (compute, Caddy TLS, Redis), with PostgreSQL on Neon
Singapore.** Staging is the same compose file — either a second
small VPS or the all-in-one shape (option A) with staging domains,
its own secrets, and its own Redis prefix/instance. The compose
override for managed PostgreSQL is in `docs/runbooks/deploy.md` §7;
no application code changes between A and B.

Verify at signup, before any production data lands:

1. Neon Singapore project; `CREATE EXTENSION postgis/citext/pg_trgm`
   succeeds; a least-privilege `app_backend` role can be created
   with the grants/default-privileges `scripts/db.mjs` applies
   (managed providers restrict role DDL differently — if this fails,
   fall back to option A staging-style self-hosting or option D).
2. History/PITR retention ≥ 7 days enabled; restore to a branch
   rehearsed (full drill is T11.09).
3. Compute set always-on (no scale-to-zero cold starts on the API
   path); direct (non-pooler) connection for migrations, pooled or
   direct for the API with pool math from the deploy runbook §9.
4. Hetzner Singapore availability/pricing and included traffic
   (Singapore allowances are far smaller than EU ones — image-heavy
   traffic is the watch item; CDN/object storage is T11.04).
5. Measured RTT from Nepal to Singapore on the pilot ISPs.

Revisit triggers: measured Singapore latency hurting checkout,
multi-instance API beyond one VPS, a second city, or Neon role/PITR
verification failing. The migration path then is option D (AWS
Mumbai) with the same images and `pg_dump`/restore — nothing in
T11.03 is provider-specific except the compose override.

## Consequences

- Owner actions before first deploy: Hetzner account, Neon account,
  domain registration + DNS, secret generation
  (`deploy/.env.prod.example`, `deploy/.env.api.example`). Listed in
  the deploy runbook §1.
- Backups: Neon PITR is the production requirement (≥7 days);
  nightly logical dumps to object storage remain worthwhile as a
  provider-independent copy (T11.04/T11.09).
- The all-in-one compose shape remains the staging/local-parity and
  fallback shape, so the stack is rehearsable without any account.
