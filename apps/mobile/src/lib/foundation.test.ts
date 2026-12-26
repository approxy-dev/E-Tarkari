import { ApiClientError, type ApiFetch, type ApiFetchResponse } from '@etarkari/shared/api-types';
import { describe, expect, it, vi } from 'vitest';
import { normalizeApiBaseUrl } from './api-base';
import {
  decideConfigGate,
  gateProceeds,
  parseCachedAppConfig,
  serializeCachedAppConfig,
  type AppConfig,
} from './config-gate';
import { classifyErrorKind, isRetryableKind, renderApiError } from './errors';
import { GROUP_HOME, homeGroupForRole, requiredGroup, routeRedirect } from './routing';
import {
  SessionRefreshCoordinator,
  bearerSessionFetch,
  isBearerRefreshExcludedUrl as isRefreshExcludedUrl,
  type BearerSessionHooks,
  type RefreshOutcome,
} from '@etarkari/api-client';
import { InMemoryTokenStore, type StoredSession } from './token-store';
import { compareVersions, isBelowMinimum, parseVersion } from './version';

/**
 * T10.01 foundation logic, tested without a device (no emulator in
 * this environment): version compare, config-gate decision, role
 * routing, refresh single-flight/replay/logout, error-code
 * rendering, base-URL normalization and the interim token store.
 */

describe('version compare', () => {
  it('compares numerically per segment, not as strings', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.9.9', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '10.0.0')).toBe(-1);
  });

  it('treats missing segments as zero and ignores v/suffixes', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.3-beta.1+42', '1.2.3')).toBe(0);
  });

  it('rejects unparseable versions', () => {
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('1.x.0')).toBeNull();
    expect(parseVersion('1.-2')).toBeNull();
    expect(compareVersions('banana', '1.0.0')).toBeNull();
  });

  it('isBelowMinimum: malformed minimum never gates, malformed app always updates', () => {
    expect(isBelowMinimum('0.1.0', '1.0.0')).toBe(true);
    expect(isBelowMinimum('1.0.0', '1.0.0')).toBe(false);
    expect(isBelowMinimum('1.0.1', '1.0.0')).toBe(false);
    expect(isBelowMinimum('0.0.1', 'not-a-version')).toBe(false);
    expect(isBelowMinimum('not-a-version', '1.0.0')).toBe(true);
  });
});

const baseConfig: AppConfig = {
  minAppVersion: { android: '1.0.0', ios: '1.2.0' },
  maintenance: false,
  maintenanceMode: false,
  supportPhone: '+9779800000000',
  defaultLanguage: 'ne',
  codEnabled: true,
  emailVerificationEnabled: true,
  smsVerificationEnabled: false,
  whatsappVerificationEnabled: false,
  esewaEnabled: false,
  khaltiEnabled: false,
};

