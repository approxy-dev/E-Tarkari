# Runbook: data protection — backup, retention, deletion, admin handover

T11.09. What protects the data, how long each family is kept, how an
account is erased, and how the first admin is handed over. Companion
runbooks: `deploy.md` (hosting/rollback), `incident.md` (when it
goes wrong), `observability.md` (first look), `docs/ops-jobs.md`
(the job inventory), ADR 0023 (anonymisation), ADR 0024 (hosting).

**Status honesty:** no production database exists yet. The restore
drill in §2 was run locally against the seeded development database;
the PITR procedure in §1 is the production requirement to verify at
provider signup (ADR 0024), not a thing already proven against a
managed provider.

## 1. Backup policy and PITR (production requirement)

PostgreSQL holds the irreplaceable data (orders, money, KYC
ciphertext). Two independent copies, because they fail differently:

| Copy                                   | Mechanism                                                                                     | RPO target                            | Retention                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------- |
| Managed PITR (primary)                 | Provider continuous WAL/history (Neon Singapore recommended, ADR 0024 option B)               | Minutes (restore to a chosen instant) | **≥ 7 days**, verified at signup                               |
| Nightly logical dump (provider escape) | `pg_dump -Fc` from the ops host, copied off-provider to object storage (`storage.md` buckets) | ≤ 24 h                                | 14 daily + 4 weekly, then delete                               |
| Self-hosted fallback only              | Nightly `pg_dump` off-host + volume snapshots (deploy.md §5)                                  | ~24 h, stated plainly                 | Same as above; not for production money without owner sign-off |

Rules that make the copies worth having:

- **The encryption keys are not in the backup.** `ENCRYPTION_KEY`
  (TOTP secrets, KYC numbers) is backed up separately from the
  database (deploy.md §3): a dump without the key restores orders
  and money but not MFA/KYC; a key without the dump restores
  nothing. Store the key backup in a different account/location
  than the dump bucket.
- **Dumps are secrets.** A logical dump contains password hashes,
  phone numbers, addresses and KYC ciphertext. Bucket private,
  signed URLs only, access logged; never email/chat a dump.
- **Restore is rehearsed, not assumed** (§2): quarterly, and after
  any provider/plan change. An untested backup is a hope.
- Redis needs no backup (AOF + self-heal, `redis-jobs.md` §4–5).
  Object storage: enable bucket versioning on the private bucket
  if the provider offers it; KYC documents are re-uploadable,
  product images re-creatable — the database rows naming them are
  the record.

### PITR restore procedure (managed PostgreSQL, owner-verified)

Exact console/API steps are provider-specific and must be written
into this section from the provider's own documentation at signup —
do not improvise them during an incident. The shape, and the
verification that must accompany it:

1. **Decide the restore point** (incident.md): the last instant
   before the corruption/deploy. Everything after it is lost;
   name what that includes (orders placed, payments taken) before
   confirming — it is an owner decision.
2. **Restore to a new branch/instance first**, never in place over
   the only copy. Point a staging API at it (`DATABASE_URL` as
   `app_backend`, `RUN_JOBS=false`).
3. **Verify before cutover:** `schema_migrations` max version
   matches the deployed image's expectation; row counts on
   `users`/`orders`/`payments`/`wallets`/`audit_logs` are sane for
   the restore point; `SELECT count(*) FROM v_inventory_drift` is
   0 or explained; money-reconciliation findings are the known set;
   one admin can sign in (console + TOTP).
4. **Cut over:** maintenance mode on (§incident), stop writers
   (scale api/worker to 0), repoint `DATABASE_URL`/
   `MIGRATION_DATABASE_URL`, run migrations as owner (no-ops if
   current), start api, smoke (deploy.md §8), start the one
   `RUN_JOBS=true` worker, maintenance mode off.
5. **Reconcile the gap:** orders/payments between the restore
   point and the incident are handled by hand with customers/
   stores (COD cash already collected is real even if its row is
   gone). Record the gap window and resolutions in the incident
   log.

Owner verification at signup (before production data lands):
PITR/history retention ≥ 7 days actually enabled on the plan;
a restore-to-branch rehearsal timed and recorded here; PostGIS/
citext/pg_trgm and the `app_backend` least-privilege role creatable
(ADR 0024 checklist).

## 2. Restore drill — local logical backup (proven 2026-12-14)

