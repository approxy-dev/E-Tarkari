import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { corsMiddleware } from './cors.js';

/**
 * CORS is where a small mistake becomes a real vulnerability. The three rules
 * that matter:
 *
 *   1. Only allowlisted origins get any CORS headers.
 *   2. Only credentialled (console + web store) origins get
 *      `Allow-Credentials`, because that header lets
 *      page script read a cookie-authenticated response.
 *   3. A preflight never reaches a route handler, and a rejected origin is not an
 *      error.
 */

interface FakeResponse {
  headers: Record<string, string>;
  statusCode?: number;
  ended: boolean;
  setHeader: (name: string, value: string) => void;
  getHeader: (name: string) => string | undefined;
  status: (code: number) => FakeResponse;
  end: () => void;
}

function makeResponse(): FakeResponse {
  const headers: Record<string, string> = {};
  const response: FakeResponse = {
    headers,
    ended: false,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return headers[name.toLowerCase()];
    },
    status(code) {
      response.statusCode = code;
      return response;
    },
    end() {
      response.ended = true;
    },
  };
  return response;
}

function makeRequest(overrides: {
  origin?: string;
  method?: string;
  requestMethod?: string;
  requestHeaders?: string;
}): Request {
  const headers: Record<string, string> = {};
  if (overrides.origin) headers.origin = overrides.origin;
  if (overrides.requestMethod) headers['access-control-request-method'] = overrides.requestMethod;
  if (overrides.requestHeaders)
    headers['access-control-request-headers'] = overrides.requestHeaders;
  return { method: overrides.method ?? 'GET', headers } as unknown as Request;
}

const POLICY = {
  origins: ['https://admin.example.com', 'https://shop.example.com'],
  credentialledOrigins: ['https://admin.example.com'],
};

function run(
  request: Request,
  policy = POLICY,
): { response: FakeResponse; next: ReturnType<typeof vi.fn> } {
  const response = makeResponse();
  const next = vi.fn() as unknown as NextFunction;
  corsMiddleware(policy)(request, response as unknown as Response, next);
  return { response, next };
}

describe('corsMiddleware', () => {
  it('sets no headers for a request without an Origin (server-to-server)', () => {
    const { response, next } = run(makeRequest({}));
    expect(next).toHaveBeenCalled();
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows an allowlisted origin and reflects it exactly', () => {
    const { response } = run(makeRequest({ origin: 'https://shop.example.com' }));
    expect(response.headers['access-control-allow-origin']).toBe('https://shop.example.com');
    expect(response.headers.vary).toBe('Origin');
  });

  it('does NOT allow credentials for the web store origin', () => {
    // The web store uses bearer tokens. Allow-Credentials here would let any
    // script on that origin read a cookie-authenticated response.
    const { response } = run(makeRequest({ origin: 'https://shop.example.com' }));
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('allows credentials only for the console origin', () => {
    const { response } = run(makeRequest({ origin: 'https://admin.example.com' }));
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('never emits a wildcard origin', () => {
    // `*` with credentials is invalid, and a wildcard without credentials would
    // let any site read the API's responses. The header must always be explicit.
    const { response } = run(makeRequest({ origin: 'https://shop.example.com' }));
    expect(response.headers['access-control-allow-origin']).not.toBe('*');
  });

  it('blocks a non-allowlisted origin without an error', () => {
    const { response, next } = run(makeRequest({ origin: 'https://evil.example.com' }));
    // No allow-origin header: the browser blocks it. Passing an Error would log
    // a 500 for a normal browser behaviour.
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('answers a preflight for an allowed origin with 204 and the method list', () => {
    const { response, next } = run(
      makeRequest({
        origin: 'https://admin.example.com',
        method: 'OPTIONS',
        requestMethod: 'POST',
        requestHeaders: 'authorization, content-type',
      }),
    );

    expect(response.statusCode).toBe(204);
    expect(response.ended).toBe(true);
    // A preflight must not reach the route handler.
    expect(next).not.toHaveBeenCalled();
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toBe('authorization, content-type');
  });

  it('reflects only the requested headers that are actually allowed', () => {
    // Echoing an arbitrary header back would let a browser pre-authorise a
    // header the server never agreed to read.
    const { response } = run(
      makeRequest({
        origin: 'https://admin.example.com',
        method: 'OPTIONS',
        requestMethod: 'POST',
        requestHeaders: 'authorization, x-evil-header',
      }),
    );
    expect(response.headers['access-control-allow-headers']).toBe('authorization');
  });

  it('refuses a preflight from a non-allowlisted origin', () => {
    const { response, next } = run(
      makeRequest({
        origin: 'https://evil.example.com',
        method: 'OPTIONS',
        requestMethod: 'POST',
      }),
    );
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    // It falls through to normal routing, which answers 404 — no CORS detail
    // is disclosed.
    expect(next).toHaveBeenCalled();
  });

  it('exposes the rate-limit and request-id headers to script', () => {
    const { response } = run(makeRequest({ origin: 'https://admin.example.com' }));
    const exposed = response.headers['access-control-expose-headers'] ?? '';
    expect(exposed).toContain('x-request-id');
    expect(exposed).toContain('ratelimit-remaining');
    // Retry-After must be readable, or a blocked client cannot back off.
    expect(exposed).toContain('retry-after');
  });

  it('caches the preflight, so a busy console does not OPTIONS every call', () => {
    const { response } = run(
      makeRequest({
        origin: 'https://admin.example.com',
        method: 'OPTIONS',
        requestMethod: 'GET',
      }),
    );
    expect(Number(response.headers['access-control-max-age'])).toBeGreaterThan(60);
  });

  it('does not duplicate Origin in Vary when it is already present', () => {
    const response = makeResponse();
    response.setHeader('Vary', 'Accept-Encoding, origin');
    const next = vi.fn() as unknown as NextFunction;
    corsMiddleware(POLICY)(
      makeRequest({ origin: 'https://admin.example.com' }),
      response as unknown as Response,
      next,
    );
    // Case-insensitively already present, so it must be left alone.
    expect(response.headers.vary).toBe('Accept-Encoding, origin');
  });

  it('appends Origin to an existing Vary', () => {
    const response = makeResponse();
    response.setHeader('Vary', 'Accept-Encoding');
    const next = vi.fn() as unknown as NextFunction;
    corsMiddleware(POLICY)(
      makeRequest({ origin: 'https://admin.example.com' }),
      response as unknown as Response,
      next,
    );
    expect(response.headers.vary).toBe('Accept-Encoding, Origin');
  });

  it('allows every method the API uses', () => {
    const { response } = run(
      makeRequest({
        origin: 'https://admin.example.com',
        method: 'OPTIONS',
        requestMethod: 'DELETE',
      }),
    );
    const methods = (response.headers['access-control-allow-methods'] ?? '').split(', ');
    for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']) {
      expect(methods).toContain(method);
    }
  });
});
