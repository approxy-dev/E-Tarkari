#!/usr/bin/env bash
# E-Tarkari — nightly database backup for the self-hosted pilot
# (docs/runbooks/deploy.md §5: self-hosted PostgreSQL has no PITR, so
# the minimum is a nightly pg_dump shipped off-host; RPO ~24 h).
#
# Run from the deploy checkout on the VM. Scheduled nightly 02:30 by
# deploy/install-cron.sh (run that once as root after the env files
# exist — this script does nothing until something runs it).
#
# What it does:
#   1. pg_dump -Fc from the running `db` container (no DB password on
#      the command line: the dump runs inside the container as the
#      postgres superuser over the local socket).
#   2. Uploads to the PRIVATE R2/S3 bucket under backups/ using the
#      same scoped credentials the API already holds
#      (deploy/.env.api: S3_ENDPOINT/S3_REGION/S3_BUCKET/keys).
#      Credentials are read into the environment, never printed.
#   3. Keeps the last 14 dumps locally in deploy/backups/ and prunes
#      older ones. Remote retention: set an R2 lifecycle rule on the
#      backups/ prefix (14 daily + 4 weekly per data-protection.md);
#      this script never deletes remote objects.
#
# Requires: docker compose stack up, aws CLI v1/v2 on the host
# (deploy/oracle-host-setup.sh installs it). Exits non-zero on failure so cron
# mail / monitoring can alert. Restore: docs/runbooks/data-protection.md.
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE="docker compose --env-file deploy/.env.prod -f docker-compose.prod.yml"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="deploy/backups"
OUT="$OUT_DIR/etarkari-$STAMP.dump"
mkdir -p "$OUT_DIR"

# Read only the S3 settings from the API env file, without echoing
# or evaluating it as shell code.
while IFS='=' read -r key value; do
  case "$key" in
    S3_ENDPOINT|S3_REGION|S3_BUCKET|S3_ACCESS_KEY_ID|S3_SECRET_ACCESS_KEY)
      printf -v "$key" '%s' "$value"
      ;;
  esac
done < deploy/.env.api
: "${S3_ENDPOINT:?S3_ENDPOINT missing in deploy/.env.api}"
: "${S3_BUCKET:?S3_BUCKET missing in deploy/.env.api}"
: "${S3_ACCESS_KEY_ID:?S3_ACCESS_KEY_ID missing in deploy/.env.api}"
: "${S3_SECRET_ACCESS_KEY:?S3_SECRET_ACCESS_KEY missing in deploy/.env.api}"
export AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${S3_REGION:-auto}"

echo "==> Dumping database to $OUT"
$COMPOSE exec -T db pg_dump -U postgres -Fc etarkari > "$OUT.tmp"
# A truncated dump must never replace a good one or be uploaded.
if [ ! -s "$OUT.tmp" ]; then
  echo "ERROR: dump is empty, aborting" >&2
  rm -f "$OUT.tmp"
  exit 1
fi
mv "$OUT.tmp" "$OUT"
ls -lh "$OUT"

echo "==> Uploading to s3://$S3_BUCKET/backups/ (private bucket)"
aws s3 cp "$OUT" "s3://$S3_BUCKET/backups/$(basename "$OUT")" \
  --endpoint-url "$S3_ENDPOINT" --only-show-errors
echo "Upload OK: backups/$(basename "$OUT")"

echo "==> Pruning local dumps older than 14 days"
find "$OUT_DIR" -name 'etarkari-*.dump' -mtime +14 -delete
echo "==> Backup complete: $OUT"
