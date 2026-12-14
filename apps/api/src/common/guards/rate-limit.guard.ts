import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { AppError } from '../errors/app-error.js';
import { clientIp, ipForKey } from '../util/ip.js';
import {
  RATE_LIMIT_METADATA,
  SKIP_RATE_LIMIT_METADATA,
  type RateLimitOptions,
} from '../decorators/rate-limit.decorator.js';
import {
  // Value import: `RateLimiterService` is a constructor parameter and Nest reads
  // its type from decorator metadata, so a type-only import would erase it.
  RateLimiterService,
  type RateLimitResult,
  type RateLimitRule,
} from '../../cache/rate-limiter.service.js';

/** What an auth guard attaches to the request. Absent on public routes. */
interface AuthenticatedRequest extends Request {
  user?: { id?: string | number };
}

/**
 * Enforces a route's own `@RateLimit`.
 *
 * The **global** coarse limit is not here: it runs as Express middleware, ahead
 * of the router, because a guard never executes for a request whose path does
 * not match a route. Measured during this task: 130 requests to an unknown path
 * were all answered 404 and never limited. Moving the coarse limit in front of
 * the router closed that bypass; this guard covers the narrower, per-route
 * limits, which need route metadata and — for `user` and `phone` keys — the
 * resolved identity and the parsed body.
 *
 * The response carries `RateLimit-*` so a well-behaved client can back off
 * before it is blocked, and `Retry-After` only on a 429.
 *
 * `429` is thrown as an `AppError` so it travels through the same exception
 * filter as every other error and the client sees the standard envelope. The
 * filter cannot know this endpoint's window, so `Retry-After` is set here before
 * throwing.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const routeLimit = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_METADATA,
      [context.getHandler(), context.getClass()],
    );
    // No decorator: the global middleware is the only limit, and it has already
    // run. Nothing to do.
    if (!routeLimit) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();

    const key = this.routeKey(routeLimit, request);
    // A route limit that cannot be keyed (no user, no phone in the body) is not
    // silently skipped with a crash: the request proceeds and is still bounded
    // by the global limiter. The alternative — throwing here — would turn a
    // missing field into a 500 instead of the 401/422 the endpoint returns.
    if (key === null) return true;

    // `route:{bucket}:` scope: a route limit and the global limit count
    // the same IP independently (without it a 2-per-minute endpoint
    // would exhaust the global 120-per-minute allowance in two
    // requests), and different rules count independently of each other
    // while routes sharing one rule share its bucket deliberately
    // (see `RateLimitOptions.bucket`).
    const result = await this.limiter.hit(`route:${routeLimit.bucket}:${key}`, toRule(routeLimit));

    this.setHeaders(response, result);

    if (!result.allowed) {
      response.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new AppError('RATE_LIMITED', {
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }

    return true;
  }

  /**
   * Builds the cache key for the route's own limit.
   *
   * `identifier` is hashed before use: the key ends up in Redis, and a raw phone
   * number there would turn the cache into a plaintext record of who attempted
   * a login.
   */
  private routeKey(limit: RateLimitOptions, request: AuthenticatedRequest): string | null {
    switch (limit.key) {
      case 'ip':
        return `ip:${ipForKey(clientIp(request))}`;
      case 'user': {
        const id = request.user?.id;
        return id === undefined ? null : `user:${String(id)}`;
      }
      case 'phone': {
        const phone = readString(request.body, 'phone');
        return phone ? `phone:${phone}` : null;
      }
      case 'identifier': {
        const identifier =
          readString(request.body, 'identifier') ?? readString(request.body, 'phone');
        if (!identifier) return null;
        const digest = createHash('sha256').update(identifier).digest('hex').slice(0, 32);
        return `id:${digest}`;
      }
      default:
        return null;
    }
  }

  /**
   * Publishes the standard rate-limit headers.
   *
   * `RateLimit-Reset` is seconds-until-reset, not a timestamp: the draft
   * standard settled on a delta, and a timestamp would be wrong behind a cache.
   */
  private setHeaders(response: Response, result: RateLimitResult): void {
    response.setHeader('RateLimit-Limit', String(result.limit));
    response.setHeader('RateLimit-Remaining', String(result.remaining));
    response.setHeader('RateLimit-Reset', String(result.retryAfterSeconds));
  }
}

/** A `@RateLimit` decorator's numbers, shaped for the limiter. */
function toRule(options: RateLimitOptions): RateLimitRule {
  return {
    limit: options.limit,
    windowSeconds: options.windowSeconds,
    failClosed: options.failClosed,
  };
}

/** Reads a non-empty string field from an unvalidated body. */
function readString(body: unknown, field: string): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as Record<string, unknown>)[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
