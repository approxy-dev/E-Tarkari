#!/usr/bin/env bash
# E-Tarkari — install the pilot host cron jobs (run once as root, from
# the deploy checkout, AFTER deploy/.env.prod + deploy/.env.api exist):
#
#   sudo bash deploy/install-cron.sh
#
# The backup and partition scripts do nothing until something runs
# them; this is that something. Idempotent: re-running rewrites the
# same two files.
#
#   02:30 daily    deploy/backup-to-r2.sh          (nightly DB dump
#                    to the private R2 bucket — the free self-hosted
#                    DB has no point-in-time recovery)
#   03:15 monthly  deploy/partition-maintenance-cron.sh
#                    (rider location-history partitions, owner role;
#                    exit 2 = stranded rows, see data-protection.md)
#
# Both append to /var/log/etarkari-*.log (logrotated weekly). There is
# no mail/alerting on the free pilot host: a failing job is visible in
# those logs and in `ls deploy/backups/` going stale — check both on
# every deploy, and after any host rebuild re-run this installer.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo bash deploy/install-cron.sh" >&2
  exit 1
fi

CHECKOUT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$CHECKOUT"

for f in docker-compose.prod.yml deploy/backup-to-r2.sh \
  deploy/partition-maintenance-cron.sh; do
  if [ ! -f "$f" ]; then
    echo "Missing $f — run this from the deploy checkout." >&2
    exit 1
  fi
done
for f in deploy/.env.prod deploy/.env.api; do
  if [ ! -f "$f" ]; then
    echo "WARNING: $f does not exist yet; cron jobs will fail until" >&2
    echo "the stack is configured. Installing anyway." >&2
  fi
done
command -v aws >/dev/null 2>&1 || {
  echo "WARNING: aws CLI not found; backup upload will fail." >&2
  echo "deploy/oracle-host-setup.sh installs it (apt-get install -y awscli)." >&2
}

cat > /etc/cron.d/etarkari <<EOF
# E-Tarkari pilot host jobs — installed by deploy/install-cron.sh.
# Edit that script and re-run it; hand edits here will be overwritten.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root cd $CHECKOUT && bash deploy/backup-to-r2.sh >> /var/log/etarkari-backup.log 2>&1
15 3 1 * * root cd $CHECKOUT && bash deploy/partition-maintenance-cron.sh >> /var/log/etarkari-partition.log 2>&1
EOF
chmod 644 /etc/cron.d/etarkari

cat > /etc/logrotate.d/etarkari <<'EOF'
/var/log/etarkari-backup.log /var/log/etarkari-partition.log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    copytruncate
}
EOF
chmod 644 /etc/logrotate.d/etarkari

touch /var/log/etarkari-backup.log /var/log/etarkari-partition.log
echo "==> Installed /etc/cron.d/etarkari for checkout $CHECKOUT"
cat /etc/cron.d/etarkari
echo "==> Verify after the first night: tail /var/log/etarkari-backup.log"
