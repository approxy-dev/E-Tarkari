import { createHash } from 'node:crypto';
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
 * process.
 *
 * ## Route-class buckets (overnight fix 5)
 *
 * The old single 120/min/IP bucket locked out everyone behind one
 * Nepal carrier CGNAT / office / campus NAT — a store console plus
 * its customers shared one allowance, login included. Now the IP
 * budget splits by route class (`auth` tight, `read` CGNAT-sized,
 * `write` in between), so browsing cannot spend the login budget
 * and a NAT crowd of shoppers fits. Authenticated traffic
 * additionally keys on a hash of the bearer token: one account has
 * its own ceiling wherever it connects from, and cannot hide inside
 * the NAT aggregate. The token is hashed, never stored raw; a
 * forged token gets its own bucket but still spends the IP class
 * budget and faces the verified per-route user limits in the guard.
 *
 * The narrower per-route limits stay on the guard (`@RateLimit`), because they
 * need the route's metadata and — for `user` and `phone` keys — the parsed body
 * and the resolved identity — all of which only exist inside Nest.
 *
 * Fail-open is deliberate and matches the limiter service: an unavailable cache
 * must not make the API unavailable. Credential/SMS-cost paths fail
 * closed in their own limiters (OTP, console login, TOTP).
 */

export interface GlobalRateLimits {
  auth: { limit: number; windowSeconds: number };
  read: { limit: number; windowSeconds: number };
  write: { limit: number; windowSeconds: number };
  authenticated: { limit: number; windowSeconds: number };
}

export type GlobalRateLimitClass = 'auth' | 'read' | 'write';

/** Which coarse bucket a request spends. Pure; unit-tested. */
export function classifyGlobalRateLimit(method: string, path: string): GlobalRateLimitClass {
  if (/(^|\/)(auth|login|otp|refresh|password)(\/|$)/.test(path)) return 'auth';
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return 'read';
  return 'write';
}

export function globalRateLimitMiddleware(
  limiter: RateLimiterService,
  limits: number | GlobalRateLimits,
  options: { exemptPaths?: string[] } = {},
) {
  const exempt = new Set(options.exemptPaths ?? []);
  const resolved: GlobalRateLimits =
    typeof limits === 'number'
      ? {
          auth: { limit: limits, windowSeconds: 60 },
          read: { limit: limits, windowSeconds: 60 },
          write: { limit: limits, windowSeconds: 60 },
          authenticated: { limit: limits, windowSeconds: 60 },
        }
      : limits;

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
    void enforce(limiter, resolved, request, response).then(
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

/** Records the hits and answers 429 itself, or returns true to continue. */
async function enforce(
  limiter: RateLimiterService,
  limits: GlobalRateLimits,
  request: Request,
  response: Response,
): Promise<boolean> {
  const rateClass = classifyGlobalRateLimit(request.method ?? 'GET', request.path);
  const rule = limits[rateClass];
  const result = await limiter.hit(`global:${rateClass}:ip:${ipForKey(clientIp(request))}`, rule);

  // Authenticated traffic also spends its own per-token bucket.
  let tokenResult = null;
  const authorization = request.headers?.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    const digest = createHash('sha256').update(authorization).digest('hex').slice(0, 32);
    tokenResult = await limiter.hit(`global:authn:token:${digest}`, limits.authenticated);
  }

  const binding = tokenResult !== null && !tokenResult.allowed ? tokenResult : result;
  response.setHeader('RateLimit-Limit', String(binding.limit));
  response.setHeader('RateLimit-Remaining', String(binding.remaining));
  response.setHeader('RateLimit-Reset', String(binding.retryAfterSeconds));

  if (result.allowed && (tokenResult === null || tokenResult.allowed)) return true;

  // Set before the body: a blocked client needs to know when to retry, and the
  // header is the only standard place to say it.
  response.setHeader('Retry-After', String(binding.retryAfterSeconds));
  const requestId = resolveRequestId(request as Parameters<typeof resolveRequestId>[0]);
  const body = errorBody('RATE_LIMITED', requestId, {
    retryAfterSeconds: binding.retryAfterSeconds,
  });
  response.status(body.statusCode).json(body);
  return false;
}