What was actually done, credential-free, against the local seeded
database (`etarkari`, 20 MB, migrations through
`0021_provider_go_live`, 55 public tables):

```sh
pg_dump -Fc -f etarkari.dump etarkari          # 376,076 bytes
createdb etarkari_restore_drill
pg_restore -d etarkari_restore_drill --no-owner --no-privileges etarkari.dump
```

| Step                         | Time       |
| ---------------------------- | ---------- |
| `pg_dump -Fc`                | 0.35 s     |
| `pg_restore` into scratch DB | 1.07 s     |
| Verification queries         | 0.13 s     |
| **Total**                    | **1.55 s** |

Verification, source vs restored, all matching exactly:

- Row counts for **all 55 public tables** identical.
- MD5 checksums identical for `schema_migrations`
  (version+checksum pairs, 21 migrations), and for full-row text
  of `users`, `orders`, `audit_logs`.
- 4 `rider_location_history` partitions restored; extensions
  `citext`, `pg_trgm`, `postgis` present.

Honest limits of this drill:

- **This is a logical-backup restore, not PITR.** It proves the
  dump/restore path and the verification queries; it says nothing
  about restoring to an arbitrary instant, which only the managed
  provider's WAL/history provides (§1). RPO of the nightly dump
  alone is ≤ 24 h; RTO at pilot scale is dominated by provisioning
  and verification, not the ~1 s restore — re-time at production
  size during the quarterly rehearsal.
- **`--no-owner --no-privileges` does not reproduce least
  privilege.** The scratch restore proved it: `app_backend` lacked
  its `notifications` DELETE grant and the partition functions were
  EXECUTE-able via PUBLIC defaults — the inverse of production.
  A real restore must either restore **with** privileges into a
  cluster where `etarkari_owner`/`app_backend` already exist
  (bootstrap first, deploy.md §4/§7), or re-run the bootstrap
  grants afterwards, and then re-check: `app_backend` DELETE on
  `notifications`/`device_tokens` = true, UPDATE/DELETE on
  `audit_logs` = false, EXECUTE on `ensure_rlh_partition`/
  `drop_old_rlh_partitions` = false (SQL test file
  `db/tests/0022_retention_indexes.test.sql` R3–R5 asserts exactly
  this shape).
- The drill database was dropped and the dump deleted afterwards;
  neither is kept.

## 3. Retention — decided periods and who enforces them

One table, every family. "Job" = API maintenance job as
`app_backend`, null actor (`docs/ops-jobs.md`); "owner cron" =
outside the API as the owner role, because it needs DDL.

| Data family                                                 | Kept                                               | Enforced by                                            | Why / notes                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| OTP codes                                                   | 1 day past creation                                | `otp-cleanup` daily                                    | Abuse investigation window; codes themselves expire in 5 min                            |
| Refresh tokens                                              | 7 days past expiry                                 | `refresh-cleanup` daily                                | Reuse-detection forensics; revoked-but-unexpired kept                                   |
| Unconfirmed uploads                                         | 1-hour grant window                                | `upload-cleanup` hourly + bucket lifecycle             | Rows first, bytes best-effort (`storage.md` §5)                                         |
| Push tickets (Expo)                                         | ≤ 24 h                                             | `push-receipts` every 15 min                           | Expo clears receipts at 24 h; older tickets swept                                       |
| Notifications, read                                         | **180 days**                                       | `retention-purge` daily (T11.09)                       | Inbox is the user's record until then                                                   |
| Notifications, unread/terminal                              | **365 days**                                       | `retention-purge` daily                                | Push/SMS rows have no `read_at`; failed/skipped included                                |
| Notifications, `pending`                                    | **Never purged**                                   | — (queue-depth alert)                                  | Undelivered work; deleting it would hide a stuck queue                                  |
| Device tokens                                               | 180 days unseen                                    | `retention-purge` daily                                | Dead tokens pruned sooner on provider evidence; re-registering refreshes `last_seen_at` |
| Rider location history                                      | **3 months** of partitions (~90–120 days)          | Owner cron `scripts/partition-maintenance.sh`, monthly | Dispatch/dispute evidence, not an archive; DROP is the only delete (append-only)        |
| Audit logs                                                  | **Kept; no purge**                                 | — (owner archive decision)                             | Evidence. See below                                                                     |
| Orders, payments, refunds, wallet/settlement/payout ledgers | Kept (anonymised on erasure)                       | —                                                      | Accounting/legal record; §4                                                             |
| Carts                                                       | Abandoned after 7 days idle; lines kept as history | `cart-cleanup` daily                                   | Not personal-data retention; next add starts fresh                                      |
| Backups/dumps                                               | §1                                                 | Provider + ops cron                                    | A dump outliving its retention is unneeded PII at rest                                  |