describe('config gate decision', () => {
  it('loading and error are their own states (never proceed, never blank)', () => {
    expect(decideConfigGate({ status: 'loading' }, '1.0.0', 'android')).toEqual({
      kind: 'loading',
    });
    expect(decideConfigGate({ status: 'error' }, '1.0.0', 'android')).toEqual({
      kind: 'unavailable',
    });
  });

  it('maintenance wins over force-update and carries the support phone', () => {
    const config = { ...baseConfig, maintenance: true };
    expect(decideConfigGate({ status: 'loaded', config }, '0.1.0', 'android')).toEqual({
      kind: 'maintenance',
      supportPhone: '+9779800000000',
    });
    const aliasOnly = { ...baseConfig, maintenanceMode: true };
    expect(decideConfigGate({ status: 'loaded', config: aliasOnly }, '9.9.9', 'ios').kind).toBe(
      'maintenance',
    );
  });

  it('force-update uses the platform minimum', () => {
    expect(
      decideConfigGate({ status: 'loaded', config: baseConfig }, '1.0.0', 'android').kind,
    ).toBe('proceed');
    expect(decideConfigGate({ status: 'loaded', config: baseConfig }, '1.0.0', 'ios')).toEqual({
      kind: 'force-update',
      supportPhone: '+9779800000000',
      minVersion: '1.2.0',
    });
    expect(
      decideConfigGate({ status: 'loaded', config: baseConfig }, '0.1.0', 'android').kind,
    ).toBe('force-update');
  });

  it('rehearsal shape (T11.06): shipped 1.0.0 gated by a raised minimum, freed by lowering it', () => {
    // The smoke rehearsal flips min_app_version to 99.0.0 through
    // the admin API: both platforms must gate the shipped version.
    const raised = { ...baseConfig, minAppVersion: { android: '99.0.0', ios: '99.0.0' } };
    expect(decideConfigGate({ status: 'loaded', config: raised }, '1.0.0', 'android')).toEqual({
      kind: 'force-update',
      supportPhone: '+9779800000000',
      minVersion: '99.0.0',
    });
    expect(decideConfigGate({ status: 'loaded', config: raised }, '1.0.0', 'ios').kind).toBe(
      'force-update',
    );
    // Maintenance still wins while both are flipped.
    const both = { ...raised, maintenanceMode: true };
    expect(decideConfigGate({ status: 'loaded', config: both }, '1.0.0', 'android').kind).toBe(
      'maintenance',
    );
    // Restoring the minimum (the rollback lever) un-gates on retry.
    const restored = { ...baseConfig, minAppVersion: { android: '0.0.0', ios: '0.0.0' } };
    expect(decideConfigGate({ status: 'loaded', config: restored }, '1.0.0', 'android').kind).toBe(
      'proceed',
    );
    // A minimum exactly at the shipped version does not gate it.
    const exact = { ...baseConfig, minAppVersion: { android: '1.0.0', ios: '1.0.0' } };
    expect(decideConfigGate({ status: 'loaded', config: exact }, '1.0.0', 'ios').kind).toBe(
      'proceed',
    );
  });

  it('offline cold start proceeds over saved data, never a dead screen', () => {
    // No saved data at all: friendly empty offline state.
    expect(
      decideConfigGate(
        { status: 'error', cachedConfig: null, hasSavedData: false },
        '1.0.0',
        'android',
      ),
    ).toEqual({ kind: 'unavailable' });
    // Saved data + last-known config: surf offline with that config.
    const withConfig = decideConfigGate(
      { status: 'error', cachedConfig: baseConfig, hasSavedData: true },
      '1.0.0',
      'android',
    );
    expect(withConfig).toEqual({ kind: 'proceed-offline', config: baseConfig });
    expect(gateProceeds(withConfig)).toBe(true);
    // Last-known config but no cached catalog data (logged in, then
    // closed the app): still reopen into the saved session offline
    // instead of dead-ending at the gate.
    expect(
      decideConfigGate(
        { status: 'error', cachedConfig: baseConfig, hasSavedData: false },
        '1.0.0',
        'android',
      ),
    ).toEqual({ kind: 'proceed-offline', config: baseConfig });
    // Saved data but config never read: still surf (server actions
    // stay blocked offline; config re-reads on reconnect).
    expect(
      decideConfigGate(
        { status: 'error', cachedConfig: null, hasSavedData: true },
        '1.0.0',
        'android',
      ),
    ).toEqual({ kind: 'proceed-offline', config: null });
  });

  it('last-known maintenance / force-update still gate offline', () => {
    expect(
      decideConfigGate(
        { status: 'error', cachedConfig: { ...baseConfig, maintenance: true }, hasSavedData: true },
        '1.0.0',
        'android',
      ).kind,
    ).toBe('maintenance');
    expect(
      decideConfigGate(
        { status: 'error', cachedConfig: baseConfig, hasSavedData: true },
        '0.1.0',
        'android',
      ).kind,
    ).toBe('force-update');
  });

  it('cached config round-trips and malformed copies are rejected', () => {
    const raw = serializeCachedAppConfig(baseConfig, 1234);
    expect(parseCachedAppConfig(raw)).toEqual({ config: baseConfig, savedAtMs: 1234 });
    expect(parseCachedAppConfig(null)).toBeNull();
    expect(parseCachedAppConfig('not json')).toBeNull();
    expect(parseCachedAppConfig('{"config":{"maintenance":"yes"},"savedAtMs":1}')).toBeNull();
  });

  it('proceed carries the config through', () => {
    expect(decideConfigGate({ status: 'loaded', config: baseConfig }, '2.0.0', 'android')).toEqual({
      kind: 'proceed',
      config: baseConfig,
    });
  });
});

