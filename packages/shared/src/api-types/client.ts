/**
 * The typed API client (T2.19): a thin `fetch` wrapper over the generated
 * OpenAPI types in `./generated`.
 *
 * Two call shapes, one implementation:
 *
 * ```ts
 * const api = createApiClient({ baseUrl: 'https://api.example.com', getAccessToken });
 * const address = await api.operations.getAddress({ path: { id } });
 * await api.request('requestOtp', { body: { phone, purpose: 'login' } });
 * await api.operations.getHealth(); // no argument: nothing is required
 * ```
 *
 * `operations.<operationId>` is the discoverable form (autocomplete lists
 * every endpoint); `request(operationId, options)` is the same call for
 * code that holds the operation id in a variable. Options are derived from
 * the generated operation type: `path`/`query`/`body` are required exactly
 * when the document requires them, and the resolved value is the operation's
 * 2xx JSON body (`void` for 204). Every non-2xx answer rejects with
 * {@link ApiClientError}.
 *
 * The client is platform-neutral: it depends on structural fetch types, not
 * DOM lib types, so the same build serves the Next.js console, the Expo
 * apps and Node. Cookie-authenticated console calls pass
 * `credentials: 'include'` plus `getCsrfToken` (the readable `et_csrf`
 * cookie's value, echoed as `X-CSRF-Token` on unsafe methods — spec §7.4);
 * mobile calls pass `getAccessToken` and no credentials.
 */
import { isErrorCode, type ApiErrorBody, type ErrorCode } from '../constants';
import { OPERATION_ROUTES, type OperationId, type components, type operations } from './generated';

export type { ApiPath, OperationId } from './generated';

/** A named component schema, e.g. `ApiSchema<'AddressResponse'>`. */
export type ApiSchema<Name extends keyof components['schemas']> = components['schemas'][Name];

type Operation<Op extends OperationId> = operations[Op];

/** The JSON request body of an operation, or `never` when it takes none. */
export type OperationRequestBody<Op extends OperationId> = 'requestBody' extends keyof Operation<Op>
  ? Operation<Op> extends { requestBody?: { content: { 'application/json': infer Body } } }
    ? Body
    : never
  : never;

type SuccessStatus = 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226;

type ResponseBody<Response> = Response extends { content: { 'application/json': infer Body } }
  ? Body
  : void;

/**
 * The resolved value of a successful call: the union of the operation's 2xx
 * JSON bodies, `void` when the success response has no body (204).
 */
export type OperationResponse<Op extends OperationId> = {
  [Status in keyof Operation<Op>['responses']]: Status extends SuccessStatus
    ? ResponseBody<Operation<Op>['responses'][Status]>
    : never;
}[keyof Operation<Op>['responses']];

type PathParams<Op extends OperationId> = Operation<Op>['parameters']['path'];
type QueryParams<Op extends OperationId> = Operation<Op>['parameters']['query'];
type HeaderParams<Op extends OperationId> = Operation<Op>['parameters']['header'];

/** Required exactly when the parameter group has a required member. */
type RequiredWhen<Group, Key extends string, Value> = keyof Group extends never
  ? { [K in Key]?: Value }
  : Record<never, never> extends Group
    ? { [K in Key]?: Value }
    : { [K in Key]: Value };

type BodyOption<Op extends OperationId> = [OperationRequestBody<Op>] extends [never]
  ? { body?: never }
  : Operation<Op> extends { requestBody: { content: unknown } }
    ? { body: OperationRequestBody<Op> }
    : { body?: OperationRequestBody<Op> };

type HeadersOption<Op extends OperationId> = keyof HeaderParams<Op> extends never
  ? { headers?: Record<string, string> }
  : RequiredWhen<HeaderParams<Op>, 'headers', Record<string, string> & HeaderParams<Op>>;

/** Fetch credentials mode, spelled structurally so no DOM lib is needed. */
export type ApiCredentials = 'omit' | 'same-origin' | 'include';

/**
 * The per-call options for one operation. `path`, `query`, `headers` and
 * `body` appear (required or optional) exactly as the OpenAPI document
 * declares them; `signal` and `credentials` are transport concerns.
 */
export type OperationOptions<Op extends OperationId> = RequiredWhen<
  PathParams<Op>,
  'path',
  PathParams<Op>
> &
  RequiredWhen<QueryParams<Op>, 'query', QueryParams<Op>> &
  HeadersOption<Op> &
  BodyOption<Op> & {
    /** An `AbortSignal` (structurally: anything with an `aborted` flag). */
    signal?: { readonly aborted: boolean };
    /** Overrides the client-level credentials mode for this call. */
    credentials?: ApiCredentials;
  };

/**
 * The argument list of a call: the options object may be omitted entirely
 * when nothing in it is required (`api.operations.getHealth()`).
 */