`retention-purge` deletes at most 5,000 rows per table per run,
oldest first (indexes: migration 0022), so a first run against
years of history drains over days instead of locking the inbox.
Anonymisation (§4) deletes a user's notifications/device tokens
immediately, ahead of these lines.

### Audit logs: keep, archive under owner control, never silently purge

`audit_logs` is the evidence trail for money, KYC and admin
actions. Decision: **no automated purge, at any age.** The
database enforces the posture — `app_backend` holds no
UPDATE/DELETE on it (0002) and the append-only trigger refuses row
changes — so no API bug or job can erase evidence. When volume
eventually matters (years, not pilot scale), the owner procedure
is: export a closed period to object storage with a checksum,
record the export in the incident/ops log, and only then, as the
owner role in a reviewed migration-style script, remove the
exported rows. Historical audit rows may contain PII copied before
migration 0017 widened redaction (ADR 0023); that is an argument
for the archive export being access-controlled like a dump (§1),
not for quiet deletion.

### Location partitions: the owner cron

Monthly, as the owner role (`MIGRATION_DATABASE_URL` from the ops
secret store). On the deploy host the script ships inside the api
image — no repo checkout needed (exact invocation, incl. how the
owner password is supplied for that one command: `deploy.md` §4.1):

```bash
docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml run --rm \
  -e MIGRATION_DATABASE_URL="postgres://etarkari_owner:${DB_OWNER_PASSWORD}@db:5432/etarkari" \
  api sh scripts/partition-maintenance.sh
```

From a repo checkout with `psql` on PATH the equivalent cron line is:

```cron
15 3 1 * * MIGRATION_DATABASE_URL=... /path/to/scripts/partition-maintenance.sh
```

The script ensures the current/+1/+2 month partitions, drops
partitions past the 3-month retention, prints the partition list,
and **exits 2 if rows are stranded in
`rider_location_history_default`** (a missed month: inserts land
in default silently, and that month's partition then cannot be
created until the rows move). Alert on any non-zero exit. If it
fires: identify the stranded months
(`SELECT date_trunc('month', recorded_at), count(*) FROM
rider_location_history_default GROUP BY 1`), and as owner move
those rows into a newly created partition in one transaction
(create partition after detaching/moving per PostgreSQL's
documented procedure — rehearse on staging; do not hand-edit
`pg_inherits`). Proven locally 2026-12-14: a 2019 partition was
dropped, current/+1/+2 ensured, and a stranded default row made
the script exit 2.

## 4. Account deletion & anonymisation policy (final)

Aligned with the legal pages (`web.legal.privacy.s7Body`, T11.08
draft pending owner sign-off) and ADR 0023. Two paths, one shape:
identity erased, financial history retained anonymised.

### Customer self-delete — `DELETE /me`

- **Blocked** while a non-terminal order exists
  (`ACCOUNT_HAS_ACTIVE_ORDERS`), and — since T11.09 — while money
  is still in motion on finished orders: a pending refund or an
  open return (`ACCOUNT_ANONYMISATION_BLOCKED`,
  `params.blockers` = `pending_refund` / `open_return`). Deleting
  first would strand a COD refund in a wallet nobody can sign
  into.
- **Wallet balance is not a blocker and is lost** — the legal
  copy says so plainly ("spend it before deleting"). The wallet
  and ledger rows remain as anonymised accounting record; there
  is no cash-out (policy-signoff.md). Support may not "recover" a
  deleted account's balance into a new account: the accounts are
  deliberately unlinkable.
- **Erased in one transaction:** name → `Deleted user`, email and
  password removed, saved addresses scrubbed to a sentinel pin,
  device tokens, notifications and favourites deleted (T11.09 —
  matching the admin path), every session revoked and deny-listed
  after commit. The phone stays as the order-history contact of
  record; the partial unique index frees it, so the same number
  can register a fresh account.