describe('role routing decision', () => {
  it('waits while the session resolves', () => {
    expect(requiredGroup('loading', null)).toBe('wait');
    expect(requiredGroup('loading', 'customer')).toBe('wait');
  });

  it('signed-out guests default to the customer group', () => {
    expect(requiredGroup('signed-out', null)).toBe('(customer)');
  });

  it('guests may browse or visit auth; signed-in users are pinned', () => {
    expect(routeRedirect('signed-out', null, '(customer)')).toBeNull();
    expect(routeRedirect('signed-out', null, '(auth)')).toBeNull();
    expect(routeRedirect('signed-out', null, 'unsupported')).toBe('/(customer)');
    expect(routeRedirect('signed-out', null, undefined)).toBe('/(customer)');
    expect(routeRedirect('signed-in', 'customer', '(auth)')).toBe('/(customer)');
    expect(routeRedirect('signed-in', 'customer', '(customer)')).toBeNull();
    expect(routeRedirect('signed-in', 'rider', '(customer)')).toBe('/unsupported');
    expect(routeRedirect('loading', null, '(auth)')).toBeNull();
  });

  it('customer app admits customers only; rider/staff are unsupported', () => {
    expect(requiredGroup('signed-in', 'customer')).toBe('(customer)');
    expect(requiredGroup('signed-in', 'rider')).toBe('unsupported');
    expect(requiredGroup('signed-in', 'admin')).toBe('unsupported');
    expect(requiredGroup('signed-in', 'store_owner')).toBe('unsupported');
    expect(homeGroupForRole('store_staff')).toBe('unsupported');
  });

  it('every group has an entry href', () => {
    expect(GROUP_HOME['(auth)']).toBe('/(auth)/login');
    expect(GROUP_HOME['(customer)']).toBe('/(customer)');
    expect(GROUP_HOME.unsupported).toBe('/unsupported');
  });
});

function response(status: number, body = ''): ApiFetchResponse {
  return { status, headers: { get: () => null }, text: async () => body };
}