export type OperationArgs<Op extends OperationId> =
  Record<never, never> extends OperationOptions<Op>
    ? [options?: OperationOptions<Op>]
    : [options: OperationOptions<Op>];

/** Minimal structural shape of a fetch response this client consumes. */
export interface ApiFetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** Minimal structural shape of the fetch init this client produces. */
export interface ApiFetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  credentials?: ApiCredentials;
  signal?: { readonly aborted: boolean };
}

/**
 * The fetch implementation seam. Defaults to the platform `fetch`; tests
 * inject a fake, and a platform without global fetch can supply its own.
 */
export type ApiFetch = (url: string, init: ApiFetchInit) => Promise<ApiFetchResponse>;

export interface ApiClientConfig {
  /**
   * Origin (and optional path prefix) the operation paths hang off, e.g.
   * `https://api.example.com`. A trailing slash is ignored. `''` makes
   * same-origin relative requests, which is what the web console wants when
   * it is served behind the same host as the API.
   */
  baseUrl: string;
  /**
   * Current access token, read fresh on every call so a refresh between
   * calls is picked up. Returning null/undefined/'' sends no
   * `Authorization` header (public operations, cookie-authenticated calls).
   */
  getAccessToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Current CSRF token (the readable `et_csrf` cookie) for
   * cookie-authenticated console calls. Sent as `X-CSRF-Token` on unsafe
   * methods only; safe methods never carry it.
   */
  getCsrfToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** Default credentials mode; per-call `credentials` overrides it. */
  credentials?: ApiCredentials;
  /** Headers sent on every call; per-call headers override by name. */
  headers?: Record<string, string>;
  /** Fetch implementation; defaults to the platform `fetch`. */
  fetch?: ApiFetch;
  /**
   * Per-request timeout in milliseconds, combined with any caller
   * `signal` (whichever fires first wins). Defaults to
   * {@link DEFAULT_API_TIMEOUT_MS}; a non-positive or non-finite
   * value disables the timeout. A timeout is a transport failure
   * (`status: 0`), never an abort — see {@link ApiClientError}.
   */
  timeoutMs?: number;
}

/** Default per-request timeout: a hung connection must not hang the UI. */
export const DEFAULT_API_TIMEOUT_MS = 15_000;

/** Every operation as a method: `api.operations.getAddress({ path: { id } })`. */
export type ApiOperations = {
  [Op in OperationId]: (...args: OperationArgs<Op>) => Promise<OperationResponse<Op>>;
};

/**
 * A successful call with its transport metadata (T8.06): the status,
 * the response headers (read via `headers.get('etag')`), and the
 * typed body. `body` is null exactly when `notModified` — a 304
 * answer to an `If-None-Match` poll (ADR 0022 order/tracking
 * polling), which carries no body by design and is a success, not
 * an error. Plain {@link ApiClient.request} keeps treating 304 as
 * an error, so only callers that opted into revalidation see it.
 */
export interface ApiResponseMeta<Body> {
  status: number;
  headers: { get(name: string): string | null };
  body: Body | null;
  notModified: boolean;
}

export interface ApiClient {
  request<Op extends OperationId>(
    operation: Op,
    ...args: OperationArgs<Op>
  ): Promise<OperationResponse<Op>>;
  /**
   * The same call as {@link ApiClient.request}, answering the
   * status/headers beside the body and resolving (not rejecting)
   * on 304 — the ETag polling shape. Errors reject exactly as
   * `request` does.
   */
  requestWithMeta<Op extends OperationId>(
    operation: Op,
    ...args: OperationArgs<Op>
  ): Promise<ApiResponseMeta<OperationResponse<Op>>>;
  operations: ApiOperations;
}