- **Retained:** orders (with their delivery snapshot), payments,
  refunds, wallet ledger, reviews — anonymised, for accounting
  and legal reasons, per the privacy page. Audit rows keep counts,
  never the erased identity.

### Owner / rider / staff erasure — admin-mediated (ADR 0023)

The person asks support; an admin runs
`POST /admin/users/:id/anonymise` with a recorded reason. Blocked
with every blocker named at once while anything is open (orders,
active delivery, unpaid earnings, open payout, COD outstanding,
unsettled settlement, wallet balance, pending refund, open
return, pending payment) — the admin clears the money first
(process the payout, remit the cash, settle the batch), then
erases. Identity scrubbed **including the phone** (sentinel),
credentials/TOTP/recovery codes removed, stores closed (names/
slug/address stay as business record), rider KYC expired with
citizenship/licence ciphertext **and** hashes overwritten,
document rows deleted. Admins cannot be anonymised here; admin
removal is the out-of-band procedure in §5. Ban enforcement is
suspension, not anonymisation: an erased person may re-register
and re-onboard fresh, by design.

### Retention exceptions (what erasure does not reach, and why)

- **Backups:** an erased identity persists inside dumps/PITR
  history until those expire (§1: PITR ≥ 7 days, dumps 14+4).
  Erasure requests are honoured in the live database immediately;
  backup copies age out on the stated schedule and are never
  restored for the purpose of resurrecting an account. If a
  restore ever brings back a since-erased account, re-run the
  anonymisation before reopening traffic.
- **Audit trail:** counts and actions remain; pre-0017 rows may
  hold copied PII (§3) — access-controlled, owner-archive only.
- **Stored KYC files:** document rows are deleted at
  anonymisation so no signed URL can be minted; the bytes in
  private storage are removed by the bucket lifecycle/ops sweep
  (`storage.md`), unreachable through the API from the moment of
  erasure.
- **Order snapshots:** recipient name/phone/address on retained
  orders stay as the accounting record of a delivered sale; they
  are not reachable from the erased account.

Support script: verify identity out-of-band (the phone on the
account), explain blockers and the wallet consequence before
executing, record the reason, confirm completion without quoting
back erased details. Response-time commitment is an owner policy
decision (policy-signoff.md), not stated here.

## 5. Admin bootstrap handover

The only way an admin comes to exist is the `create-admin` CLI
(owner role, password prompted/never argv). There is no admin
registration endpoint and no seeded production admin:
`pnpm db:seed` refuses production, and the demo seed's
`Platform Admin` (`+9779800000001`, fixed UUID `…0001`, no
password) exists only in development databases.

### First admin (handover checklist)

1. On the deploy host, from the api image (no repo checkout or
   pnpm needed; the compiled CLI is
   `apps/api/dist-scripts/scripts/create-admin.js` in the image).
   Owner credentials are supplied for this one command only, never
   added to `deploy/.env.api` — full context in `deploy.md` §4.1:

   ```bash
   set -a; . deploy/.env.prod; set +a   # IMAGE_TAG + DB_OWNER_PASSWORD, shell only
   docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml run --rm \
     -e NODE_ENV=production \
     -e MIGRATION_DATABASE_URL="postgres://etarkari_owner:${DB_OWNER_PASSWORD}@db:5432/etarkari" \
     api node apps/api/dist-scripts/scripts/create-admin.js \
     --phone +97798XXXXXXXX --email <owner email> --name "<Full Name>" \
     --confirm-production
   ```

   From a repo checkout the equivalent is
   `pnpm --filter @etarkari/api create-admin -- --phone +97798XXXXXXXX --email <owner email> --name "<Full Name>" --confirm-production`
   with `MIGRATION_DATABASE_URL` set from the secret store. Same
   code either way — the image entrypoint is compiled from
   `apps/api/scripts/create-admin.ts` at image build.
   Password: prompted with echo off (or piped on stdin by
   provisioning automation); never an argument, never an env var.
   It must pass the password policy. Creation audits
   `auth.admin_created`.

2. Sign in to the admin console with phone/email + password and
   **enrol TOTP immediately** (`POST /auth/console/totp/enroll/start`
   → confirm): console login is password + TOTP, and an
   unenrolled admin is one phished password from the platform.
