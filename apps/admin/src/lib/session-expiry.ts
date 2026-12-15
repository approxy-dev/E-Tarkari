/**
 * Session-expiry handling moved to `@etarkari/api-client` in redesign
 * Phase B (web and console carried identical copies). This shim keeps
 * existing imports working; new code should import the package.
 */
export {
  isRefreshExcludedUrl,
  SessionRefreshCoordinator,
  sessionAwareFetch,
  type RefreshOutcome,
  type SessionFetchHooks,
} from '@etarkari/api-client';
