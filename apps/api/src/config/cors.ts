import type { NextFunction, Request, Response } from 'express';

/**
 * CORS policy for the API.
 *
 * Two client groups reach this API and must not be treated the same way:
 *
 *   - **The console** (admin and store dashboards) authenticates with cookies,
 *     so it needs `Access-Control-Allow-Credentials: true`. A credentialled
 *     response must name its origin exactly; `*` is invalid there and browsers
 *     refuse it.
 *   - **The web store and the mobile app** use bearer tokens. Credentials must be
 *     off for them: `Allow-Credentials: true` would let any page on that origin
 *     read a cookie-authenticated response, which is the difference between a
 *     token that leaks only if the page is compromised and a session cookie that
 *     any script on the origin can ride.
 *
 * The `cors` package cannot express this: `credentials` is a single boolean for
 * the whole app, and its `origin` callback only decides about the origin. So the
 * headers are written here, where the two decisions can be kept together and
 * tested. It is a small, complete implementation of the parts of the CORS
 * protocol an API needs.
 */
export interface CorsPolicy {
  /** Origins allowed to make cross-origin requests at all. */
  origins: string[];
  /** The subset that may also send and read cookies (console + web store). */
  credentialledOrigins: string[];
}

/** Headers a browser may send. Anything else fails the preflight. */
const ALLOWED_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'x-request-id',
  'x-csrf-token',
  'idempotency-key',
  'accept-language',
];

/** Headers a browser script may read from the response. */
const EXPOSED_RESPONSE_HEADERS = [
  'x-request-id',
  'retry-after',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
];

const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'];

/** How long a browser may cache the preflight result, in seconds. */
const PREFLIGHT_MAX_AGE = 600;

/**
 * Builds the middleware.
 *
 * A denied origin is **not** an error: the request continues with no CORS
 * headers, the browser blocks the response, and the server logs nothing. Turning
 * it into a 403 would fill the error log with noise from a normal browser
 * behaviour, and would tell a prober which origins are configured.
 */
export function corsMiddleware(policy: CorsPolicy) {
  const allowed = new Set(policy.origins);
  const credentialled = new Set(policy.credentialledOrigins);

  return function handleCors(request: Request, response: Response, next: NextFunction): void {
    const origin = request.headers.origin;

    // Same-origin request, a server-to-server call, or a mobile client: there is
    // no Origin header and nothing to negotiate.
    if (!origin) return next();

    if (!allowed.has(origin)) return next();

    // `Vary: Origin` on every response, even a non-CORS one, so a shared cache
    // cannot serve a response carrying one origin's CORS headers to another.
    appendVary(response, 'Origin');

    response.setHeader('Access-Control-Allow-Origin', origin);

    if (credentialled.has(origin)) {
      response.setHeader('Access-Control-Allow-Credentials', 'true');
    }

    if (request.method === 'OPTIONS' && request.headers['access-control-request-method']) {
      response.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS.join(', '));
      // Reflect only the requested headers that are actually allowed. Echoing the
      // request's list unchecked would let a browser pre-authorise a header the
      // server never agreed to read.
      const requested = (request.headers['access-control-request-headers'] ?? '')
        .split(',')
        .map((header) => header.trim().toLowerCase())
        .filter(Boolean);
      const permitted = requested.filter((header) => ALLOWED_REQUEST_HEADERS.includes(header));
      if (permitted.length > 0) {
        response.setHeader('Access-Control-Allow-Headers', permitted.join(', '));
      }
      response.setHeader('Access-Control-Expose-Headers', EXPOSED_RESPONSE_HEADERS.join(', '));
      response.setHeader('Access-Control-Max-Age', String(PREFLIGHT_MAX_AGE));
      // A preflight has no body and its result is defined by the headers alone.
      response.status(204).end();
      return;
    }

    response.setHeader('Access-Control-Expose-Headers', EXPOSED_RESPONSE_HEADERS.join(', '));
    next();
  };
}

/** Adds a value to `Vary` without dropping the ones already there. */
function appendVary(response: Response, value: string): void {
  const existing = response.getHeader('Vary');
  if (existing === undefined) {
    response.setHeader('Vary', value);
    return;
  }
  const current = String(existing);
  const parts = current.split(',').map((part) => part.trim().toLowerCase());
  if (!parts.includes(value.toLowerCase())) {
    response.setHeader('Vary', `${current}, ${value}`);
  }
}
