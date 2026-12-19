#!/usr/bin/env bash
# Guard: every workspace package manifest must be COPYed in every
# apps/*/Dockerfile builder/prod-deps stage, and every @etarkari/*
# dependency of web/admin must have its source COPYed + built there.
# The redesign added packages/ui + packages/api-client + apps/rider
# after the Dockerfiles were written; the filtered pnpm install then
# left dangling symlinks and the production Next builds failed with
# module-not-found — caught 2026-12-19 by simulating the builder
# stage, before deploy day. Run after adding a workspace package:
#   bash deploy/check-dockerfile-workspace.sh
set -euo pipefail
cd "$(dirname "$0")/.."
fail=0
for manifest in apps/*/package.json packages/*/package.json; do
  for dockerfile in apps/api/Dockerfile apps/web/Dockerfile apps/admin/Dockerfile; do
    if ! grep -q "COPY $manifest $manifest" "$dockerfile"; then
      echo "MISSING manifest copy: $manifest in $dockerfile" >&2
      fail=1
    fi
  done
done
for app in web admin; do
  for dep in $(grep -o '"@etarkari/[a-z-]*"' "apps/$app/package.json" | tr -d '"' | sort -u); do
    pkg="packages/${dep#@etarkari/}"
    [ "$dep" = "@etarkari/$app" ] && continue
    if ! grep -q "COPY $pkg $pkg" "apps/$app/Dockerfile"; then
      echo "MISSING source copy: $pkg (dep of $app) in apps/$app/Dockerfile" >&2
      fail=1
    fi
    if ! grep -q "pnpm --filter $dep build" "apps/$app/Dockerfile"; then
      echo "MISSING build step: $dep in apps/$app/Dockerfile" >&2
      fail=1
    fi
  done
done
[ "$fail" -eq 0 ] && echo "OK: Dockerfiles cover the whole workspace"
exit "$fail"
