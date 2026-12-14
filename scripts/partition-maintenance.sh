#!/usr/bin/env bash
# Rider location-history partition maintenance (T11.09).
#
# Owner-role ops cron, monthly — deliberately NOT an API job:
# ensure_rlh_partition / drop_old_rlh_partitions execute DDL and are
# not SECURITY DEFINER; app_backend has no EXECUTE on them (0004),
# and granting DDL to the runtime role would hand every API bug the
# ability to drop tables. See docs/ops-jobs.md and
# docs/runbooks/data-protection.md §3.
#
# Retention decision: keep 3 months. drop_old_rlh_partitions(3)
# drops monthly partitions older than (current month - 3), so the
# table holds the current month plus the three before it — between
# ~90 and ~120 days of history depending on the day of the month.
# Location history is dispatch evidence for recent disputes, not an
# archive; anything older is erased by DROP (row DELETE is blocked
# by the append-only trigger by design).
#
# Usage (cron, 1st of the month; MIGRATION_DATABASE_URL from the ops
# environment/secret store, never committed, never echoed):
#   15 3 1 * * MIGRATION_DATABASE_URL=... /path/to/partition-maintenance.sh
#
# Exit codes: 0 clean; 1 misconfiguration or SQL failure; 2 rows are
# stranded in the default partition (a missed month — see runbook).
set -euo pipefail

if [ -z "${MIGRATION_DATABASE_URL:-}" ]; then
  echo "partition-maintenance: MIGRATION_DATABASE_URL is not set (owner role required)" >&2
  exit 1
fi
command -v psql >/dev/null 2>&1 || {
  echo "partition-maintenance: psql not found on PATH" >&2
  exit 1
}

# Ensure current month (in case the cron was missed), next month and
# the month after, then drop partitions past retention. One psql
# session, ON_ERROR_STOP, so a failure cannot half-apply silently.
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL'
SELECT 'ensured ' || ensure_rlh_partition(now()::date);
SELECT 'ensured ' || ensure_rlh_partition((now() + interval '1 month')::date);
SELECT 'ensured ' || ensure_rlh_partition((now() + interval '2 months')::date);
SELECT 'dropped ' || drop_old_rlh_partitions(3) || ' partition(s) past 3-month retention';
SELECT 'partitions: ' || string_agg(inhrelid::regclass::text, ', ' ORDER BY 1)
  FROM pg_inherits WHERE inhparent = 'rider_location_history'::regclass;
SQL

# A missed month is silent at insert time (rows land in the default
# partition) and sticky afterwards (that month's partition cannot be
# created until the rows move). Fail loudly so cron alerting fires.
stranded="$(psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -Atc \
  'SELECT count(*) FROM rider_location_history_default')"
echo "default partition rows: ${stranded}"
if [ "$stranded" != "0" ]; then
  echo "partition-maintenance: ${stranded} row(s) stranded in rider_location_history_default;" \
    "a partition month was missed — follow docs/runbooks/data-protection.md §3" >&2
  exit 2
fi
