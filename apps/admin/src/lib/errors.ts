import { ApiClientError } from '@etarkari/shared/api-types';
import { isErrorCode, type ErrorCode, type ValidationFieldError } from '@etarkari/shared/constants';
import { translateError } from '@etarkari/shared/i18n';
import { translatorFor, type Locale } from './i18n';

/**
 * Error-envelope → user-visible text (T9.01), the console half of the
 * "errors are codes, not prose" rule (ROADMAP §3 rule 7), following the
 * web store's funnel (T8.01) so both apps render `errors.<CODE>` the
 * same way:
 *   - an {@link ApiClientError} (or a raw envelope-shaped object) renders
 *     `errors.<CODE>` in the active locale with envelope params;
 *   - transport failure (`status: 0`) renders `common.networkError`;
 *   - anything else renders generic `errors.INTERNAL_ERROR` — raw
 *     exception text never reaches the screen;
 *   - validation `params.fields` are preserved (field + rule names only)
 *     so forms can attach messages per field, and `requestId` is carried
 *     for the support reference line.
 *
 * T9.09 adds the {@link ApiErrorKind} classification the shared error
 * state renders from, so a 401 (session ended), 403 (role), 404
 * (gone), 409 (changed under you), 422 (fix the form), 429 (wait),
 * 5xx (server) and transport failure no longer collapse into one
 * undifferentiated banner, and retry is offered exactly where
 * retrying the same request can plausibly succeed.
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

/**
 * Classifies by status first (the transport truth), falling back to
 * the envelope code when no status survived (a raw envelope object).
 * A non-envelope 5xx (proxy HTML, readiness body) is `server` by
 * status even though its code fell back to `INTERNAL_ERROR`.
 */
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

/**
 * Whether re-issuing the same request can plausibly succeed without
 * the user changing anything: transient transport/server/rate-limit
 * failures and unclassified ones. A 401/403/404/422 will answer the
 * same way until the user logs in, gets access, or fixes input; a
 * 409 needs a reload-and-check first, which the hint says.
 */
export function isRetryableKind(kind: ApiErrorKind): boolean {
  return kind === 'network' || kind === 'server' || kind === 'rateLimited' || kind === 'unknown';
}

export interface RenderedApiError {
  code: ErrorCode;
  message: string;
  status: number | null;
  kind: ApiErrorKind;
  retryable: boolean;
  /** Seconds from `Retry-After` on a 429, when the server sent one. */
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

export function renderApiError(error: unknown, locale: Locale): RenderedApiError {
  const envelope = asEnvelope(error);
  if (envelope === null) {
    return {
      code: 'INTERNAL_ERROR',
      message: translateError('INTERNAL_ERROR', locale),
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
      ? translatorFor(locale)('common.networkError')
      : translateError(envelope.code, locale, envelope.params);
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
