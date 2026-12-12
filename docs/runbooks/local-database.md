# Local database runbook (Windows, no Docker)

The Phase 0 plan assumes Docker Desktop. This machine has Docker **not installed**
and a working **PostgreSQL 18.6 + PostGIS 3.6** server instead, so the tooling
supports both paths. `scripts/db.mjs` detects which one is available.

## 1. Find the postgres superuser password

It was chosen during the PostgreSQL install. If it is lost:

```powershell
# Temporarily switch local connections to trust, reset, switch back.
$hba = 'C:\Program Files\PostgreSQL\18\data\pg_hba.conf'
Copy-Item $hba "$hba.bak"
(Get-Content $hba) -replace '^(host\s+all\s+all\s+127\.0\.0\.1/32\s+)scram-sha-256', '${1}trust' |
  Set-Content $hba
# ... same for ::1/128 if needed
Restart-Service postgresql-x64-18

& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -U postgres -d postgres `
  -c "ALTER ROLE postgres PASSWORD 'new-strong-password';"

Copy-Item "$hba.bak" $hba -Force
Restart-Service postgresql-x64-18
```

Then put it in `.env` as `PGSUPERPASSWORD`.

## 2. Provision

```powershell
pnpm db:up        # roles + database + extensions
pnpm db:status    # proves the app role can connect
pnpm db:migrate   # applies db/migrations in order
pnpm db:seed      # demo data (refuses in production)
pnpm db:test      # 135 SQL assertions, must print "0 failed"
```

## 3. Verify the whole Phase 0 phase exit

```powershell
pnpm db:verify    # rebuild, then SQL tests + hardening + concurrency
```

`db:verify` rebuilds the database first (drop schema, migrate, seed). The seed
is not idempotent, so re-seeding an existing database fails by design; starting
from scratch keeps the command repeatable. It refuses to run under
`NODE_ENV=production`.

The concurrency suite is `db/tests/concurrency.mjs`, a Node port of
`concurrency_tests.sh` (kept beside it as the reference spec). It needs no shell:
Node drives `psql` directly. That matters on this machine — see section 6.

## 4. Roles and why there are two

| Role             | Used by                        | Privileges                                                                               |
| ---------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `etarkari_owner` | `pnpm db:migrate`, seed, tests | owns the schema                                                                          |
| `app_backend`    | the API at runtime             | CRUD on tables, **cannot** update `inventory`, `wallets`, ledger tables (Golden Rule R7) |

`pnpm hardening` proves the second row: it runs a full order flow as
`app_backend` and then asserts that direct stock/wallet/ledger writes fail.

Those grants live in **migration `0002_least_privilege.sql`**, not only in the
test, so the running API is actually restricted. The check runs as the
**superuser** (only it may `SET ROLE app_backend`) inside a transaction that is
always rolled back, so a check leaves no order, wallet balance or grant behind
and can be re-run safely.

`scripts/db.mjs up` grants INSERT/UPDATE/DELETE on newly created tables as a
default. A future table that holds money, stock or an audit trail must revoke
those in its own migration, or it silently reopens the hole. ADR 0003 records
the same consequence.

## 5. Switching to Docker later

`docker-compose.yml` is ready (`postgis/postgis:16-3.4`, plus a `pg15` profile).
When Docker Desktop is installed, `pnpm db:up` prefers Compose automatically and
runs `db/init/01-extensions.sql` on first boot. Nothing else changes: the same
`pnpm db:*` commands drive it.

## 6. This machine: Bitdefender breaks Git Bash, not just git hooks

**Symptom.** Any shell script run through Git Bash (MSYS2) dies with:

```
bash: fork: retry: Resource temporarily unavailable
dofork: child -1 - forked process died unexpectedly, exit code 0xC0000142, errno 11
```

`0xC0000142` is `STATUS_DLL_INIT_FAILED`. Simple builtins (`sh -c 'echo x'`)
work; _any_ attempt to fork a child (`ls`, `psql`, `pnpm`) fails. It is
intermittent — roughly one attempt in five succeeds — which makes it look like
load rather than a configuration fault.

**Cause.** Bitdefender is the active antivirus (Windows Defender real-time
protection is off), and its Advanced Threat Defense injects into every new
process. MSYS2 emulates `fork` by creating a suspended process and
re-initialising the runtime in it; that child fails to initialise its DLLs.

**What it breaks.** `git commit`, because Git for Windows runs hooks through
`sh`. Note that `--no-verify` is **not** a workaround: it skips `pre-commit` and
`commit-msg` but still runs `prepare-commit-msg`, so the commit aborts with no
message at all — exit code 1 and no output.

**Fix (permanent).** Add exclusions in Bitdefender for `C:\Program Files\Git`
and this repository, then confirm:

```powershell
& 'C:\Program Files\Git\bin\sh.exe' -c 'ls . >/dev/null && echo fork-ok'
git commit --allow-empty -m "chore: verify hooks"
```

**Workaround meanwhile.** Hooks still work on any machine without this
conflict, and CI always runs them. Locally, point hooks at an empty directory
for one commit, having already run the same gates by hand:

```powershell
pnpm exec lint-staged                                   # the pre-commit payload
'feat: ...' | pnpm exec commitlint                      # the commit-msg payload
git -c core.hooksPath=.git/no-hooks commit -m "..."     # commit without forking
```

Never skip the two payload commands above; only the shell wrapper is being
bypassed.
