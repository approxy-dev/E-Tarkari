import type { NextFunction, Request, Response } from 'express';
import { type RateLimiterService } from '../../cache/rate-limiter.service.js';
import { clientIp, ipForKey } from '../util/ip.js';
import { resolveRequestId } from '../middleware/request-id.middleware.js';
import { errorBody } from '../errors/error-envelope.js';

/**
 * The global coarse rate limit, as Express middleware rather than a Nest guard.
 *
 * A guard only runs once a route has matched. Measured: 130 requests to a path
 * that does not exist were all answered `404` and none were limited, because the
 * router had already rejected the request before any guard could run. That is a
 * real bypass — an attacker does not need a valid route to consume capacity, and
 * the cheapest flood is the one against paths that do not exist, which also
 * fills the error log.
 *
 * Mounted ahead of the router, this counts every request that reaches the
 * process, which is what "120 requests per minute per IP" is supposed to mean.
 *
 * The narrower per-route limits stay on the guard (`@RateLimit`), because they
 * need the route's metadata and, for `user` and `phone` keys, the parsed body
 * and the resolved identity — all of which only exist inside Nest.
 *
 * Fail-open is deliberate and matches the limiter service: an unavailable cache
 * must not make the API unavailable. Abuse is still bounded by the endpoints'
 * own database-enforced limits.
 */
export function globalRateLimitMiddleware(
  limiter: RateLimiterService,
  limit: number,
  options: { exemptPaths?: string[] } = {},
) {
  const exempt = new Set(options.exemptPaths ?? []);

  return function handleGlobalRateLimit(
    request: Request,
    response: Response,
    next: NextFunction,
  ): void {
    // Probe endpoints must live outside the limiter: a readiness probe answered
    // with 429 reads as "not ready" and would drain every instance at once,
    // which is the opposite of what a limiter is for.
    if (exempt.has(request.path)) return next();

    // Limiting is asynchronous. A rejection here must reach Nest rather than
    // become an unhandled rejection that terminates the process.
    void enforce(limiter, limit, request, response).then(
      (allowed) => {
        if (allowed) next();
      },
      (error: unknown) => {
        // `next(error)` is Express's error path, and the app installs the Nest
        // filter as its error handler, so the client still gets the envelope.
        next(error);
      },
    );
  };
}

/** Records the hit and answers 429 itself, or returns true to continue. */
async function enforce(
  limiter: RateLimiterService,
  limit: number,
  request: Request,
  response: Response,
): Promise<boolean> {
  const result = await limiter.hit(`global:ip:${ipForKey(clientIp(request))}`, {
    limit,
    windowSeconds: 60,
  });

  response.setHeader('RateLimit-Limit', String(result.limit));
  response.setHeader('RateLimit-Remaining', String(result.remaining));
  response.setHeader('RateLimit-Reset', String(result.retryAfterSeconds));

  if (result.allowed) return true;

  // Set before the body: a blocked client needs to know when to retry, and the
  // header is the only standard place to say it.
  response.setHeader('Retry-After', String(result.retryAfterSeconds));
  const requestId = resolveRequestId(request as Parameters<typeof resolveRequestId>[0]);
  const body = errorBody('RATE_LIMITED', requestId, {
    retryAfterSeconds: result.retryAfterSeconds,
  });
  response.status(body.statusCode).json(body);
  return false;
}
