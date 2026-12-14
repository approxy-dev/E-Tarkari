import { ApiClientError } from '@etarkari/shared/api-types';
import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import { classifyErrorKind, isRetryableKind, renderApiError, type ApiErrorKind } from './errors';

/**
 * T9.09 error-state classification: every status the console can
 * meet maps to a distinct kind with its own bilingual title/hint,
 * retry is offered only where it can succeed, and raw server text
 * (HTML proxy pages, stacks) never reaches the screen.
 */

function apiError(status: number, code: ApiClientError['code']): ApiClientError {
  return new ApiClientError({
    status,
    code,
    messageKey: `errors.${code}`,
    requestId: 'req-test',
  });
}

describe('classifyErrorKind', () => {
  it('distinguishes 401/403/404/409/422/429/5xx/network', () => {
    expect(classifyErrorKind(401, 'UNAUTHORIZED')).toBe('unauthorized');
    expect(classifyErrorKind(403, 'FORBIDDEN')).toBe('forbidden');
    expect(classifyErrorKind(404, 'NOT_FOUND')).toBe('notFound');
    expect(classifyErrorKind(409, 'SETTLEMENT_CONFLICT')).toBe('conflict');
    expect(classifyErrorKind(422, 'VALIDATION_ERROR')).toBe('validation');
    expect(classifyErrorKind(429, 'RATE_LIMITED')).toBe('rateLimited');
    expect(classifyErrorKind(500, 'INTERNAL_ERROR')).toBe('server');
    expect(classifyErrorKind(503, 'MAINTENANCE_MODE')).toBe('server');
    expect(classifyErrorKind(0, 'INTERNAL_ERROR')).toBe('network');
    expect(classifyErrorKind(418, 'INTERNAL_ERROR')).toBe('unknown');
  });

  it('status wins over code; code classifies when status is missing', () => {
    // Non-envelope proxy 502: code fell back, status is the truth.
    expect(classifyErrorKind(502, 'INTERNAL_ERROR')).toBe('server');
    expect(classifyErrorKind(null, 'REFRESH_REUSED')).toBe('unauthorized');
    expect(classifyErrorKind(null, 'CSRF_INVALID')).toBe('forbidden');
    expect(classifyErrorKind(null, 'VALIDATION_ERROR')).toBe('validation');
    expect(classifyErrorKind(null, 'RATE_LIMITED')).toBe('rateLimited');
  });

  it('retry only where re-issuing can succeed unchanged', () => {
    const retryable: ApiErrorKind[] = ['network', 'server', 'rateLimited', 'unknown'];
    const notRetryable: ApiErrorKind[] = [
      'unauthorized',
      'forbidden',
      'notFound',
      'conflict',
      'validation',
    ];
    for (const kind of retryable) expect(isRetryableKind(kind)).toBe(true);
    for (const kind of notRetryable) expect(isRetryableKind(kind)).toBe(false);
  });
});

describe('renderApiError kinds', () => {
  it('carries kind, retryable and Retry-After through', () => {
    const limited = new ApiClientError({
      status: 429,
      code: 'RATE_LIMITED',
      messageKey: 'errors.RATE_LIMITED',
      requestId: 'req-429',
      retryAfterSeconds: 30,
    });
    const rendered = renderApiError(limited, 'en');
    expect(rendered.kind).toBe('rateLimited');
    expect(rendered.retryable).toBe(true);
    expect(rendered.retryAfterSeconds).toBe(30);

    const forbidden = renderApiError(apiError(403, 'FORBIDDEN'), 'ne');
    expect(forbidden.kind).toBe('forbidden');
    expect(forbidden.retryable).toBe(false);
    expect(forbidden.message).toBe(dictionaries.ne.errors.FORBIDDEN);
  });

  it('a 500 with an HTML body renders the localised server message only', () => {
    const html = new ApiClientError({
      status: 500,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
      requestId: null,
      body: '<html><body>nginx stack trace secret</body></html>',
    });
    const rendered = renderApiError(html, 'en');
    expect(rendered.kind).toBe('server');
    expect(rendered.message).toBe(dictionaries.en.errors.INTERNAL_ERROR);
    expect(rendered.message).not.toContain('nginx');
    expect(rendered.message).not.toContain('<');
  });

  it('transport failure is network; unknown throws are unknown + retryable', () => {
    expect(renderApiError(apiError(0, 'INTERNAL_ERROR'), 'en').kind).toBe('network');
    const unknown = renderApiError(new Error('secret stack'), 'en');
    expect(unknown.kind).toBe('unknown');
    expect(unknown.retryable).toBe(true);
    expect(unknown.message).not.toContain('secret');
  });

  it('every kind has a title and hint in en and ne', () => {
    const kinds: ApiErrorKind[] = [
      'unauthorized',
      'forbidden',
      'notFound',
      'conflict',
      'validation',
      'rateLimited',
      'server',
      'network',
      'unknown',
    ];
    for (const kind of kinds) {
      expect(dictionaries.en.console.states.error[kind].title).toBeTruthy();
      expect(dictionaries.en.console.states.error[kind].hint).toBeTruthy();
      expect(dictionaries.ne.console.states.error[kind].title).toBeTruthy();
      expect(dictionaries.ne.console.states.error[kind].hint).toBeTruthy();
    }
    expect(dictionaries.en.console.states.sessionExpired).toBeTruthy();
    expect(dictionaries.ne.console.states.sessionExpired).toBeTruthy();
    expect(dictionaries.en.console.boundary.title).toBeTruthy();
    expect(dictionaries.ne.console.boundary.notFoundTitle).toBeTruthy();
  });
});
