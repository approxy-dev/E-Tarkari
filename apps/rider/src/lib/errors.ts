import { ApiClientError } from '@etarkari/shared/api-types';
import { isErrorCode, type ErrorCode, type ValidationFieldError } from '@etarkari/shared/constants';
import { createTranslator, translateError, type Language } from '@etarkari/shared/i18n';

/**
 * Error-envelope → user-visible text (T10.01), the mobile half of
 * the "errors are codes, not prose" rule, following the web store
 * (T8.01) and console (T9.01/T9.09) funnels so all three apps render
 * `errors.<CODE>` the same way:
 *   - an {@link ApiClientError} (or raw envelope-shaped object)
 *     renders `errors.<CODE>` in the active language with params;
 *   - transport failure (`status: 0`) renders `common.networkError`;
 *   - anything else renders generic `errors.INTERNAL_ERROR` — raw
 *     exception text never reaches the screen;
 *   - validation `params.fields` and `requestId` are preserved for
 *     field-level rendering and the support reference.
 */

export type ApiErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'validation'
  | 'rateLimited'
  | 'server'
  | 'network'
  | 'unknown';

export function classifyErrorKind(status: number | null, code: ErrorCode): ApiErrorKind {
  if (status === 0) return 'network';
  if (status !== null) {
    if (status === 401) return 'unauthorized';
    if (status === 403) return 'forbidden';
    if (status === 404) return 'notFound';
    if (status === 409) return 'conflict';
    if (status === 422 || status === 400) return 'validation';
    if (status === 429) return 'rateLimited';
    if (status >= 500) return 'server';
    return 'unknown';
  }
  switch (code) {
    case 'UNAUTHORIZED':
    case 'REFRESH_INVALID':
    case 'REFRESH_REUSED':
      return 'unauthorized';
    case 'FORBIDDEN':
    case 'CSRF_INVALID':
      return 'forbidden';
    case 'NOT_FOUND':
    case 'RELATED_RECORD_NOT_FOUND':
      return 'notFound';
    case 'VALIDATION_ERROR':
      return 'validation';
    case 'RATE_LIMITED':
    case 'OTP_LOCKED':
      return 'rateLimited';
    case 'INTERNAL_ERROR':
    case 'DB_TIMEOUT':
    case 'MAINTENANCE_MODE':
      return 'server';
    default:
      return 'unknown';
  }
}

/** Whether re-issuing the same request can plausibly succeed unchanged. */
export function isRetryableKind(kind: ApiErrorKind): boolean {
  return kind === 'network' || kind === 'server' || kind === 'rateLimited' || kind === 'unknown';
}

export interface RenderedApiError {
  code: ErrorCode;
  message: string;
  status: number | null;
  kind: ApiErrorKind;
  retryable: boolean;
  retryAfterSeconds: number | null;
  requestId: string | null;
  fields: ValidationFieldError[];
}

interface EnvelopeLike {
  code: ErrorCode;
  status: number | null;
  params?: Record<string, unknown>;
  requestId: string | null;
  retryAfterSeconds: number | null;
}

function asEnvelope(error: unknown): EnvelopeLike | null {
  if (error instanceof ApiClientError) {
    return {
      code: error.code,
      status: error.status,
      params: error.params as Record<string, unknown> | undefined,
      requestId: error.requestId,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  if (typeof error === 'object' && error !== null) {
    const candidate = error as Record<string, unknown>;
    if (isErrorCode(candidate.code) && typeof candidate.messageKey === 'string') {
      return {
        code: candidate.code,
        status: typeof candidate.statusCode === 'number' ? candidate.statusCode : null,
        params:
          typeof candidate.params === 'object' && candidate.params !== null
            ? (candidate.params as Record<string, unknown>)
            : undefined,
        requestId: typeof candidate.requestId === 'string' ? candidate.requestId : null,
        retryAfterSeconds: null,
      };
    }
  }
  return null;
}

function validationFields(params: Record<string, unknown> | undefined): ValidationFieldError[] {
  const fields = params?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter(
    (field): field is ValidationFieldError =>
      typeof field === 'object' &&
      field !== null &&
      typeof (field as Record<string, unknown>).field === 'string' &&
      typeof (field as Record<string, unknown>).rule === 'string',
  );
}

export function renderApiError(error: unknown, language: Language): RenderedApiError {
  // A server action blocked before sending because the app is
  // declared offline (offline.ts serverActionBlocked): clean
  // bilingual copy, nothing was sent, retry after reconnect.
  if (error instanceof Error && error.message === 'offline-action') {
    return {
      code: 'INTERNAL_ERROR',
      message: createTranslator(language)('mobile.offlineActionBlocked'),
      status: 0,
      kind: 'network',
      retryable: true,
      retryAfterSeconds: null,
      requestId: null,
      fields: [],
    };
  }
  const envelope = asEnvelope(error);
  if (envelope === null) {
    return {
      code: 'INTERNAL_ERROR',
      message: translateError('INTERNAL_ERROR', language),
      status: null,
      kind: 'unknown',
      retryable: true,
      retryAfterSeconds: null,
      requestId: null,
      fields: [],
    };
  }
  const message =
    envelope.status === 0
      ? createTranslator(language)('common.networkError')
      : translateError(envelope.code, language, envelope.params);
  const kind = classifyErrorKind(envelope.status, envelope.code);
  return {
    code: envelope.code,
    message,
    status: envelope.status,
    kind,
    retryable: isRetryableKind(kind),
    retryAfterSeconds: envelope.retryAfterSeconds,
    requestId: envelope.requestId,
    fields: validationFields(envelope.params),
  };
}
