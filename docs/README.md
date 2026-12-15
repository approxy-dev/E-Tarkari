# Project documentation

| Path                                   | What it is                                                                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decisions/`                           | Architecture Decision Records (0001–0024). One file per decision, numbered, immutable once accepted.                                                                                |
| `runbooks/`                            | Operational procedures a person follows by hand (index below).                                                                                                                      |
| `PHASE2_AGENT_SPEC.md`                 | The Phase 2 spec (backend foundation and identity), reconciled against the repo. Historical once Phase 2 exits; the ADRs and READMEs are the living record.                         |
| `ROADMAP.md`                           | Phases 3–11 plan derived from the schema after Phase 2: stores/catalog, orders, payments, rider, management/notifications, web, console, mobile, launch. Task IDs `T3.01`–`T11.10`. |
| `phase2-notes.md` … `phase11-notes.md` | Per-phase working notes and verification records: phase2 §25, phase8 §9, phase9 §10, phase10 §11, phase11 §§1–11 are the exit/final verification audits.                            |
| `ops-jobs.md`                          | Scheduled work: API maintenance jobs and the owner-role partition cron.                                                                                                             |
| `default-images.md`                    | System default-image library (38 WebP products/categories/store images): manifest, API, picking one instead of uploading.                                                           |
| `api-completeness.md`                  | API surface completeness audit against the roadmap/spec.                                                                                                                            |
| `nepali-review.md`                     | Native-speaker Nepali copy review packet (T11.08): what to review, glossary, sign-off record.                                                                                       |
| `policy-signoff.md`                    | Owner policy/legal sign-off packet (T11.08): commission, delivery tariff, legal entity, support phone, retention.                                                                   |
| `store-listing.md`                     | Bilingual store listing copy (Play first, App Store reuses it) and submission checklist (T11.06).                                                                                   |

## Decisions

| ADR                                                    | Decision                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------- |
| [0001](decisions/0001-monorepo.md)                     | pnpm + Turborepo monorepo, one shared package                    |
| [0002](decisions/0002-api-esm.md)                      | NestJS API runs as ES modules                                    |
| [0003](decisions/0003-database-roles.md)               | Two database roles: owner migrates, app role serves              |
| [0004](decisions/0004-bilingual.md)                    | Bilingual text enforced by types and tests                       |
| [0005](decisions/0005-openapi-from-zod.md)             | OpenAPI generated from the Zod schemas, never `@ApiProperty`     |
| [0006](decisions/0006-cryptography.md)                 | One crypto module: Argon2id, AES-256-GCM keyring, keyed hashing  |
| [0007](decisions/0007-pg-no-orm.md)                    | `pg` + hand-written repositories, no ORM (D1)                    |
| [0008](decisions/0008-zod-validation.md)               | Validation with Zod schemas behind a pipe (D2)                   |
| [0009](decisions/0009-pino-logging.md)                 | pino structured logging, redaction by construction (D3)          |
| [0010](decisions/0010-jose-jwt.md)                     | JWTs with `jose`, not `@nestjs/jwt` (D4, divergence recorded)    |
| [0011](decisions/0011-refresh-rotation.md)             | Rotating refresh tokens, family reuse detection (D5)             |
| [0012](decisions/0012-totp-node-crypto.md)             | TOTP on `node:crypto`, not `otplib` (D8, divergence recorded)    |
| [0013](decisions/0013-cache-port.md)                   | Cache/rate-limit `CacheStore` port, memory + Redis adapters (D9) |
| [0014](decisions/0014-cookie-vs-bearer.md)             | Bearer for mobile, cookies + CSRF for the console (D10)          |
| [0015](decisions/0015-signup-roles.md)                 | Who may create which role; admin by CLI only (D11)               |
| [0016](decisions/0016-vitest.md)                       | Vitest + Supertest against real PostgreSQL (D12)                 |
| [0017](decisions/0017-guards-x-roles.md)               | One audience declaration for guards, document and role matrix    |
| [0018](decisions/0018-vendored-api-types-generator.md) | Vendored OpenAPI-to-TypeScript generator for the typed client    |
| [0019](decisions/0019-job-runner.md)                   | Maintenance jobs: BullMQ with Redis, timers without              |
| [0020](decisions/0020-otp-hmac-storage.md)             | OTP codes stored as purpose-bound HMACs (D7)                     |
| [0021](decisions/0021-inventory-threshold-definer.md)  | Low-stock threshold via a membership-checking definer function   |
| [0022](decisions/0022-order-status-polling.md)         | Order status by polling with ETag, not SSE/WebSocket             |
| [0023](decisions/0023-admin-anonymisation.md)          | Owner/rider deletion is admin-mediated anonymisation             |
| [0024](decisions/0024-hosting.md)                      | Hosting: Singapore VPS compute + managed PostgreSQL (pending)    |

The Phase 2 spec's decisions D1–D12 map to ADRs as follows: D1→0007,
D2→0008 (+0005), D3→0009, D4→0010, D5→0011, D6→0006 (Argon2id), D7→0020
(+0006), D8→0012, D9→0013 (+0019), D10→0014, D11→0015, D12→0016.

## Runbooks and operations

| Document                                       | When to use it                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| [local-database](runbooks/local-database.md)   | Setting up or recovering the local PostgreSQL + PostGIS instance, and the role model |
| [ops-jobs](ops-jobs.md)                        | Maintenance-job cadences, `RUN_JOBS`, and the monthly partition cron                 |
| [redis-jobs](runbooks/redis-jobs.md)           | Redis configuration, `RUN_JOBS` single-instance rule, incidents                      |
| [deploy](runbooks/deploy.md)                   | Deployment from a tag, secret inventory, migrations, rollback                        |
| [storage](runbooks/storage.md)                 | S3 buckets, policies, lifecycle, verification                                        |
| [providers](runbooks/providers.md)             | Sparrow SMS, eSewa, Khalti, Expo push go-live                                        |
| [mobile-release](runbooks/mobile-release.md)   | EAS/Play release, signing custody, force-update                                      |
| [observability](runbooks/observability.md)     | Sentry, alert bridge, log shipping, uptime monitors                                  |
| [data-protection](runbooks/data-protection.md) | Backup/PITR, retention, deletion, admin handover                                     |
| [incident](runbooks/incident.md)               | Severity, levers, per-failure playbooks, comms templates                             |
| [pilot](runbooks/pilot.md)                     | Kathmandu one-store pilot, money cadence, go/no-go checklist + sign-off              |

## Adding a decision

Copy the shape of an existing ADR: Context, Decision, Consequences,
Alternatives rejected. Record _why_, and record what was rejected — the
rejected options are what stops the same debate from recurring. Number
sequentially, add the row to the index above, and if the decision diverges
from a spec, say so in the header the way 0010 and 0012 do.
