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
pnpm db:test      # 139 SQL assertions, must print "0 failed"
```

## 3. Verify the whole Phase 1 exit

```powershell
pnpm db:verify    # migrate -> seed -> sql tests -> hardening -> concurrency
```

The concurrency suite needs **Git Bash** (already installed at
`C:\Program Files\Git\bin\bash.exe`). It runs parallel psql sessions.

## 4. Roles and why there are two

| Role             | Used by                        | Privileges                                                                               |
| ---------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `etarkari_owner` | `pnpm db:migrate`, seed, tests | owns the schema                                                                          |
| `app_backend`    | the API at runtime             | CRUD on tables, **cannot** update `inventory`, `wallets`, ledger tables (Golden Rule R7) |

`pnpm hardening` proves the second row: it runs a full order flow as
`app_backend` and then asserts that direct stock/wallet/ledger writes fail.

## 5. Switching to Docker later

`docker-compose.yml` is ready (`postgis/postgis:16-3.4`, plus a `pg15` profile).
When Docker Desktop is installed, `pnpm db:up` prefers Compose automatically and
runs `db/init/01-extensions.sql` on first boot. Nothing else changes: the same
`pnpm db:*` commands drive it.