/**
 * A failed API call, typed around the error envelope (spec §8).
 *
 * When the server answered with the envelope, `code`/`messageKey`/`params`/
 * `requestId` are its fields verbatim: switch on `code`, render
 * `messageKey` from the shared dictionaries (`translateError`), quote
 * `requestId` in bug reports. `Error.message` is the `messageKey`, never
 * user-visible text — the API does not send any.
 *
 * Two answers have no envelope and are mapped onto the same shape so callers
 * have exactly one failure type to handle:
 *   - a non-envelope HTTP error (e.g. `GET /ready` answering 503 with the
 *     readiness report): `code` falls back to `INTERNAL_ERROR`, `status`
 *     is the real status, and the parsed body is preserved on `body`;
 *   - a transport failure (DNS, connection reset, the default
 *     {@link DEFAULT_API_TIMEOUT_MS} timeout expiring, …): `status` is 0,
 *     `code` is `INTERNAL_ERROR`, and the original error is on `cause`.
 * A caller abort is neither: it rethrows the platform's abort error
 * untouched, so `signal` cancellation keeps its usual meaning. Only the
 * client's own timeout is reclassified as the transport failure it is.
 */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly messageKey: string;
  readonly params?: ApiErrorBody['params'];
  readonly requestId: string | null;
  /** Seconds from `Retry-After`, when the server sent a usable one. */
  readonly retryAfterSeconds: number | null;
  /** The parsed response body, whatever shape it had (`undefined` if none). */
  readonly body: unknown;

  constructor(init: {
    status: number;
    code: ErrorCode;
    messageKey: string;
    params?: ApiErrorBody['params'];
    requestId?: string | null;
    retryAfterSeconds?: number | null;
    body?: unknown;
    cause?: unknown;
  }) {
    super(init.messageKey, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ApiClientError';
    this.status = init.status;
    this.code = init.code;
    this.messageKey = init.messageKey;
    this.params = init.params;
    this.requestId = init.requestId ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.body = init.body;
  }
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface UntypedOptions {
  path?: Record<string, string | number>;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  body?: unknown;
  signal?: { readonly aborted: boolean };
  credentials?: ApiCredentials;
}

function buildUrl(baseUrl: string, template: string, options: UntypedOptions): string {
  const path = template.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const value = options.path?.[name];
    if (value === undefined || value === null || value === '') {
      // The types make this unreachable for typed callers; a JavaScript
      // caller (or a cast) gets a loud failure instead of a request to a
      // URL with a hole in it.
      throw new TypeError(`Missing path parameter "${name}" for ${template}`);
    }
    return encodeURIComponent(String(value));
  });

  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(options.query ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry !== undefined && entry !== null) query.append(name, String(entry));
      }
    } else {
      query.append(name, String(value));
    }
  }
  const queryString = query.toString();
  const base = baseUrl.replace(/\/+$/, '');
  return queryString === '' ? `${base}${path}` : `${base}${path}?${queryString}`;
}

