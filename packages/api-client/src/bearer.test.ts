import { describe, expect, it, vi } from 'vitest';
import {
  bearerSessionFetch,
  isBearerRefreshExcludedUrl,
  type ApiFetch,
  type ApiFetchResponse,
  type BearerSessionHooks,
} from './index';

function response(status: number): ApiFetchResponse {
  return { status, headers: { get: () => null }, text: async () => '' };
}

describe('bearerSessionFetch (mobile apps)', () => {
  const hooks = (overrides: Partial<BearerSessionHooks> = {}): BearerSessionHooks => ({
    refresh: async () => 'refreshed',
    expireNow: vi.fn(),
    getAccessToken: () => 'fresh-token',
    ...overrides,
  });

  it('refreshes once on 401 and replays with the fresh bearer token', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      seen.push({ ...init.headers });
      return response(seen.length === 1 ? 401 : 200);
    });
    const refresh = vi.fn(async () => 'refreshed' as const);
    const wrapped = bearerSessionFetch(fetchImpl as unknown as ApiFetch, () => hooks({ refresh }));
    const result = await wrapped('http://api/api/v1/me', {
      method: 'GET',
      headers: { Authorization: 'Bearer stale-token' },
    });
    expect(result.status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seen[1]?.Authorization).toBe('Bearer fresh-token');
  });

  it('auth endpoints never trigger a refresh; GET /me stays eligible', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const refresh = vi.fn(async () => 'refreshed' as const);
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => hooks({ refresh }));
    for (const path of ['/auth/otp/verify', '/auth/refresh', '/auth/logout']) {
      await wrapped(`http://api/api/v1${path}`, { method: 'POST', headers: {} });
    }
    expect(refresh).not.toHaveBeenCalled();
    expect(isBearerRefreshExcludedUrl('http://api/api/v1/me')).toBe(false);
  });

  it('a replay that still 401s expires the session; no hooks passes through', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const expireNow = vi.fn();
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => hooks({ expireNow }));
    expect((await wrapped('http://api/api/v1/me', { method: 'GET', headers: {} })).status).toBe(
      401,
    );
    expect(expireNow).toHaveBeenCalledTimes(1);
    const bare = bearerSessionFetch(fetchImpl as ApiFetch, () => null);
    expect((await bare('http://api/api/v1/me', { method: 'GET', headers: {} })).status).toBe(401);
  });
});
