import {
  API_ERROR_STATUS,
  type ApiErrorBody,
  type ErrorCode,
  type ValidationFieldError,
} from '@etarkari/shared/constants';

/** Values that can be interpolated into a client-rendered message. */
export type ErrorParams = Record<string, string | number | ValidationFieldError[]>;

/**
 * Application error carrying a stable error CODE (never display text).
 * The client renders the message from its own dictionary (Playbook 2.2).
 *
 * `statusCode` is derived from the shared `API_ERROR_STATUS` map and is not a
 * constructor argument. That is deliberate: a call site that could choose its
 * own status would eventually disagree with the map the clients read, and
 * `VALIDATION_ERROR` would appear as 400 in one place and 422 in another.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly params?: ErrorParams;
  /** The underlying error, kept for the log. Never serialized to the client. */
  override readonly cause?: unknown;

  constructor(
    code: ErrorCode,
    params?: ErrorParams,
    options?: { message?: string; cause?: unknown },
  ) {
    super(options?.message ?? code);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.params = params;
    this.cause = options?.cause;
  }

  toBody(requestId: string): ApiErrorBody {
    return {
      statusCode: this.statusCode,
      code: this.code,
      messageKey: `errors.${this.code}`,
      ...(this.params ? { params: this.params } : {}),
      requestId,
    };
  }
}

/** Convenience constructors for the generic cases. */
export const Errors = {
  validation: (fields?: ValidationFieldError[]) =>
    new AppError('VALIDATION_ERROR', fields && fields.length > 0 ? { fields } : undefined),
  unauthorized: () => new AppError('UNAUTHORIZED'),
  forbidden: () => new AppError('FORBIDDEN'),
  notFound: (entity?: string) => new AppError('NOT_FOUND', entity ? { entity } : undefined),
  internal: (message?: string, cause?: unknown) =>
    new AppError('INTERNAL_ERROR', undefined, { message, cause }),
  /**
   * A feature that exists in the interface but has no implementation yet.
   *
   * The message is for the log only: `INTERNAL_ERROR` and `NOT_IMPLEMENTED`
   * both render a generic sentence to the client, because telling a caller
   * "this endpoint is unimplemented" names an internal state they cannot act on.
   */
  notImplemented: (message: string) => new AppError('NOT_IMPLEMENTED', undefined, { message }),
  /**
   * Too many requests in the current window.
   *
   * `retryAfterSeconds` travels in `params` so the exception filter can set the
   * `Retry-After` header from the same value the body reports. A client that
   * reads one and not the other would retry at the wrong time.
   */
  rateLimited: (retryAfterSeconds: number) => new AppError('RATE_LIMITED', { retryAfterSeconds }),
  /**
   * The one answer to every failed code check.
   *
   * Wrong, expired, exhausted, already consumed and never issued all return
   * this, because telling them apart is an oracle. The reason stays in the log.
   */
  otpInvalid: () => new AppError('OTP_INVALID'),
};
