#!/usr/bin/env bash
# E-Tarkari — one-time host setup for the Oracle Always Free VM
# (Ubuntu 24.04/26.04 ARM64, VM.Standard.A1.Flex). Run once as root:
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
apt-get install -y -qq curl ca-certificates iptables-persistent \
  unattended-upgrades unzip >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

echo "==> AWS CLI (nightly R2 backup uploads with it)"
# The apt `awscli` package is release-dependent: no candidate on
# Ubuntu 24.04, universe-only on 26.04 (and Oracle images may not
# enable universe). Bundling it with the base packages above would
# abort the whole host setup on a missing candidate, so install it
# separately: apt when a candidate exists, otherwise AWS's official
# v2 installer for this architecture. A failure here must not block
# Docker/firewall/swap — warn loudly and let setup continue; the
# backup script itself fails visibly until `aws` exists.
if ! command -v aws >/dev/null 2>&1; then
  if apt-cache policy awscli 2>/dev/null | grep -q 'Candidate: [0-9]'; then
    apt-get install -y -qq awscli >/dev/null || true
  fi
  if ! command -v aws >/dev/null 2>&1; then
    case "$(uname -m)" in
      aarch64|arm64) aws_arch="aarch64" ;;
      x86_64) aws_arch="x86_64" ;;
      *) aws_arch="" ;;
    esac
    if [ -n "$aws_arch" ]; then
      aws_tmp="$(mktemp -d)"
      if curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${aws_arch}.zip" \
          -o "$aws_tmp/awscliv2.zip" \
        && unzip -q "$aws_tmp/awscliv2.zip" -d "$aws_tmp" \
        && "$aws_tmp/aws/install" --bin-dir /usr/local/bin \
             --install-dir /usr/local/aws-cli >/dev/null; then
        :
      else
        echo "WARNING: AWS CLI install failed — nightly R2 backup" >&2
        echo "will not work until 'aws' is installed manually." >&2
      fi
      rm -rf "$aws_tmp"
    else
      echo "WARNING: unsupported arch $(uname -m) for AWS CLI;" >&2
      echo "install it manually before relying on R2 backups." >&2
    fi
  fi
fi
command -v aws >/dev/null 2>&1 && aws --version || true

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