function parseRetryAfter(response: ApiFetchResponse): number | null {
  const header = response.headers.get('retry-after');
  if (header === null) return null;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function isErrorEnvelope(body: unknown): body is ApiErrorBody {
  if (typeof body !== 'object' || body === null) return false;
  const candidate = body as Record<string, unknown>;
  return (
    typeof candidate.statusCode === 'number' &&
    isErrorCode(candidate.code) &&
    typeof candidate.messageKey === 'string' &&
    typeof candidate.requestId === 'string'
  );
}

function toApiClientError(response: ApiFetchResponse, body: unknown): ApiClientError {
  const retryAfterSeconds = parseRetryAfter(response);
  if (isErrorEnvelope(body)) {
    return new ApiClientError({
      status: response.status,
      code: body.code,
      messageKey: body.messageKey,
      params: body.params,
      requestId: body.requestId,
      retryAfterSeconds,
      body,
    });
  }
  // No envelope (or an envelope whose code this build does not know yet —
  // forward compatibility): keep the status and the raw body, fall back to
  // the one code every client can render.
  return new ApiClientError({
    status: response.status,
    code: 'INTERNAL_ERROR',
    messageKey: 'errors.INTERNAL_ERROR',
    requestId: response.headers.get('x-request-id'),
    retryAfterSeconds,
    body,
  });
}

function defaultFetch(): ApiFetch {
  const platformFetch = (globalThis as { fetch?: unknown }).fetch;
  if (typeof platformFetch !== 'function') {
    throw new TypeError(
      'createApiClient: no global fetch on this platform; pass one via the `fetch` option',
    );
  }
  return platformFetch as ApiFetch;
}

interface CombinedSignal {
  signal: { readonly aborted: boolean } | undefined;
  /** True once the client's own timeout fired (not the caller's abort). */
  timedOut: () => boolean;
  /** Releases the fallback timer/listener; a no-op on the native path. */
  cleanup: () => void;
}

/** A real platform signal (has the event surface), not a structural stub. */
function isPlatformSignal(
  signal: { readonly aborted: boolean } | undefined,
): signal is AbortSignal {
  return (
    signal !== undefined &&
    typeof (signal as { addEventListener?: unknown }).addEventListener === 'function'
  );
}

/**
 * The signal actually handed to fetch: `AbortSignal.timeout(ms)`
 * combined with the caller's signal via `AbortSignal.any`, so either
 * the caller cancelling or the deadline expiring stops the request.
 * Platforms without those statics (older Hermes/Safari) get the same
 * semantics from a controller + timer. A structural caller stub with
 * no event surface cannot be combined and is superseded by the
 * timeout signal alone.
 */
function combineWithTimeout(
  caller: { readonly aborted: boolean } | undefined,
  timeoutMs: number,
): CombinedSignal {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { signal: caller, timedOut: () => false, cleanup: () => undefined };
  }
  const platformCaller = isPlatformSignal(caller) ? caller : undefined;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal =
      platformCaller !== undefined && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([platformCaller, timeoutSignal])
        : timeoutSignal;
    // If the caller already aborted, `any` fires immediately and the
    // timeout flag stays false — the abort keeps its meaning. If the
    // caller signal could not be combined (stub), its `aborted` flag
    // still vetoes the timeout classification below.
    return {
      signal,
      timedOut: () => timeoutSignal.aborted && !(caller?.aborted ?? false),
      cleanup: () => undefined,
    };
  }
  if (typeof AbortController === 'undefined') {
    return { signal: caller, timedOut: () => false, cleanup: () => undefined };
  }
  const controller = new AbortController();
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (platformCaller !== undefined) {
    if (platformCaller.aborted) controller.abort();
    else platformCaller.addEventListener('abort', onCallerAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => fired && !(caller?.aborted ?? false),
    cleanup: () => {
      clearTimeout(timer);
      platformCaller?.removeEventListener('abort', onCallerAbort);
    },
  };
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const fetchImpl = config.fetch ?? defaultFetch();

  async function requestWithMeta(
    operation: OperationId,
    options: UntypedOptions = {},
  ): Promise<ApiResponseMeta<unknown>> {
    const route = OPERATION_ROUTES[operation];
    const url = buildUrl(config.baseUrl, route.path, options);

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...config.headers,
    };
    const accessToken = await config.getAccessToken?.();
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (UNSAFE_METHODS.has(route.method)) {
      const csrfToken = await config.getCsrfToken?.();
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    }
    // Per-call headers win by name, including over the defaults above: a
    // caller passing an explicit Authorization is doing so on purpose.
    Object.assign(headers, options.headers);

    const hasBody = options.body !== undefined;
    if (hasBody && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }

    const combined = combineWithTimeout(options.signal, config.timeoutMs ?? DEFAULT_API_TIMEOUT_MS);
    let response: ApiFetchResponse;
    let text: string;
    try {
      response = await fetchImpl(url, {
        method: route.method,
        headers,
        body: hasBody ? JSON.stringify(options.body) : undefined,
        credentials: options.credentials ?? config.credentials,
        signal: combined.signal,
      });
      // The deadline covers the body read too: headers arriving is
      // not the answer arriving.
      text = await response.text();
    } catch (error) {
      // A caller abort rethrows untouched; the client's own timeout
      // (TimeoutError from AbortSignal.timeout, AbortError from the
      // fallback controller) is a transport failure like any other.
      // Name-based, not `instanceof Error`: browsers reject aborts
      // with a DOMException, which is not an Error there.
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { name?: unknown }).name === 'AbortError' &&
        !combined.timedOut()
      ) {
        throw error;
      }
      throw new ApiClientError({
        status: 0,
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.INTERNAL_ERROR',
        cause: error,
      });
    } finally {
      combined.cleanup();
    }
    let body: unknown;
    if (text !== '') {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        // The contract is JSON or empty. A non-JSON body is drift (a proxy
        // error page, a misrouted request); surface it as a failure with
        // the raw text preserved instead of handing callers a string typed
        // as the operation's response.
        throw new ApiClientError({
          status: response.status,
          code: 'INTERNAL_ERROR',
          messageKey: 'errors.INTERNAL_ERROR',
          requestId: response.headers.get('x-request-id'),
          retryAfterSeconds: parseRetryAfter(response),
          body: text,
        });
      }
    }

    if (response.status === 304) {
      // Revalidation answer (ADR 0022): no body, the caller's copy
      // stands. Only requestWithMeta resolves it; request() below
      // re-raises it as the error it always was.
      return { status: 304, headers: response.headers, body: null, notModified: true };
    }
    if (response.status < 200 || response.status >= 300) {
      throw toApiClientError(response, body);
    }
    return {
      status: response.status,
      headers: response.headers,
      // Undefined for a bodyless 2xx (204); null only on 304 above.
      body,
      notModified: false,
    };
  }

  async function request(operation: OperationId, options: UntypedOptions = {}): Promise<unknown> {
    const meta = await requestWithMeta(operation, options);
    if (meta.notModified) {
      throw new ApiClientError({
        status: 304,
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.INTERNAL_ERROR',
        requestId: meta.headers.get('x-request-id'),
      });
    }
    return meta.body;
  }

  const operations = Object.fromEntries(
    (Object.keys(OPERATION_ROUTES) as OperationId[]).map((operation) => [
      operation,
      (options?: UntypedOptions) => request(operation, options),
    ]),
  ) as unknown as ApiOperations;

  return {
    request: request as ApiClient['request'],
    requestWithMeta: requestWithMeta as ApiClient['requestWithMeta'],
    operations,
  };
}
