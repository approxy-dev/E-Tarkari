import type { ApiFetch, ApiFetchInit, ApiFetchResponse } from '@etarkari/shared/api-types';
import { describe, expect, it, vi } from 'vitest';
import { createWebApiClient } from './api';
import {
  SessionRefreshCoordinator,
  isRefreshExcludedUrl,
  sessionAwareFetch,
  type RefreshOutcome,
  type SessionFetchHooks,
} from './session-expiry';

/**
 * Web session expiry: refresh once, then sign out (the console's
 * T9.09 mechanism ported). The coordinator and the fetch wrapper are
 * the whole mechanism, tested without a DOM: concurrent 401s share
 * one attempt, a refused refresh expires exactly once and latches,
 * transient failures keep the session, `/auth/web/*` never refreshes,
 * and the replay carries fresh CSRF.
 */

function response(status: number, body = ''): ApiFetchResponse {
  return { status, headers: { get: () => null }, text: async () => body };
}

const init = (method = 'GET', headers: Record<string, string> = {}): ApiFetchInit => ({
  method,
  headers,
  credentials: 'include',
});

describe('SessionRefreshCoordinator', () => {
  it('shares one attempt between concurrent callers (no stampede)', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    let release: (outcome: RefreshOutcome) => void = () => undefined;
    const doRefresh = vi.fn(
      () =>
        new Promise<RefreshOutcome>((resolve) => {
          release = resolve;
        }),
    );
    const first = coordinator.attempt(doRefresh);
    const second = coordinator.attempt(doRefresh);
    const third = coordinator.attempt(doRefresh);
    release('refreshed');
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'refreshed',
      'refreshed',
      'refreshed',
    ]);
    expect(doRefresh).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('a refused refresh expires exactly once and latches', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    const doRefresh = vi.fn(async (): Promise<RefreshOutcome> => 'expired');
    await expect(coordinator.attempt(doRefresh)).resolves.toBe('expired');
    await expect(coordinator.attempt(doRefresh)).resolves.toBe('expired');
    expect(doRefresh).toHaveBeenCalledTimes(1);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(coordinator.isExpiredLatched).toBe(true);
  });

  it('transient failure keeps the session and may retry later', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    await expect(coordinator.attempt(async () => 'unavailable')).resolves.toBe('unavailable');
    await expect(coordinator.attempt(async () => 'refreshed')).resolves.toBe('refreshed');
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('reset starts a new episode; an orphaned attempt cannot expire it', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    let release: (outcome: RefreshOutcome) => void = () => undefined;
    const orphaned = coordinator.attempt(
      () =>
        new Promise<RefreshOutcome>((resolve) => {
          release = resolve;
        }),
    );
    coordinator.reset();
    release('expired');
    await expect(orphaned).resolves.toBe('expired');
    expect(onExpired).not.toHaveBeenCalled();
    expect(coordinator.isExpiredLatched).toBe(false);
    await expect(coordinator.attempt(async () => 'refreshed')).resolves.toBe('refreshed');
  });
});

describe('refresh-excluded auth endpoints', () => {
  it('every /auth/web/* endpoint and the OTP request never trigger a refresh', () => {
    for (const path of [
      '/api/v1/auth/web/otp/verify',
      '/api/v1/auth/web/refresh',
      '/api/v1/auth/web/logout',
      '/api/v1/auth/otp/request',
    ]) {
      expect(isRefreshExcludedUrl(`http://localhost:4000${path}`, 'POST')).toBe(true);
    }
  });

  it('GET /me is the session probe and excluded; PATCH /me is eligible', () => {
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/me', 'GET')).toBe(true);
    expect(isRefreshExcludedUrl('http://localhost:4000/api/v1/me', 'PATCH')).toBe(false);
  });

  it('session requests stay eligible', () => {
    for (const path of ['/api/v1/cart', '/api/v1/orders', '/api/v1/me/addresses']) {
      expect(isRefreshExcludedUrl(`http://localhost:4000${path}?x=1`)).toBe(false);
    }
  });
});

