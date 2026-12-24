import { describe, expect, it, vi } from 'vitest';
import {
  apiProxyRewrites,
  DEFAULT_API_BASE_URL,
  isRefreshExcludedUrl,
  isSameOriginApiUrl,
  normalizeApiBaseUrl,
  SAME_ORIGIN_API_URL,
  SessionRefreshCoordinator,
  sessionAwareFetch,
  type SessionFetchHooks,
} from './index';
import type { ApiFetch, ApiFetchResponse } from './index';

describe('normalizeApiBaseUrl', () => {
  it('defaults when unset or blank', () => {
    expect(normalizeApiBaseUrl(undefined)).toBe(DEFAULT_API_BASE_URL);
    expect(normalizeApiBaseUrl(null)).toBe(DEFAULT_API_BASE_URL);
    expect(normalizeApiBaseUrl('  ')).toBe(DEFAULT_API_BASE_URL);
  });
  it('strips trailing slashes and a trailing /api/v1', () => {
    expect(normalizeApiBaseUrl('https://api.etarkari.example/')).toBe(
      'https://api.etarkari.example',
    );
    expect(normalizeApiBaseUrl('https://api.etarkari.example/api/v1')).toBe(
      'https://api.etarkari.example',
    );
    expect(normalizeApiBaseUrl('http://192.168.1.67:4000/api/v1/')).toBe(
      'http://192.168.1.67:4000',
    );
  });
  it('keeps origins and path prefixes intact', () => {
    expect(normalizeApiBaseUrl('https://example.test/etarkari')).toBe(
      'https://example.test/etarkari',
    );
  });
  it('maps same-origin mode to an empty (relative) base', () => {
    // Render pilot: browser calls stay on the web/admin host so the
    // SameSite=Strict session cookies are first-party; the Next.js
    // rewrite proxy forwards /api/v1/* to the API service.
    expect(normalizeApiBaseUrl(SAME_ORIGIN_API_URL)).toBe('');
    expect(normalizeApiBaseUrl(' same-origin ')).toBe('');
    expect(isSameOriginApiUrl('same-origin')).toBe(true);
    expect(isSameOriginApiUrl('https://api.etarkari.example')).toBe(false);
    expect(isSameOriginApiUrl(undefined)).toBe(false);
  });
  it('is idempotent: the empty same-origin base never re-defaults to localhost', () => {
    // Regression (live 2026-12-24): apiBaseUrl() normalized
    // 'same-origin' to '', then the client factory normalized again
    // and '' fell back to http://localhost:4000, so every browser
    // call on the Render pilot went to localhost.
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl(normalizeApiBaseUrl(SAME_ORIGIN_API_URL))).toBe('');
    expect(normalizeApiBaseUrl(normalizeApiBaseUrl('https://api.example.com/'))).toBe(
      'https://api.example.com',
    );
  });
});

describe('apiProxyRewrites', () => {
  it('is empty for a real API origin, leaving existing deploys unchanged', () => {
    expect(apiProxyRewrites('https://api.etarkari.example', undefined)).toEqual([]);
    expect(apiProxyRewrites(undefined, 'https://etarkari-api.onrender.com')).toEqual([]);
    expect(apiProxyRewrites('http://localhost:4000', 'http://localhost:4000')).toEqual([]);
  });
  it('proxies /api/v1/* once-prefixed to the API service in same-origin mode', () => {
    expect(apiProxyRewrites('same-origin', 'https://etarkari-api.onrender.com')).toEqual([
      {
        source: '/api/v1/:path*',
        destination: 'https://etarkari-api.onrender.com/api/v1/:path*',
      },
    ]);
    // A trailing slash or redundant /api/v1 in the internal URL must
    // not double the prefix on the destination either.
    expect(apiProxyRewrites('same-origin', 'https://etarkari-api.onrender.com/api/v1/')).toEqual([
      {
        source: '/api/v1/:path*',
        destination: 'https://etarkari-api.onrender.com/api/v1/:path*',
      },
    ]);
  });
  it('fails loudly when same-origin mode has no usable API_INTERNAL_URL', () => {
    expect(() => apiProxyRewrites('same-origin', undefined)).toThrow(/API_INTERNAL_URL/);
    expect(() => apiProxyRewrites('same-origin', '  ')).toThrow(/API_INTERNAL_URL/);
    expect(() => apiProxyRewrites('same-origin', 'same-origin')).toThrow(/API_INTERNAL_URL/);
    expect(() => apiProxyRewrites('same-origin', 'not a url')).toThrow(/API_INTERNAL_URL/);
    expect(() => apiProxyRewrites('same-origin', 'ftp://example.test')).toThrow(/API_INTERNAL_URL/);
  });
});

