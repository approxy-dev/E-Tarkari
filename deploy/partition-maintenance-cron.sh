#!/usr/bin/env bash
# E-Tarkari — monthly rider location-history partition maintenance,
# host-cron wrapper around the owner-role script inside the api image
# (docs/runbooks/deploy.md §4.1, data-protection.md §3). Installed by
# deploy/install-cron.sh; safe to run by hand to test:
#
#   sudo bash deploy/partition-maintenance-cron.sh
#
# The owner password is read from deploy/.env.prod into this shell
# only (never printed, never added to deploy/.env.api) and passed to
# the one-shot container, exactly as the runbook's manual command
# does. Passwords in .env.prod are URL-safe by template requirement,
# so embedding it in the URL is safe. Exit code passes through:
# 2 = rows stranded in the default partition (a missed month).
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f deploy/.env.prod ]; then
  echo "deploy/.env.prod missing — stack not configured yet." >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a; . deploy/.env.prod; set +a
: "${DB_OWNER_PASSWORD:?DB_OWNER_PASSWORD missing in deploy/.env.prod}"

docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml \
  run --rm -T \
  -e MIGRATION_DATABASE_URL="postgres://etarkari_owner:${DB_OWNER_PASSWORD}@db:5432/etarkari" \
  api sh scripts/partition-maintenance.sh