describe('sessionAwareFetch', () => {
  function hooks(outcome: RefreshOutcome): SessionFetchHooks & {
    refresh: ReturnType<typeof vi.fn>;
    expireNow: ReturnType<typeof vi.fn>;
  } {
    return {
      refresh: vi.fn(async () => outcome),
      expireNow: vi.fn(),
      getCsrfToken: () => 'fresh-csrf',
    };
  }

  it('401 → one refresh → replay with fresh CSRF, original body kept', async () => {
    const calls: Array<{ url: string; init: ApiFetchInit }> = [];
    const fetchImpl: ApiFetch = async (url, requestInit) => {
      calls.push({ url, init: requestInit });
      return calls.length === 1 ? response(401) : response(200, '{"ok":true}');
    };
    const active = hooks('refreshed');
    const wrapped = sessionAwareFetch(fetchImpl, () => active);
    const result = await wrapped('http://localhost:4000/api/v1/cart/items', {
      ...init('POST', { 'X-CSRF-Token': 'stale-csrf', 'Content-Type': 'application/json' }),
      body: '{"quantity":"1.000"}',
    });
    expect(result.status).toBe(200);
    expect(active.refresh).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.init.headers['X-CSRF-Token']).toBe('fresh-csrf');
    expect(calls[1]?.init.body).toBe('{"quantity":"1.000"}');
    expect(active.expireNow).not.toHaveBeenCalled();
  });

  it('refused or transient refresh returns the original 401 without replaying', async () => {
    for (const outcome of ['expired', 'unavailable', 'not-authenticated'] as const) {
      const fetchImpl = vi.fn(async () => response(401));
      const wrapped = sessionAwareFetch(fetchImpl, () => hooks(outcome));
      const result = await wrapped('http://localhost:4000/api/v1/cart', init());
      expect(result.status).toBe(401);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('replay still 401 ends the session via expireNow', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const active = hooks('refreshed');
    const wrapped = sessionAwareFetch(fetchImpl, () => active);
    const result = await wrapped('http://localhost:4000/api/v1/cart', init());
    expect(result.status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(active.expireNow).toHaveBeenCalledTimes(1);
  });

  it('/auth/web/* 401 and non-401 answers pass through untouched', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('/auth/web/') ? response(401) : response(500, '<html>proxy</html>'),
    );
    const active = hooks('refreshed');
    const wrapped = sessionAwareFetch(fetchImpl, () => active);
    expect(
      (await wrapped('http://localhost:4000/api/v1/auth/web/otp/verify', init('POST'))).status,
    ).toBe(401);
    expect((await wrapped('http://localhost:4000/api/v1/cart', init())).status).toBe(500);
    expect(active.refresh).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('403 CSRF_INVALID refreshes and replays; a role 403 does not', async () => {
    const csrfBody = JSON.stringify({ code: 'CSRF_INVALID', statusCode: 403 });
    const forbiddenBody = JSON.stringify({ code: 'FORBIDDEN', statusCode: 403 });
    let call = 0;
    const fetchImpl: ApiFetch = async () => {
      call += 1;
      return call === 1 ? response(403, csrfBody) : response(200);
    };
    const active = hooks('refreshed');
    const wrapped = sessionAwareFetch(fetchImpl, () => active);
    expect((await wrapped('http://localhost:4000/api/v1/me', init('PATCH'))).status).toBe(200);
    expect(active.refresh).toHaveBeenCalledTimes(1);

    const roleFetch = vi.fn(async () => response(403, forbiddenBody));
    const roleWrapped = sessionAwareFetch(roleFetch, () => active);
    const refused = await roleWrapped('http://localhost:4000/api/v1/cart', init());
    expect(refused.status).toBe(403);
    await expect(refused.text()).resolves.toBe(forbiddenBody);
    expect(active.refresh).toHaveBeenCalledTimes(1);
  });

  it('no registered hooks means pass-through (SSR / pre-mount)', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const wrapped = sessionAwareFetch(fetchImpl, () => null);
    expect((await wrapped('http://localhost:4000/api/v1/cart', init())).status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('typed client integration', () => {
  it('a mid-session 401 refreshes once and the operation resolves', async () => {
    let calls = 0;
    const fetchImpl: ApiFetch = async (url) => {
      if (url.endsWith('/api/v1/stores/mine')) {
        calls += 1;
        if (calls === 1) {
          return response(
            401,
            JSON.stringify({
              code: 'UNAUTHORIZED',
              messageKey: 'errors.UNAUTHORIZED',
              statusCode: 401,
              requestId: 'req-1',
            }),
          );
        }
        return response(200, JSON.stringify([{ id: 'store-1' }]));
      }
      return response(404);
    };
    const coordinator = new SessionRefreshCoordinator(() => undefined);
    const api = createWebApiClient({
      baseUrl: 'http://localhost:4000',
      getCsrfToken: () => null,
      fetch: fetchImpl,
      sessionHooks: {
        refresh: () => coordinator.attempt(async () => 'refreshed'),
        expireNow: () => coordinator.expireNow(),
        getCsrfToken: () => null,
      },
    });
    const stores = await api.operations.listMyStores();
    expect(stores[0]?.id).toBe('store-1');
    expect(calls).toBe(2);
  });

  it('concurrent operations share one refresh attempt', async () => {
    const fetchImpl: ApiFetch = async () => response(401, JSON.stringify({ code: 'UNAUTHORIZED' }));
    let refreshes = 0;
    const coordinator = new SessionRefreshCoordinator(() => undefined);
    const api = createWebApiClient({
      baseUrl: 'http://localhost:4000',
      getCsrfToken: () => null,
      fetch: fetchImpl,
      sessionHooks: {
        refresh: () =>
          coordinator.attempt(async () => {
            refreshes += 1;
            return 'expired';
          }),
        expireNow: () => coordinator.expireNow(),
        getCsrfToken: () => null,
      },
    });
    const results = await Promise.allSettled([
      api.operations.listMyStores(),
      api.operations.listMyStores(),
      api.operations.listMyStores(),
    ]);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(refreshes).toBe(1);
  });
});
