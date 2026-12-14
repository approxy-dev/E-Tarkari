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
 */
export interface RenderedApiError {
  code: ErrorCode;
  message: string;
  status: number | null;
  requestId: string | null;
  fields: ValidationFieldError[];
}

interface EnvelopeLike {
  code: ErrorCode;
  status: number | null;
  params?: Record<string, unknown>;
  requestId: string | null;
}

function asEnvelope(error: unknown): EnvelopeLike | null {
  if (error instanceof ApiClientError) {
    return {
      code: error.code,
      status: error.status,
      params: error.params as Record<string, unknown> | undefined,
      requestId: error.requestId,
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
      requestId: null,
      fields: [],
    };
  }
  const message =
    envelope.status === 0
      ? translatorFor(locale)('common.networkError')
      : translateError(envelope.code, locale, envelope.params);
  return {
    code: envelope.code,
    message,
    status: envelope.status,
    requestId: envelope.requestId,
    fields: validationFields(envelope.params),
  };
}
