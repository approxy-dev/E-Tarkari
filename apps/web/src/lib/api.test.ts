import type { ApiFetch } from '@etarkari/shared/api-types';
import { describe, expect, it } from 'vitest';
import { createWebApiClient, normalizeApiBaseUrl } from './api';

describe('normalizeApiBaseUrl', () => {
  it('defaults to the local API origin', () => {
    expect(normalizeApiBaseUrl(undefined)).toBe('http://localhost:4000');
    expect(normalizeApiBaseUrl('')).toBe('http://localhost:4000');
    expect(normalizeApiBaseUrl('  ')).toBe('http://localhost:4000');
  });

  it('strips trailing slashes and a redundant /api/v1 suffix', () => {
    // Generated operation paths already carry /api/v1; keeping the suffix
    // would double it and 404 every call.
    expect(normalizeApiBaseUrl('https://api.example.com/')).toBe('https://api.example.com');
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1')).toBe('http://localhost:4000');
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1/')).toBe('http://localhost:4000');
  });

  it('keeps a real path prefix', () => {
    expect(normalizeApiBaseUrl('https://example.com/etarkari')).toBe(
      'https://example.com/etarkari',
    );
  });
});

describe('createWebApiClient', () => {
  it('calls generated paths once-prefixed, with credentials included', async () => {
    const calls: Array<{ url: string; credentials?: string }> = [];
    const fakeFetch: ApiFetch = async (url, init) => {
      calls.push({ url, credentials: init.credentials });
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ ok: true }),
      };
    };
    const api = createWebApiClient({
      baseUrl: 'http://localhost:4000/api/v1',
      fetch: fakeFetch,
    });
    await api.operations.getAppConfig();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://localhost:4000/api/v1/app/config');
    expect(calls[0]?.credentials).toBe('include');
  });

  it('same-origin mode calls relative /api/v1 paths on the page origin', async () => {
    // Render pilot: the Next.js rewrite proxy forwards these to the
    // API service, so the Strict session cookies stay first-party.
    const calls: Array<{ url: string; credentials?: string }> = [];
    const fakeFetch: ApiFetch = async (url, init) => {
      calls.push({ url, credentials: init.credentials });
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ ok: true }),
      };
    };
    const api = createWebApiClient({ baseUrl: 'same-origin', fetch: fakeFetch });
    await api.operations.getAppConfig();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/v1/app/config');
    expect(calls[0]?.credentials).toBe('include');
  });
});
