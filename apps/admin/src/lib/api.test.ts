import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsoleApiClient, normalizeApiBaseUrl } from './api';
import { renderApiError } from './errors';

describe('normalizeApiBaseUrl', () => {
  it('defaults and strips trailing slash / legacy /api/v1 suffix', () => {
    expect(normalizeApiBaseUrl(undefined)).toBe('http://localhost:4000');
    // '' is the normalized same-origin base (fixed point), not "unset".
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl('https://api.example.com/')).toBe('https://api.example.com');
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1')).toBe('http://localhost:4000');
  });
});

describe('console typed client wiring', () => {
  it('sends cookie credentials and the CSRF header on unsafe methods only', async () => {
    const calls: Array<{
      url: string;
      init: { method: string; headers: Record<string, string>; credentials?: string };
    }> = [];
    const fetch = vi.fn(async (url: string, init: (typeof calls)[number]['init']) => {
      calls.push({ url, init });
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ user: {}, expiresIn: 900 }),
      };
    });
    const api = createConsoleApiClient({
      baseUrl: 'http://localhost:4000/api/v1',
      getCsrfToken: () => 'csrf-token-value',
      fetch: fetch as never,
    });
    await api.operations.consoleLogout({ body: {} }).catch(() => undefined);
    await api.operations.getProfile().catch(() => undefined);

    expect(calls[0]?.url).toBe('http://localhost:4000/api/v1/auth/console/logout');
    expect(calls[0]?.init.credentials).toBe('include');
    expect(calls[0]?.init.headers['X-CSRF-Token']).toBe('csrf-token-value');
    expect(calls[1]?.init.method).toBe('GET');
    expect(calls[1]?.init.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('same-origin mode calls relative /api/v1 paths with credentials + CSRF', async () => {
    // Render pilot: the Next.js rewrite proxy forwards these to the
    // API service, so the Strict console cookies stay first-party and
    // the readable CSRF cookie is on this origin.
    const calls: Array<{
      url: string;
      init: { method: string; headers: Record<string, string>; credentials?: string };
    }> = [];
    const fetch = vi.fn(async (url: string, init: (typeof calls)[number]['init']) => {
      calls.push({ url, init });
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ user: {}, expiresIn: 900 }),
      };
    });
    const api = createConsoleApiClient({
      baseUrl: 'same-origin',
      getCsrfToken: () => 'csrf-token-value',
      fetch: fetch as never,
    });
    await api.operations.consoleLogout({ body: {} }).catch(() => undefined);

    expect(calls[0]?.url).toBe('/api/v1/auth/console/logout');
    expect(calls[0]?.init.credentials).toBe('include');
    expect(calls[0]?.init.headers['X-CSRF-Token']).toBe('csrf-token-value');
  });
});

describe('renderApiError funnel', () => {
  it('renders errors.* in the active locale with fields and reference', () => {
    const rendered = renderApiError(
      {
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.VALIDATION_ERROR',
        statusCode: 422,
        requestId: 'req-1',
        params: { fields: [{ field: 'password', rule: 'password_too_common' }, { nope: true }] },
      },
      'en',
    );
    expect(rendered.code).toBe('VALIDATION_ERROR');
    expect(rendered.message).not.toContain('errors.');
    expect(rendered.fields).toEqual([{ field: 'password', rule: 'password_too_common' }]);
    expect(rendered.requestId).toBe('req-1');
  });

  it('never renders raw exception text', () => {
    const rendered = renderApiError(new Error('secret stack detail'), 'ne');
    expect(rendered.code).toBe('INTERNAL_ERROR');
    expect(rendered.message).not.toContain('secret');
  });
});

describe('console client env wiring', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('env same-origin (Render pilot) keeps console calls relative, never localhost', async () => {
    // Same double-normalize regression as the web footer support
    // call (live 2026-12-24): '' re-defaulted to localhost:4000.
    // No baseUrl override: the exact getApiClient() path.
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'same-origin');
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      calls.push(url);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ supportPhone: '' }),
      };
    });
    const api = createConsoleApiClient({ fetch: fetch as never });
    await api.operations.getAppSupport();
    expect(calls).toEqual(['/api/v1/app/support']);
  });
});
