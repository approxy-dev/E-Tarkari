# @etarkari/api-client

Typed API client for every E-Tarkari surface (redesign Phase B).

The generated OpenAPI contracts and fetch wrapper (timeout, error
envelope, CSRF/bearer headers) live in `@etarkari/shared/api-types`
next to their generator; this package re-exports them and owns the
client wiring that used to be copied per app:

- `normalizeApiBaseUrl` / `DEFAULT_API_BASE_URL` — origin handling
  (strips a trailing `/api/v1` so deployed envs cannot double it).
- `SessionRefreshCoordinator` + `sessionAwareFetch` — cookie-session
  refresh-once-then-sign-out discipline for web + admin.

Migrated in Phase B: web + admin `lib/api.ts` and `lib/session-expiry.ts`
(now re-export shims). Mobile keeps its bearer refresh seam in-app
until the E-Rider split (Phase 3), when it moves here.
