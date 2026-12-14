import { ApiClientError } from '@etarkari/shared/api-types';
import { isErrorCode, type ErrorCode, type ValidationFieldError } from '@etarkari/shared/constants';
import { translateError } from '@etarkari/shared/i18n';
import { translatorFor, type Locale } from './i18n';

/**
 * Error-envelope → user-visible text (T8.01), the rendering half of the
 * "errors are codes, not prose" rule (ROADMAP §3 rule 7).
 *
 * Every failure a page can hit funnels through {@link renderApiError}:
 *   - an {@link ApiClientError} from the typed client (envelope parsed, or
 *     the client's `INTERNAL_ERROR` fallback for non-envelope/transport
 *     failures) renders `errors.<CODE>` in the active locale, interpolating
 *     the envelope `params`;
 *   - a raw envelope-shaped object (e.g. rethrown across a server-action
 *     boundary where the class identity is lost) is recognised structurally;
 *   - anything else renders the generic `errors.INTERNAL_ERROR` string.
 *
 * Two deliberate special cases:
 *   - transport failure (`status: 0`) renders `common.networkError` — "check
 *     your connection" is actionable, "something went wrong" is not — while
 *     keeping `code: 'INTERNAL_ERROR'` for programmatic handling;
 *   - validation failures keep their structured `params.fields` on the
 *     result so forms can attach messages per field (field *names* and rule
 *     names only, never submitted values — the API guarantees that shape).
 *
 * `requestId` is carried through for the "Reference: …" line support asks
 * for; it is never interpolated into the message itself.
 */
export interface RenderedApiError {
  code: ErrorCode;
  /** Localised, user-visible message. */
  message: string;
  /** HTTP status, `0` for transport failure, `null` when unknown. */
  status: number | null;
  requestId: string | null;
  /** Field-level validation detail, when the envelope carried it. */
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
