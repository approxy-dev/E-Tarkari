# E-Tarkari API image (T11.03). Build context is the REPO ROOT:
#   docker build -f apps/api/Dockerfile -t etarkari-api:<tag> .
# The same image runs the API, the RUN_JOBS worker, and the one-shot
# migration job (docker-compose.prod.yml) — one artifact, three roles,
# so what migrates is exactly what serves.
#
# Node major matches .nvmrc (26.4.0); -slim (glibc) rather than alpine
# because argon2 ships glibc prebuilds and musl would force a source
# build on every image build. pnpm is pinned to packageManager.
ARG NODE_IMAGE=node:26-slim

# ---------------------------------------------------------------------------
# Builder: full install (dev deps included), compile shared + api.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@9.12.0

# Manifests first: this layer is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/admin/package.json apps/admin/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY apps/rider/package.json apps/rider/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/api-client/package.json packages/api-client/package.json
COPY packages/ui/package.json packages/ui/package.json
# Frozen lockfile, only the api subtree (@etarkari/shared included via
# the trailing "..."): the mobile/web/admin dependency trees never
# enter this image's build. node-linker=isolated overrides the repo
# .npmrc hoisted layout (which exists for Expo/Metro): with hoisting,
# a filtered install still materialises the whole workspace tree
# (measured 724 packages incl. Next/Expo vs 171 isolated).
RUN pnpm install --frozen-lockfile --config.node-linker=isolated --filter @etarkari/api...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @etarkari/shared build \
  && pnpm --filter @etarkari/api build

# Operator CLI: create-admin must run inside this image (the first
# admin is created on the deploy host, which has no repo checkout or
# vite-node). A second, plain tsc build compiles scripts/create-admin.ts
# and its transitive imports to dist-scripts/ — same compiler options
# as tsconfig.json, rootDir at apps/api so the emitted layout keeps
# scripts/ beside src/ and relative imports resolve unchanged. The
# entrypoint is then:
#   node apps/api/dist-scripts/scripts/create-admin.js --phone ... \
#     --email ... --name ... --confirm-production
# (docs/runbooks/data-protection.md §5). No logic is duplicated: this
# is the same source `pnpm --filter @etarkari/api create-admin` runs.
RUN pnpm --filter @etarkari/api exec tsc scripts/create-admin.ts \
  --outDir dist-scripts --rootDir . \
  --module NodeNext --moduleResolution NodeNext \
  --target ES2022 --lib ES2023 --types node \
  --skipLibCheck --esModuleInterop \
  --experimentalDecorators --emitDecoratorMetadata \
  --useDefineForClassFields false \
  --strict --noUncheckedIndexedAccess \
  --forceConsistentCasingInFileNames \
  --declaration false --sourceMap false

# ---------------------------------------------------------------------------
# Prod deps: production-only install of the same subtree. Separate from
# the builder so dev tooling (nest CLI, vitest, typescript) is absent
# from the runtime image. Build tools stay for argon2's install script
# if no prebuild matches the platform.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@9.12.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/admin/package.json apps/admin/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY apps/rider/package.json apps/rider/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/api-client/package.json packages/api-client/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --prod --frozen-lockfile --config.node-linker=isolated --filter @etarkari/api...

# ---------------------------------------------------------------------------
# Runtime: non-root, no package manager, no source. Migrations and the
# db CLI ride along so the compose `migrate` service (owner role) runs
# from this exact image; postgresql-client provides psql for it.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
  PORT=4000
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Isolated layout: root node_modules holds the .pnpm store,
# apps/api/node_modules holds relative symlinks into it (and the
# @etarkari/shared workspace link). Copying both trees at the same
# relative depths keeps every symlink valid.
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=prod-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --chown=node:node --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=builder /app/apps/api/dist ./apps/api/dist
# Compiled create-admin CLI (see builder stage); run via
# `docker compose run --rm api node apps/api/dist-scripts/scripts/create-admin.js ...`
COPY --chown=node:node --from=builder /app/apps/api/dist-scripts ./apps/api/dist-scripts
COPY --chown=node:node apps/api/package.json ./apps/api/package.json
# System default-image library, served by the API (docs/default-images.md).
COPY --chown=node:node apps/api/assets ./apps/api/assets
COPY --chown=node:node db/migrations ./db/migrations
# Reference seed only (T11.10): demo seeds deliberately stay out of the image.
COPY --chown=node:node db/seeds-reference ./db/seeds-reference
# db/init is deliberately NOT copied: scripts/db.mjs never reads it
# (bootstrap creates roles/extensions itself), and the dev init script
# hardcodes a published development password that must not ship.
COPY --chown=node:node scripts/db.mjs ./scripts/db.mjs
# Monthly owner-role partition cron (docs/ops-jobs.md), runnable from
# this image so the deploy host needs no repo checkout for it either.
COPY --chown=node:node scripts/partition-maintenance.sh ./scripts/partition-maintenance.sh

USER node
EXPOSE 4000
# /health is liveness only (never touches DB/Redis) — the right probe
# for "restart this container"; /ready is the load-balancer gate.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
