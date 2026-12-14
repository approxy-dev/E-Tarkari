/**
 * The outbound HTTP seam for provider adapters (T11.05: Sparrow
 * SMS, eSewa status check, Khalti initiate/lookup/refund, Expo
 * push). Adapters take an optional injected fetch so unit tests
 * assert the exact documented request shape against a mock
 * without touching the network (the `CACHE_CLOCK` optional-token
 * pattern); production binds nothing and the global `fetch` is
 * used.
 *
 * Bounds every adapter honours through {@link providerFetch}:
 *
 *   - a hard timeout (default 10 s, well under the notification
 *     dispatcher's 2-minute claim lease and short enough that a
 *     checkout request is not held hostage by a provider outage);
 *   - `redirect: 'manual'` — a provider endpoint that starts
 *     redirecting is a contract change to surface, not a hop to
 *     follow silently with credentials attached;
 *   - the response body is read as text and parsed by the
 *     adapter, never logged: provider error bodies can echo the
 *     phone number, token or amount that was sent.
 */

/** DI token for the fetch implementation provider adapters use. */
export const PROVIDER_FETCH = Symbol('PROVIDER_FETCH');

/** The fetch shape adapters depend on (the global `fetch`). */
export type ProviderFetch = typeof fetch;

/** Default per-request timeout for provider calls, milliseconds. */
export const PROVIDER_HTTP_TIMEOUT_MS = 10_000;

/**
 * One provider HTTP call. Throws only on transport failure
 * (network, timeout); HTTP error statuses are returned for the
 * adapter to map, because each provider's error contract is its
 * own. The thrown error is the raw transport error — adapters
 * must map it to a redacted stable code before it can reach a
 * log, since its cause chain can carry the full URL (and, for
 * Sparrow, the token travels in the request body).
 */
export async function providerFetch(
  fetchFn: ProviderFetch,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  timeoutMs: number = PROVIDER_HTTP_TIMEOUT_MS,
): Promise<{ status: number; text: string }> {
  const response = await fetchFn(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body === undefined ? {} : { body: init.body }),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'manual',
  });
  const text = await response.text().catch(() => '');
  return { status: response.status, text };
}

/** Parses a provider JSON body; `null` when it is not a JSON object. */
export function parseProviderJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
