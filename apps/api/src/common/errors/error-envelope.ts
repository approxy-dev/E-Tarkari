import { API_ERROR_STATUS, type ApiErrorBody, type ErrorCode } from '@etarkari/shared/constants';

/** Values that can be interpolated into a client-rendered message. */
export type ErrorParams = ApiErrorBody['params'];

/**
 * Builds the one error envelope.
 *
 * Shared by the exception filter and by the global rate-limit middleware, which
 * runs before Nest's router and therefore cannot throw an `AppError` that the
 * filter would see: an Express middleware error goes to Express's own error
 * handler, not to a Nest exception filter. Both paths must produce the same
 * body, so they build it in the same place — a client that switches on `code`
 * cannot be expected to cope with two shapes.
 */
export function errorBody(code: ErrorCode, requestId: string, params?: ErrorParams): ApiErrorBody {
  return {
    statusCode: API_ERROR_STATUS[code],
    code,
    messageKey: `errors.${code}`,
    ...(params ? { params } : {}),
    requestId,
  };
}