3. **Recovery codes** are shown once at enrolment confirm. Custody:
   printed or in the owner's password manager, labelled with the
   account and date, never in chat/email/repo. Each code is
   single-use; using one audits `auth.recovery_code_used`.
   Re-enrolling TOTP mints a fresh set and invalidates the old.
4. Create a **second admin** for a second named human the same
   way. One admin is a lockout waiting to happen; shared admin
   accounts are forbidden (audit attribution is per-person).
5. Verify: both admins can sign in with TOTP; the audit log shows
   both `auth.admin_created` rows; no demo/seed users exist
   (`SELECT phone, role FROM users WHERE phone LIKE '+97798000000%'`
   returns nothing in production).

### Break-glass

- **Lost TOTP device, recovery codes available:** sign in with a
  recovery code, re-enrol TOTP (new recovery set), destroy the
  old set. Audit the incident.
- **Lost TOTP and recovery codes, second admin exists:** the
  second admin cannot reset another admin's MFA through the API
  (by design). Owner-role procedure, two-person rule: as
  `etarkari_owner`, delete the locked admin's TOTP secret +
  recovery-code rows (via `revoke_user_credentials()` semantics —
  review migration 0017), revoke their refresh tokens, and have
  them re-enrol at next login with a **new password** set through
  the password-reset flow. Record who/when/why in the ops log;
  the audit trail will show the re-enrolment.
- **All admins locked out:** `create-admin` as owner creates a
  fresh admin (step 1); then treat the locked accounts as
  compromised until proven otherwise — revoke their sessions,
  and remove them per below once the new admin is enrolled.
  Possession of `MIGRATION_DATABASE_URL` is therefore equivalent
  to platform ownership: custody it like the encryption key (§1).
- **Suspected admin compromise:** suspend is not available for
  admins in the API; as owner, set the account `status =
'suspended'` and revoke refresh tokens immediately, rotate
  every secret that admin could have seen (deploy.md §3
  inventory), then investigate from `audit_logs` before any
  reactivation. Incident severity SEV1 (`incident.md`).

### Removing seed/demo or departed admins

Admin removal is out-of-band (ADR 0023): no API path deletes an
admin, which prevents lockout-by-click. Owner-role procedure,
after confirming at least one other enrolled admin remains:
revoke refresh tokens, delete TOTP/recovery material, set
`status = 'deleted'`, `deleted_at = now()`, scrub name/email/
phone to the anonymisation sentinels. The row and its audit
history stay. Demo-seed accounts in a database that was ever
seeded are removed the same way for every role (or, preferably,
the production database is never seeded at all — reference data
only, T11.10).

## 6. Owner actions

- [ ] Provider signup verification: PITR ≥ 7 days enabled,
      restore-to-branch rehearsed + timed, least-privilege roles
      creatable; write the provider's exact PITR steps into §1.
- [ ] Nightly dump cron + off-provider bucket + retention
      lifecycle (14 daily + 4 weekly); encryption-key backup
      stored separately from dumps.
      Implemented 2026-12-25 for the Render+Neon pilot as
      `.github/workflows/backup.yml` (02:30 Asia/Kathmandu,
      `pg_dump -Fc` of Neon into the private R2 bucket under
      `backups/daily/`, Sunday copies to `backups/weekly/`, prune
      14/28 days, sha256 sidecar, `pg_restore --list` sanity check).
      Owner step remaining: add the five repository secrets named
      in the workflow header (`NEON_BACKUP_DATABASE_URL`,
      `R2_ENDPOINT`, `R2_PRIVATE_BUCKET`, `R2_ACCESS_KEY_ID`,
      `R2_SECRET_ACCESS_KEY` — a fresh bucket-scoped R2 token, never
      the chat-exposed one), run it once via workflow_dispatch, and
      confirm the first object lands in R2. Until then the nightly
      run fails loudly by design.
- [ ] Partition cron installed monthly with alerting on non-zero
      exit; first run's output recorded.
- [ ] Quarterly restore drill scheduled; each drill's timing and
      verification recorded in phase notes.
- [ ] Retention periods (180/365/180 days, 3 months) and the
      deletion policy signed off with the legal pages
      (policy-signoff.md); privacy copy updated if any period
      changes.
- [ ] Two named admins created + TOTP-enrolled at handover;
      recovery-code custody confirmed; demo users absent.
