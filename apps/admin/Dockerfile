# E-Tarkari admin/store console image (T11.03). Build context is the
# REPO ROOT:
#   docker build -f apps/admin/Dockerfile -t etarkari-admin:<tag> \
#     --build-arg NEXT_PUBLIC_API_URL=https://<api-domain> .
#
# NEXT_PUBLIC_API_URL is baked into the client bundle at build time;
# changing the API domain means rebuilding. docker-compose.prod.yml
# makes the build arg required so the image can never silently fall
# back to the localhost default in src/lib/api.ts. It is a public
# origin, not a secret.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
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
RUN pnpm install --frozen-lockfile --config.node-linker=isolated --filter @etarkari/admin...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/api-client packages/api-client
COPY packages/ui packages/ui
COPY apps/admin apps/admin

ARG NEXT_PUBLIC_API_URL
# Same-origin mode (NEXT_PUBLIC_API_URL=same-origin, Render pilot):
# the API service origin the Next.js rewrite proxy forwards /api/v1/*
# to. Read by next.config.ts at build time and baked into the routes
# manifest, so it must be a build arg, not only a runtime env. Empty
# in the normal cross-origin deploy. Public origin, not a secret.
ARG API_INTERNAL_URL
# Web store origin for legal-page footer links (T11.08); empty hides them.
ARG NEXT_PUBLIC_WEB_URL
# Optional client error reporting (T11.07); empty disables it.
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ARG NEXT_PUBLIC_SENTRY_RELEASE
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
  API_INTERNAL_URL=${API_INTERNAL_URL} \
  NEXT_PUBLIC_WEB_URL=${NEXT_PUBLIC_WEB_URL} \
  NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN} \
  NEXT_PUBLIC_SENTRY_ENVIRONMENT=${NEXT_PUBLIC_SENTRY_ENVIRONMENT} \
  NEXT_PUBLIC_SENTRY_RELEASE=${NEXT_PUBLIC_SENTRY_RELEASE} \
  NEXT_TELEMETRY_DISABLED=1
# Workspace deps in dependency order: shared -> api-client/ui -> app.
# (api-client and ui joined the workspace in the redesign; without
# their manifests+source here the filtered install leaves dangling
# symlinks and the Next build fails on module-not-found.)
RUN pnpm --filter @etarkari/shared build \
  && pnpm --filter @etarkari/api-client build \
  && pnpm --filter @etarkari/ui build \
  && pnpm --filter @etarkari/admin build

# ---------------------------------------------------------------------------
# Runtime: Next standalone output (next.config.ts output:'standalone',
# tracing root = repo root, so the bundle keeps apps/admin/server.js).
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
  PORT=3001 \
  HOSTNAME=0.0.0.0 \
  NEXT_TELEMETRY_DISABLED=1
COPY --chown=node:node --from=builder /app/apps/admin/.next/standalone ./
COPY --chown=node:node --from=builder /app/apps/admin/.next/static ./apps/admin/.next/static
COPY --chown=node:node --from=builder /app/apps/admin/public ./apps/admin/public

USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/admin/server.js"]
