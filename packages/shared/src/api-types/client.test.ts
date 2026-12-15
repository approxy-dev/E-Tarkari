import { describe, expect, it } from 'vitest';
import {
  ApiClientError,
  createApiClient,
  type ApiFetch,
  type ApiFetchInit,
  type ApiFetchResponse,
} from './client';
import { OPERATION_ROUTES } from './generated';

interface RecordedCall {
  url: string;
  init: ApiFetchInit;
}

function fakeResponse(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): ApiFetchResponse {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    status,
    headers: { get: (name) => lower[name.toLowerCase()] ?? null },
    text: () => Promise.resolve(text),
  };
}

function recordingFetch(response: ApiFetchResponse): { fetch: ApiFetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(response);
    },
  };
}

describe('createApiClient', () => {
  it('dispatches every generated operation to its method and path', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com/', fetch });

    for (const [operation, route] of Object.entries(OPERATION_ROUTES)) {
      const path = Object.fromEntries(
        [...route.path.matchAll(/\{([^}]+)\}/g)].map((match) => [match[1], 'id-1']),
      );
      // Untyped on purpose: this proves the runtime table, the type-level
      // shapes are asserted in client.typecheck.ts.
      await (api.request as (op: string, options: unknown) => Promise<unknown>)(operation, {
        path,
        body: {},
      });
      const call = calls.at(-1);
      expect(call?.init.method, operation).toBe(route.method);
      expect(call?.url, operation).toBe(
        `https://api.example.com${route.path.replace(/\{[^}]+\}/g, 'id-1')}`,
      );
    }
    // 34 through T3.02, +11 store operations at T3.03, +13 store-config
    // operations at T3.04, +6 category operations at T3.05, +5 product
    // operations at T3.06, +5 variant operations at T3.07, +5 inventory
    // operations at T3.08, +6 batch operations at T3.09, +6 admin
    // store operations at T3.10, +2 discovery operations at T4.01,
    // +2 catalog operations at T4.02, +3 favorites operations at T4.03, +5 cart operations at T4.04,
    // +1 checkout quote at T4.05, +12 offer operations at T4.06,
    // +1 order placement at T4.07, +3 customer order reads/cancel
    // at T4.08, +7 store order operations at T4.09, +2 payment
    // initiation operations at T5.02, +1 provider webhook at
    // T5.03, +2 wallet operations at T5.04, +4 admin refund
    // operations at T5.05, +10 return operations at T5.06,
    // +1 reorder operation at T5.07, +3 review operations at T5.08,
    // +1 admin payments report operation at T5.09, +4 rider
    // onboarding operations at T6.01, +6 admin KYC review
    // operations and +1 signed-download operation at T6.02, +3
    // availability/location operations at T6.03, +4 dispatch
    // operations at T6.04, +2 pull-listing operations at T6.05,
    // +7 delivery-execution operations at T6.06, +1 customer
    // live-tracking operation at T6.07, +10 rider-money
    // operations at T6.08, +8 store-settlement operations at
    // T6.09, +3 admin user operations at T7.01, +2 admin
    // settings operations at T7.02, +6 banner operations at T7.03,
    // +2 approval-queue operations at T7.04 (queues summary +
    // global admin returns list), +2 audit-browsing operations
    // at T7.05 (admin trail + store trail), +4 notification-inbox
    // operations at T7.07 (list, unread-count, read, read-all),
    // +3 report operations at T7.08 (admin overview, admin
    // riders, store sales), +2 support operations at T7.09
    // (public support info, order issue report), +3 customer web
    // auth operations at T8.02 (OTP verify, refresh, logout),
    // +2 banner-resolution reads at T8.04 (store by id, public
    // offer by id), +1 cart-list read at T8.05, +2 provider
    // browser-return routes at T11.05, +1 eSewa handoff page
    // at T11.06, +1 admin ops summary at T11.07, +2 system
    // default-image operations (list + file), +24 redesign
    // Phase F operations (registration, packages, COD, home
    // feed, Rider Admin, commission rules, flash deals).
    expect(calls).toHaveLength(257);
  });

  it('sends the access token as a bearer header, read fresh per call', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, { status: 'ok' }));
    let token: string | null = 'first-token';
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch,
      getAccessToken: () => Promise.resolve(token),
    });

    await api.operations.getHealth();
    token = 'rotated-token';
    await api.operations.getHealth();
    token = null;
    await api.operations.getHealth();

    expect(calls[0]?.init.headers.Authorization).toBe('Bearer first-token');
    expect(calls[1]?.init.headers.Authorization).toBe('Bearer rotated-token');
    expect(calls[2]?.init.headers.Authorization).toBeUndefined();
    expect(calls[0]?.init.headers.Accept).toBe('application/json');
  });

  it('JSON-encodes the body and sets the content type', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, { ok: true }));
    const api = createApiClient({ baseUrl: '', fetch });

    await api.operations.requestOtp({ body: { phone: '+9779812345678', purpose: 'login' } });

    expect(calls[0]?.url).toBe('/api/v1/auth/otp/request');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]?.init.body ?? '')).toEqual({
      phone: '+9779812345678',
      purpose: 'login',
    });
  });

  it('omits the body entirely when none is given (optional-body operations)', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(204));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });

    await expect(api.operations.logout()).resolves.toBeUndefined();
    expect(calls[0]?.init.body).toBeUndefined();
    expect(calls[0]?.init.headers['Content-Type']).toBeUndefined();
  });

  it('resolves a 204 as void and a JSON body as the parsed value', async () => {
    const noContent = recordingFetch(fakeResponse(204));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch: noContent.fetch });
    await expect(api.operations.deleteAddress({ path: { id: 'a-1' } })).resolves.toBeUndefined();

    const json = recordingFetch(fakeResponse(200, { status: 'ok', uptimeSeconds: 3 }));
    const api2 = createApiClient({ baseUrl: 'https://api.example.com', fetch: json.fetch });
    await expect(api2.operations.getHealth()).resolves.toEqual({
      status: 'ok',
      uptimeSeconds: 3,
    });
  });

  it('URL-encodes path parameters and refuses a missing one', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });

    await api.operations.getAddress({ path: { id: 'a/b c' } });
    expect(calls[0]?.url).toBe('https://api.example.com/api/v1/me/addresses/a%2Fb%20c');

    const untyped = api.request as (op: string, options?: unknown) => Promise<unknown>;
    await expect(untyped('getAddress', { path: {} })).rejects.toThrow(TypeError);
    await expect(untyped('getAddress')).rejects.toThrow(/Missing path parameter "id"/);
  });

  it('serializes query parameters, repeating arrays and skipping nullish values', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    // No current operation takes query parameters; the transport supports
    // them so the first list endpoint does not need a client change.
    const untyped = api.request as (op: string, options: unknown) => Promise<unknown>;
    await untyped('listAddresses', {
      query: { page: 2, tag: ['a', 'b'], search: undefined, filter: null, active: true },
    });
    expect(calls[0]?.url).toBe(
      'https://api.example.com/api/v1/me/addresses?page=2&tag=a&tag=b&active=true',
    );
  });

  it('passes credentials and the CSRF header for cookie-authenticated calls', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(204));
    const api = createApiClient({
      baseUrl: 'https://console.example.com',
      fetch,
      credentials: 'include',
      getCsrfToken: () => 'csrf-value',
    });

    await api.operations.consoleLogout();
    expect(calls[0]?.init.credentials).toBe('include');
    expect(calls[0]?.init.headers['X-CSRF-Token']).toBe('csrf-value');

    // Safe methods never carry the CSRF header, and a per-call credentials
    // mode overrides the client default.
    await api.request('getHealth', { credentials: 'omit' });
    expect(calls[1]?.init.credentials).toBe('omit');
    expect(calls[1]?.init.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('lets per-call headers override client and default headers by name', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch,
      headers: { 'X-App-Version': '1.0.0', Accept: 'application/json' },
      getAccessToken: () => 'token',
    });

    await api.request('getHealth', {
      headers: { 'X-App-Version': '1.1.0', Authorization: 'Bearer explicit' },
    });
    expect(calls[0]?.init.headers['X-App-Version']).toBe('1.1.0');
    expect(calls[0]?.init.headers.Authorization).toBe('Bearer explicit');
  });

  it('maps the error envelope onto ApiClientError verbatim', async () => {
    const envelope = {
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      messageKey: 'errors.VALIDATION_ERROR',
      params: { fields: [{ field: 'phone', rule: 'invalid_format' }] },
      requestId: 'req-123',
    };
    const { fetch } = recordingFetch(fakeResponse(422, envelope));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });

    const error = await api.operations
      .requestOtp({ body: { phone: 'x', purpose: 'login' } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiClientError);
    const apiError = error as ApiClientError;
    expect(apiError.status).toBe(422);
    expect(apiError.code).toBe('VALIDATION_ERROR');
    expect(apiError.messageKey).toBe('errors.VALIDATION_ERROR');
    expect(apiError.message).toBe('errors.VALIDATION_ERROR');
    expect(apiError.params).toEqual({ fields: [{ field: 'phone', rule: 'invalid_format' }] });
    expect(apiError.requestId).toBe('req-123');
    expect(apiError.body).toEqual(envelope);
  });

  it('exposes Retry-After on rate limiting', async () => {
    const { fetch } = recordingFetch(
      fakeResponse(
        429,
        {
          statusCode: 429,
          code: 'RATE_LIMITED',
          messageKey: 'errors.RATE_LIMITED',
          requestId: 'req-9',
        },
        { 'Retry-After': '30' },
      ),
    );
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const error = (await api.operations
      .getAppConfig()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryAfterSeconds).toBe(30);
  });

  it('preserves a non-envelope error body (readiness 503) with a fallback code', async () => {
    const report = { status: 'down', uptimeSeconds: 5, checks: [] };
    const { fetch } = recordingFetch(fakeResponse(503, report, { 'X-Request-Id': 'req-ready' }));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });

    const error = (await api.operations
      .getReadiness()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.status).toBe(503);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.body).toEqual(report);
    expect(error.requestId).toBe('req-ready');
  });

  it('falls back safely when the server sends an error code this build does not know', async () => {
    const { fetch } = recordingFetch(
      fakeResponse(409, {
        statusCode: 409,
        code: 'SOME_FUTURE_CODE',
        messageKey: 'errors.SOME_FUTURE_CODE',
        requestId: 'req-future',
      }),
    );
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const error = (await api.operations
      .getHealth()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error.status).toBe(409);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect((error.body as { code: string }).code).toBe('SOME_FUTURE_CODE');
  });

  it('wraps a transport failure with status 0 and the original cause', async () => {
    const cause = new Error('socket hang up');
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch: () => Promise.reject(cause),
    });
    const error = (await api.operations
      .getHealth()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.status).toBe(0);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.cause).toBe(cause);
  });

  it('rethrows an abort untouched instead of wrapping it', async () => {
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch: () => Promise.reject(abort),
    });
    await expect(api.operations.getHealth()).rejects.toBe(abort);
  });

  it('treats a non-JSON body as contract drift, preserving the raw text', async () => {
    const { fetch } = recordingFetch(fakeResponse(502, '<html>Bad Gateway</html>'));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const error = (await api.operations
      .getHealth()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error.status).toBe(502);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.body).toBe('<html>Bad Gateway</html>');
  });

  it('requestWithMeta exposes status and the ETag for polling (T8.06)', async () => {
    const { fetch, calls } = recordingFetch(
      fakeResponse(200, { id: 'order-1' }, { ETag: 'W/"abc"' }),
    );
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const meta = await api.requestWithMeta('getOrder', {
      path: { id: 'order-1' },
      headers: { 'If-None-Match': 'W/"prev"' },
    });
    expect(meta.status).toBe(200);
    expect(meta.notModified).toBe(false);
    expect(meta.headers.get('etag')).toBe('W/"abc"');
    expect(meta.body).toEqual({ id: 'order-1' });
    expect(calls[0]?.init.headers['If-None-Match']).toBe('W/"prev"');
  });

  it('requestWithMeta resolves 304 as notModified; request still rejects it', async () => {
    const { fetch } = recordingFetch(fakeResponse(304, undefined, { ETag: 'W/"abc"' }));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const meta = await api.requestWithMeta('getOrder', { path: { id: 'order-1' } });
    expect(meta).toMatchObject({ status: 304, notModified: true, body: null });
    expect(meta.headers.get('etag')).toBe('W/"abc"');
    const error = (await api
      .request('getOrder', { path: { id: 'order-1' } })
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.status).toBe(304);
  });

  it('combines the caller abort signal with the default timeout', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    const controller = new AbortController();
    await api.request('getHealth', { signal: controller.signal });
    const combined = calls[0]?.init.signal as AbortSignal;
    // A combined signal, not the caller's own: aborting the caller
    // must still abort what fetch received.
    expect(combined).toBeInstanceOf(AbortSignal);
    expect(combined).not.toBe(controller.signal);
    expect(combined.aborted).toBe(false);
    controller.abort();
    expect(combined.aborted).toBe(true);
  });

  it('always hands fetch a timeout signal, even with no caller signal', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch });
    await api.operations.getHealth();
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    expect((calls[0]?.init.signal as AbortSignal).aborted).toBe(false);
  });

  it('classifies its own timeout as a status-0 transport failure', async () => {
    // A fetch that only settles when its signal fires, like a hung
    // connection: the 20ms deadline must end it as network, not abort.
    const hangingFetch: ApiFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        // Real fetch rejects at once on an already-aborted signal.
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch: hangingFetch,
      timeoutMs: 20,
    });
    const error = (await api.operations
      .getHealth()
      .catch((caught: unknown) => caught)) as ApiClientError;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.status).toBe(0);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect((error.cause as { name?: string }).name).toBe('TimeoutError');
  });

  it('a caller abort before the deadline still rethrows untouched', async () => {
    const hangingFetch: ApiFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        // Real fetch rejects at once on an already-aborted signal.
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    const api = createApiClient({
      baseUrl: 'https://api.example.com',
      fetch: hangingFetch,
      timeoutMs: 60_000,
    });
    const controller = new AbortController();
    const pending = api.request('getHealth', { signal: controller.signal });
    controller.abort();
    const error = (await pending.catch((caught: unknown) => caught)) as { name?: string };
    expect(error).not.toBeInstanceOf(ApiClientError);
    expect(error.name).toBe('AbortError');
  });

  it('timeoutMs: 0 disables the deadline and forwards the caller signal as-is', async () => {
    const { fetch, calls } = recordingFetch(fakeResponse(200, {}));
    const api = createApiClient({ baseUrl: 'https://api.example.com', fetch, timeoutMs: 0 });
    const controller = new AbortController();
    await api.request('getHealth', { signal: controller.signal });
    expect(calls[0]?.init.signal).toBe(controller.signal);
  });
});
