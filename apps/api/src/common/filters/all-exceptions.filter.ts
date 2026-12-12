import {
  type ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@etarkari/shared/constants';
import type { Request, Response } from 'express';
import { AppError } from '../errors/app-error.js';
import { mapDbError } from '../../db/db-error-mapper.js';

/**
 * Every error leaves the API in ONE shape:
 *   { statusCode, code, messageKey, params?, requestId }
 * Unknown errors are logged with full detail and returned as INTERNAL_ERROR.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { requestId?: string; id?: string }>();
    const requestId = request.requestId ?? request.id ?? 'unknown';

    let body: ApiErrorBody;

    if (exception instanceof AppError) {
      body = exception.toBody(requestId);
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = httpStatusToCode(status);
      const payload = exception.getResponse();
      body = {
        statusCode: status,
        code,
        messageKey: `errors.${code}`,
        ...(typeof payload === 'object' && payload && 'message' in payload
          ? { params: { detail: String((payload as { message: unknown }).message) } }
          : {}),
        requestId,
      };
    } else if (looksLikePgError(exception)) {
      const mapped = mapDbError(exception);
      this.logger.error(`DB error mapped to ${mapped.code}: ${mapped.detail}`, undefined, {
        requestId,
      });
      body = {
        statusCode: statusFor(mapped.code),
        code: mapped.code,
        messageKey: `errors.${mapped.code}`,
        requestId,
      };
    } else {
      const detail = exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`Unhandled error: ${detail}`, undefined, { requestId });
      body = {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.INTERNAL_ERROR',
        requestId,
      };
    }

    response.status(body.statusCode).json(body);
  }
}

function looksLikePgError(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof (value as { code: unknown }).code === 'string' &&
    /^[0-9A-Z]{5}$/.test((value as { code: string }).code)
  );
}

function httpStatusToCode(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.UNPROCESSABLE_ENTITY:
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    default:
      return 'INTERNAL_ERROR';
  }
}

function statusFor(code: ErrorCode): number {
  return code === 'INTERNAL_ERROR' ? HttpStatus.INTERNAL_SERVER_ERROR : HttpStatus.CONFLICT;
}
