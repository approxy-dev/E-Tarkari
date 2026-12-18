#!/usr/bin/env bash
# E-Tarkari — one-time host setup for the Oracle Always Free VM
# (Ubuntu 24.04 ARM64, VM.Standard.A1.Flex). Run once as root:
#
#   sudo bash deploy/oracle-host-setup.sh
#
# Idempotent: safe to re-run. It does NOT touch the app stack or any
# secret; it only prepares the host so `docker compose up` can work:
#
#   1. Timezone Asia/Kathmandu + unattended security upgrades.
#   2. Docker Engine + compose plugin (official get.docker.com).
#   3. Host firewall: Oracle's Ubuntu images ship iptables rules that
#      REJECT everything except SSH, so opening 80/443 in the Oracle
#      Security List alone is not enough — Caddy would never receive
#      traffic and Let's Encrypt would fail. Insert ACCEPT rules for
#      80/443 ahead of the REJECT and persist them across reboots.
#   4. A 4 GB swap file if none exists, so building the Next.js
#      images on 2 OCPU / 12 GB cannot OOM-kill the build.
#
# The Oracle Security List ingress rules (80/443 from 0.0.0.0/0) are
# still required in the Oracle console — this script cannot change
# them; it only fixes the host side.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo bash deploy/oracle-host-setup.sh" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

echo "==> Timezone + base packages"
timedatectl set-timezone Asia/Kathmandu || true
apt-get update -qq
# awscli: deploy/backup-to-r2.sh uploads the nightly dump with it.
apt-get install -y -qq curl ca-certificates iptables-persistent \
  unattended-upgrades awscli >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker
docker --version
docker compose version

echo "==> Host firewall: allow 80/443 (Oracle images REJECT by default)"
for port in 80 443; do
  if ! iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    # Insert at the top so the rule lands before Oracle's REJECT.
    iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
  fi
done
netfilter-persistent save >/dev/null 2>&1 || \
  iptables-save > /etc/iptables/rules.v4

echo "==> Swap (build headroom)"
if [ -z "$(swapon --show --noheadings)" ] && [ ! -f /swapfile ]; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || \
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
free -h | sed -n '1,3p'

echo "==> Done. Next: fill deploy/.env.prod + deploy/.env.api (chmod 600),"
echo "    then docker compose --env-file deploy/.env.prod \\"
echo "      -f docker-compose.prod.yml up -d --build"
echo "    and sudo bash deploy/install-cron.sh (nightly backup +"
echo "    monthly partition maintenance — nothing runs them until then)."
