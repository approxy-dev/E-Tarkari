import { API_ERROR_STATUS, type ApiErrorBody, type ErrorCode } from '@etarkari/shared/constants';

/**
 * Application error carrying a stable error CODE (never display text).
 * The client renders the message from its own dictionary (Playbook 2.2).
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly params?: Record<string, string | number>;

  constructor(code: ErrorCode, params?: Record<string, string | number>, message?: string) {
    super(message ?? code);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.params = params;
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

/** Convenience constructors for the five generic cases. */
export const Errors = {
  validation: (params?: Record<string, string | number>) =>
    new AppError('VALIDATION_ERROR', params),
  unauthorized: () => new AppError('UNAUTHORIZED'),
  forbidden: () => new AppError('FORBIDDEN'),
  notFound: (entity?: string) => new AppError('NOT_FOUND', entity ? { entity } : undefined),
  internal: (message?: string) => new AppError('INTERNAL_ERROR', undefined, message),
};
