import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Request id handling.
 *
 * `nestjs-pino` already generates an id per request (`genReqId` in
 * `logger.config.ts`) and writes it to the `X-Request-Id` response header, so
 * the middleware is not what makes ids work in production. It exists because the
 * filter must be able to resolve an id from a request that did not pass through
 * pino: a Nest test app, a unit test, or a filter that runs before the logger's
 * middleware. Without it the error body would say `"requestId": "unknown"` and
 * the customer's screenshot could not be matched to a log line.
 */

/** The pattern an inbound id must match before it is echoed or logged. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/** True when an inbound `X-Request-Id` is safe to trust and echo. */
export function isSafeRequestId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_REQUEST_ID.test(value);
}

/** Reads whatever id the stack has already assigned to this request. */
export function resolveRequestId(request: {
  requestId?: unknown;
  id?: unknown;
  headers?: Record<string, unknown>;
}): string {
  if (typeof request.requestId === 'string' && request.requestId) return request.requestId;
  if (typeof request.id === 'string' && request.id) return request.id;

  // The header is only trusted when it is already known to be safe: a caller
  // can send anything here, and this value is echoed into a response.
  const inbound = request.headers?.['x-request-id'];
  if (isSafeRequestId(inbound)) return inbound;

  return randomUUID();
}

/**
 * Assigns a request id and echoes it. Kept for routes that are mounted before
 * the logger's middleware, and for anything that constructs the app without
 * `nestjs-pino`.
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const id = resolveRequestId(req as unknown as Parameters<typeof resolveRequestId>[0]);
  (req as Request & { requestId: string }).requestId = id;
  res.setHeader('x-request-id', id);
  next();
}
