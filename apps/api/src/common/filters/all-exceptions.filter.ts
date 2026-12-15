import {
  type ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import {
  API_ERROR_STATUS,
  type ApiErrorBody,
  type ErrorCode,
  type ValidationFieldError,
} from '@etarkari/shared/constants';
import type { Request, Response } from 'express';
import { AppError } from '../errors/app-error.js';
import type { ErrorContext, ErrorReporter } from '../../observability/error-reporter.js';
import { resolveRequestId } from '../middleware/request-id.middleware.js';
import { isDbUnavailableError, isPgError, mapDbError } from '../../db/db-error-mapper.js';

/**
 * Every error leaves the API in ONE shape:
 *
 *   { statusCode, code, messageKey, params?, requestId }
 *
 * and the status code always comes from `API_ERROR_STATUS[code]`, never from a
 * literal at the call site. A client that switches on `code` and a client that
 * switches on `statusCode` must never be able to disagree.
 *
 * Nothing here serializes a stack trace, an exception message or a SQL string.
 * The full detail goes to the log with the request id, which is the only link
 * between what the customer saw and what actually happened.
 *
 * Server-side failures (5xx, DB errors, unhandled throws) are also
 * captured to the error reporter (T11.07, Sentry when a DSN is
 * configured) with request id/method/path/code only — never body,
 * headers or query string; the reporter scrubs again regardless.
 * Client mistakes (4xx) are not reported: they are the caller's
 * bug, and reporting them would drown the real signal.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  constructor(private readonly reporter?: ErrorReporter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<
      Request & { requestId?: string; id?: string; method?: string; url?: string }
    >();
    const requestId = resolveRequestId(request);
    // Path only in logs/reports: the query string can carry a
    // signed capability (the logger serializer's rule, T6.02).
    const path = (request.url ?? '-').split('?')[0];
    const where = `${request.method ?? '-'} ${path}`;

    const { code, params } = this.normalize(
      exception,
      {
        requestId,
        method: request.method,
        path,
      },
      where,
    );
    const body: ApiErrorBody = {
      statusCode: API_ERROR_STATUS[code],
      code,
      messageKey: `errors.${code}`,
      ...(params ? { params } : {}),
      requestId,
    };

    // The response may already have been started (a streaming endpoint that
    // failed mid-write); setting a status then throws from Express itself.
    if (response.headersSent) {
      this.logger.error(`Error after headers were sent at ${where}`, undefined, { requestId });
      response.end();
      return;
    }

    // A rate-limited client needs the retry time in the header as well as the
    // body: `Retry-After` is what an HTTP client, a proxy and a browser's fetch
    // retry logic actually read, and none of them parse our JSON. Both come from
    // the same `params.retryAfterSeconds`, so they cannot disagree.
    if (body.code === 'SERVICE_UNAVAILABLE' || body.code === 'DB_TIMEOUT') {
      // Retryable by contract: tell clients/proxies when to come back.
      response.setHeader('Retry-After', '5');
    }
    if (body.code === 'RATE_LIMITED') {
      const retryAfter = readRetryAfter(body.params);
      if (retryAfter !== null) response.setHeader('Retry-After', String(retryAfter));
    }

    response.status(body.statusCode).json(body);
  }

  /** Turns anything thrown into a code and optional params, logging detail. */
  private normalize(
    exception: unknown,
    context: ErrorContext,
    where: string,
  ): { code: ErrorCode; params?: ApiErrorBody['params'] } {
    const requestId = context.requestId;
    if (exception instanceof AppError) {
      // Already a code. Log the message at a level that matches the severity:
      // a 4xx is the client's mistake and does not deserve an error line.
      if (exception.statusCode >= 500) {
        this.logger.error(`${exception.code} at ${where}: ${exception.message}`, undefined, {
          requestId,
        });
        this.reporter?.captureException(exception, {
          ...context,
          statusCode: exception.statusCode,
          code: exception.code,
        });
      }
      return { code: exception.code, params: exception.params };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = httpStatusToCode(status);
      const payload = exception.getResponse();
      // Nest's own exceptions (route not found, body parser failures) carry a
      // `message` that is safe to forward as a *param*, not as the whole body:
      // it is framework text, not user input.
      const detail =
        typeof payload === 'object' && payload !== null && 'message' in payload
          ? (payload as { message: unknown }).message
          : undefined;
      const message = Array.isArray(detail)
        ? detail.map(String).join('; ')
        : typeof detail === 'string'
          ? detail
          : undefined;

      if (status >= 500) {
        this.logger.error(`HttpException ${status} at ${where}: ${message ?? ''}`, undefined, {
          requestId,
        });
        this.reporter?.captureException(exception, { ...context, statusCode: status, code });
      }
      return { code, params: message ? { detail: message } : undefined };
    }

    if (isPgError(exception) || isDbUnavailableError(exception)) {
      const mapped = mapDbError(exception);
      this.logger.error(`DB error ${mapped.code} at ${where}: ${mapped.detail}`, undefined, {
        requestId,
      });
      this.reporter?.captureException(exception, {
        ...context,
        statusCode: API_ERROR_STATUS[mapped.code],
        code: mapped.code,
      });
      return {
        code: mapped.code,
        ...(mapped.code === 'SERVICE_UNAVAILABLE' || mapped.code === 'DB_TIMEOUT'
          ? { params: { retryAfterSeconds: 5 } }
          : {}),
      };
    }

    // A ZodError that escaped a pipe: same shape as a validation failure, so a
    // caller that forgot to use the pipe still gets a usable error.
    if (isZodError(exception)) {
      const fields: ValidationFieldError[] = exception.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : '(body)',
        rule: String(issue.code),
      }));
      return { code: 'VALIDATION_ERROR', params: { fields } };
    }

    const detail =
      exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
    this.logger.error(`Unhandled error at ${where}: ${detail}`, undefined, { requestId });
    this.reporter?.captureException(exception, {
      ...context,
      statusCode: API_ERROR_STATUS.INTERNAL_ERROR,
      code: 'INTERNAL_ERROR',
    });
    return { code: 'INTERNAL_ERROR' };
  }
}

/**
 * Extracts a usable `Retry-After` value from `params`.
 *
 * The value arrives from an `AppError` this codebase builds, but it is still
 * checked: a non-numeric or negative value in a header is an invalid response
 * that some clients reject outright, and a zero would tell the client to retry
 * immediately against a limit that has not reset.
 */
function readRetryAfter(params: ApiErrorBody['params']): number | null {
  const raw = params?.retryAfterSeconds;
  const seconds = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.ceil(seconds);
}

/** True for a Zod v4 error, detected structurally so zod is not a hard import. */
function isZodError(
  value: unknown,
): value is { issues: Array<{ path: PropertyKey[]; code: string }> } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'issues' in value &&
    Array.isArray((value as { issues: unknown }).issues)
  );
}

/**
 * Maps a framework status to a code. The status is then taken from
 * `API_ERROR_STATUS[code]` like everywhere else, so a 400 from the body parser
 * becomes 422 VALIDATION_ERROR rather than leaking a second status convention.
 */
function httpStatusToCode(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return 'VALIDATION_ERROR';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.NOT_IMPLEMENTED:
      return 'NOT_IMPLEMENTED';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR';
  }
}