describe('isRefreshExcludedUrl', () => {
  it('excludes auth endpoints and the GET /me probe', () => {
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/auth/web/refresh', 'POST')).toBe(
      true,
    );
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/auth/otp/request', 'POST')).toBe(
      true,
    );
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/me', 'GET')).toBe(true);
    // Same-origin mode passes relative URLs through the same checks.
    expect(isRefreshExcludedUrl('/api/v1/auth/web/refresh', 'POST')).toBe(true);
    expect(isRefreshExcludedUrl('/api/v1/auth/console/login', 'POST')).toBe(true);
    expect(isRefreshExcludedUrl('/api/v1/me', 'GET')).toBe(true);
    expect(isRefreshExcludedUrl('/api/v1/me', 'PATCH')).toBe(false);
    expect(isRefreshExcludedUrl('/api/v1/orders', 'GET')).toBe(false);
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/auth/console/login', 'POST')).toBe(
      true,
    );
    expect(
      isRefreshExcludedUrl('http://localhost:4000/api/v1/auth/console/password/reset', 'POST'),
    ).toBe(true);
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/auth/web/otp/verify', 'POST')).toBe(
      true,
    );
  });
  it('keeps authenticated account endpoints eligible', () => {
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/me', 'PATCH')).toBe(false);
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/orders', 'GET')).toBe(false);
  });
});

function response(status: number, body = ''): ApiFetchResponse {
  return { status, headers: { get: () => null }, text: async () => body };
}

describe('SessionRefreshCoordinator', () => {
  it('shares one in-flight attempt between concurrent callers', async () => {
    const coordinator = new SessionRefreshCoordinator(() => undefined);
    const refresh = vi.fn(async () => 'refreshed' as const);
    const [a, b] = await Promise.all([coordinator.attempt(refresh), coordinator.attempt(refresh)]);
    expect(a).toBe('refreshed');
    expect(b).toBe('refreshed');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('latches expiry and fires onExpired exactly once per episode', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    expect(await coordinator.attempt(async () => 'expired')).toBe('expired');
    expect(await coordinator.attempt(async () => 'refreshed')).toBe('expired');
    expect(onExpired).toHaveBeenCalledTimes(1);
    coordinator.reset();
    expect(await coordinator.attempt(async () => 'refreshed')).toBe('refreshed');
  });

  it('classifies a throwing refresh as unavailable, never expired', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    expect(
      await coordinator.attempt(async () => {
        throw new Error('network down');
      }),
    ).toBe('unavailable');
    expect(onExpired).not.toHaveBeenCalled();
  });
});

describe('sessionAwareFetch', () => {
  const hooks = (over: Partial<SessionFetchHooks> = {}): SessionFetchHooks => ({
    refresh: async () => 'refreshed',
    expireNow: vi.fn(),
    getCsrfToken: () => 'fresh-csrf',
    ...over,
  });

  it('passes successful responses through untouched', async () => {
    const fetchImpl: ApiFetch = async () => response(200);
    const wrapped = sessionAwareFetch(fetchImpl, () => hooks());
    expect((await wrapped('http://x/api/v1/orders', { method: 'GET', headers: {} })).status).toBe(
      200,
    );
  });

  it('refreshes once on 401 and replays with the fresh CSRF header', async () => {
    const seen: Array<Record<string, string>> = [];
    let calls = 0;
    const fetchImpl: ApiFetch = async (_url, init) => {
      seen.push(init.headers);
      calls += 1;
      return response(calls === 1 ? 401 : 200);
    };
    const wrapped = sessionAwareFetch(fetchImpl, () => hooks());
    const result = await wrapped('http://x/api/v1/orders', {
      method: 'POST',
      headers: { 'X-CSRF-Token': 'stale-csrf' },
    });
    expect(result.status).toBe(200);
    expect(seen[1]?.['X-CSRF-Token']).toBe('fresh-csrf');
  });

  it('does not refresh when no hooks are registered or on auth endpoints', async () => {
    const refresh = vi.fn(async () => 'refreshed' as const);
    const fetchImpl: ApiFetch = async () => response(401);
    expect(
      (
        await sessionAwareFetch(fetchImpl, () => null)('http://x/api/v1/orders', {
          method: 'GET',
          headers: {},
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await sessionAwareFetch(fetchImpl, () => hooks({ refresh }))(
          'http://x/api/v1/auth/web/refresh',
          {
            method: 'POST',
            headers: {},
          },
        )
      ).status,
    ).toBe(401);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('returns the original 401 when refresh is unavailable', async () => {
    const fetchImpl: ApiFetch = async () => response(401);
    const wrapped = sessionAwareFetch(fetchImpl, () =>
      hooks({ refresh: async () => 'unavailable' }),
    );
    expect((await wrapped('http://x/api/v1/orders', { method: 'GET', headers: {} })).status).toBe(
      401,
    );
  });

  it('only treats CSRF_INVALID 403s as refreshable', async () => {
    let calls = 0;
    const csrfFetch: ApiFetch = async () => {
      calls += 1;
      return calls === 1 ? response(403, JSON.stringify({ code: 'CSRF_INVALID' })) : response(200);
    };
    const wrapped = sessionAwareFetch(csrfFetch, () => hooks());
    expect((await wrapped('http://x/api/v1/orders', { method: 'POST', headers: {} })).status).toBe(
      200,
    );

    const roleFetch: ApiFetch = async () => response(403, JSON.stringify({ code: 'FORBIDDEN' }));
    const wrappedRole = sessionAwareFetch(roleFetch, () => hooks());
    const refused = await wrappedRole('http://x/api/v1/admin/users', {
      method: 'GET',
      headers: {},
    });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('FORBIDDEN');
  });
});
