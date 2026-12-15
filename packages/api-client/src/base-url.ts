/**
 * API base URL normalization, shared by web, admin and mobile
 * (redesign Phase B; previously copied into all three surfaces).
 *
 * The configured URL is the API *origin* (scheme + host + port,
 * optional path prefix) — generated operation paths already carry
 * `/api/v1`, so a base URL ending in `/api/v1` would double the
 * prefix and 404 every call. A trailing `/api/v1` is stripped so
 * either spelling in a deployed env keeps working.
 */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000';

export function normalizeApiBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_API_BASE_URL;
  return trimmed.replace(/\/api\/v1$/, '');
}
