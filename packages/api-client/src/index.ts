/**
 * @etarkari/api-client — the typed API client every surface uses
 * (redesign Phase B).
 *
 * The contract itself (generated OpenAPI operation types + the fetch
 * wrapper with timeout and error envelope) lives in
 * `@etarkari/shared/api-types`, next to the generator that produces it
 * from the API. This package is the client-facing layer over it:
 * base-URL normalization and the cookie-session refresh discipline,
 * so web/admin/mobile stop copying that wiring per app.
 *
 * Auth patterns:
 * - Web + admin: cookie session — `credentials: 'include'` plus
 *   `getCsrfToken` (readable `et_csrf` cookie echoed as
 *   `X-CSRF-Token`), wrapped in {@link sessionAwareFetch}.
 * - Mobile: bearer tokens via `getAccessToken`; the refresh-replay
 *   seam stays in the app until the E-Rider split (Phase 3), when it
 *   moves here next to the cookie variant.
 */
export {
  ApiClientError,
  createApiClient,
  DEFAULT_API_TIMEOUT_MS,
  type ApiClient,
  type ApiClientConfig,
  type ApiCredentials,
  type ApiFetch,
  type ApiFetchInit,
  type ApiFetchResponse,
  type ApiOperations,
  type ApiPath,
  type ApiResponseMeta,
  type ApiSchema,
  type OperationArgs,
  type OperationId,
  type OperationOptions,
  type OperationRequestBody,
  type OperationResponse,
} from '@etarkari/shared/api-types';
export {
  apiProxyRewrites,
  DEFAULT_API_BASE_URL,
  isSameOriginApiUrl,
  normalizeApiBaseUrl,
  SAME_ORIGIN_API_URL,
  type ApiProxyRewrite,
} from './base-url';
export {
  isRefreshExcludedUrl,
  SessionRefreshCoordinator,
  sessionAwareFetch,
  type RefreshOutcome,
  type SessionFetchHooks,
} from './session';
export { bearerSessionFetch, isBearerRefreshExcludedUrl, type BearerSessionHooks } from './bearer';