describe('SessionRefreshCoordinator', () => {
  it('shares one attempt between concurrent callers (single-flight)', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    let release: (outcome: RefreshOutcome) => void = () => undefined;
    const doRefresh = vi.fn(
      () =>
        new Promise<RefreshOutcome>((resolve) => {
          release = resolve;
        }),
    );
    const pending = [
      coordinator.attempt(doRefresh),
      coordinator.attempt(doRefresh),
      coordinator.attempt(doRefresh),
    ];
    release('refreshed');
    await expect(Promise.all(pending)).resolves.toEqual(['refreshed', 'refreshed', 'refreshed']);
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

  it('transient failure keeps the session and may retry', async () => {
    const onExpired = vi.fn();
    const coordinator = new SessionRefreshCoordinator(onExpired);
    await expect(coordinator.attempt(async () => 'unavailable')).resolves.toBe('unavailable');
    await expect(coordinator.attempt(async () => 'refreshed')).resolves.toBe('refreshed');
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('a throwing refresh is unavailable, never a logout', async () => {
    const coordinator = new SessionRefreshCoordinator(vi.fn());
    await expect(
      coordinator.attempt(async () => {
        throw new Error('boom');
      }),
    ).resolves.toBe('unavailable');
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
  });
});

describe('bearerSessionFetch', () => {
  const hooks = (overrides: Partial<BearerSessionHooks> = {}): BearerSessionHooks => ({
    refresh: async () => 'refreshed',
    expireNow: vi.fn(),
    getAccessToken: () => 'fresh-token',
    ...overrides,
  });

  it('passes non-401 responses through untouched', async () => {
    const fetchImpl = vi.fn(async () => response(200));
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => hooks());
    await expect(
      wrapped('http://api/api/v1/me', { method: 'GET', headers: {} }),
    ).resolves.toMatchObject({
      status: 200,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refreshes once on 401 and replays with the fresh bearer token', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      seen.push({ ...init.headers });
      return response(seen.length === 1 ? 401 : 200);
    });
    const refresh = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
    const wrapped = bearerSessionFetch(fetchImpl as unknown as ApiFetch, () => hooks({ refresh }));
    const result = await wrapped('http://api/api/v1/me', {
      method: 'GET',
      headers: { Authorization: 'Bearer stale-token' },
    });
    expect(result.status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seen[1]?.Authorization).toBe('Bearer fresh-token');
  });

  it('does not replay when the refresh is refused (logout path)', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () =>
      hooks({ refresh: async () => 'expired' }),
    );
    const result = await wrapped('http://api/api/v1/me', { method: 'GET', headers: {} });
    expect(result.status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('a replay that still 401s expires the session', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const expireNow = vi.fn();
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => hooks({ expireNow }));
    const result = await wrapped('http://api/api/v1/me', { method: 'GET', headers: {} });
    expect(result.status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(expireNow).toHaveBeenCalledTimes(1);
  });

  it('auth endpoints never trigger a refresh', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const refresh = vi.fn(async (): Promise<RefreshOutcome> => 'refreshed');
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => hooks({ refresh }));
    for (const path of ['/auth/otp/verify', '/auth/refresh', '/auth/logout']) {
      await wrapped(`http://api/api/v1${path}`, { method: 'POST', headers: {} });
    }
    expect(refresh).not.toHaveBeenCalled();
    expect(isRefreshExcludedUrl('http://api/api/v1/auth/refresh')).toBe(true);
    expect(isRefreshExcludedUrl('http://api/api/v1/me')).toBe(false);
  });

  it('with no hooks registered every response passes through', async () => {
    const fetchImpl = vi.fn(async () => response(401));
    const wrapped = bearerSessionFetch(fetchImpl as ApiFetch, () => null);
    await expect(
      wrapped('http://api/api/v1/me', { method: 'GET', headers: {} }),
    ).resolves.toMatchObject({
      status: 401,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('error-code rendering', () => {
  it('renders errors.<CODE> in the active language with params', () => {
    const error = new ApiClientError({
      status: 401,
      code: 'OTP_INVALID',
      messageKey: 'errors.OTP_INVALID',
      requestId: 'req-1',
    });
    const en = renderApiError(error, 'en');
    const ne = renderApiError(error, 'ne');
    expect(en.code).toBe('OTP_INVALID');
    expect(en.kind).toBe('unauthorized');
    expect(en.requestId).toBe('req-1');
    expect(en.message.length).toBeGreaterThan(0);
    expect(ne.message).not.toBe(en.message);
  });

  it('transport failure renders the network message, retryable', () => {
    const error = new ApiClientError({
      status: 0,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
    });
    const rendered = renderApiError(error, 'en');
    expect(rendered.kind).toBe('network');
    expect(rendered.retryable).toBe(true);
    expect(rendered.message).toContain('connection');
  });

  it('offline-blocked server action renders clean bilingual copy', () => {
    const en = renderApiError(new Error('offline-action'), 'en');
    const ne = renderApiError(new Error('offline-action'), 'ne');
    expect(en.kind).toBe('network');
    expect(en.retryable).toBe(true);
    expect(en.message).toContain('offline');
    expect(ne.message).not.toBe(en.message);
    expect(ne.message).not.toContain('offline-action');
  });

  it('unknown throwables render generic internal error, never raw text', () => {
    const rendered = renderApiError(new Error('secret stack detail'), 'en');
    expect(rendered.code).toBe('INTERNAL_ERROR');
    expect(rendered.message).not.toContain('secret');
  });

  it('validation fields survive for field-level rendering', () => {
    const error = new ApiClientError({
      status: 422,
      code: 'VALIDATION_ERROR',
      messageKey: 'errors.VALIDATION_ERROR',
      params: { fields: [{ field: 'phone', rule: 'pattern' }] } as never,
    });
    const rendered = renderApiError(error, 'en');
    expect(rendered.kind).toBe('validation');
    expect(rendered.fields).toEqual([{ field: 'phone', rule: 'pattern' }]);
    expect(rendered.retryable).toBe(false);
  });

  it('classifies kinds by status, then by code', () => {
    expect(classifyErrorKind(403, 'FORBIDDEN')).toBe('forbidden');
    expect(classifyErrorKind(429, 'RATE_LIMITED')).toBe('rateLimited');
    expect(classifyErrorKind(503, 'MAINTENANCE_MODE')).toBe('server');
    expect(classifyErrorKind(null, 'REFRESH_REUSED')).toBe('unauthorized');
    expect(isRetryableKind('server')).toBe(true);
    expect(isRetryableKind('unauthorized')).toBe(false);
  });
});

describe('normalizeApiBaseUrl', () => {
  it('defaults, trims and strips a trailing /api/v1', () => {
    expect(normalizeApiBaseUrl(undefined)).toBe('http://localhost:4000');
    // '' is the normalized same-origin base (web/admin); the app
    // guards blank config before normalizing, so it never lands here.
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1')).toBe('http://localhost:4000');
    expect(normalizeApiBaseUrl('http://10.0.2.2:4000/')).toBe('http://10.0.2.2:4000');
    expect(normalizeApiBaseUrl(' https://api.example.com ')).toBe('https://api.example.com');
  });
});

describe('InMemoryTokenStore (interim until expo-secure-store)', () => {
  it('round-trips and clears', async () => {
    const store = new InMemoryTokenStore();
    await expect(store.load()).resolves.toBeNull();
    const session: StoredSession = {
      accessToken: 'a',
      refreshToken: 'r',
      accessExpiresAt: 123,
      user: {
        id: 'u1',
        fullName: 'Test',
        phone: '+977********678',
        role: 'customer',
        preferredLanguage: 'ne',
        status: 'active',
      },
    };
    await store.save(session);
    await expect(store.load()).resolves.toEqual(session);
    await store.clear();
    await expect(store.load()).resolves.toBeNull();
  });
});
