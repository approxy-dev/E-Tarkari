/**
 * API base URL normalization (T10.01), pure so it is unit-tested
 * without Expo modules. See api.ts for the wiring.
 */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000';

export function normalizeApiBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_API_BASE_URL;
  return trimmed.replace(/\/api\/v1$/, '');
}
