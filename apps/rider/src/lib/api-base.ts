/**
 * API base URL normalization moved to `@etarkari/api-client` in
 * redesign Phase B. This shim keeps existing imports working; new
 * code should import the package. See api.ts for the wiring.
 */
export { DEFAULT_API_BASE_URL, normalizeApiBaseUrl } from '@etarkari/api-client';
