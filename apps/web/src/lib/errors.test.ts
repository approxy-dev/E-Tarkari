import { ApiClientError } from '@etarkari/shared/api-types';
import { describe, expect, it } from 'vitest';
import { renderApiError } from './errors';

describe('renderApiError', () => {
  it('renders errors.<CODE> in the active locale with requestId', () => {
    const error = new ApiClientError({
      status: 409,
      code: 'OUT_OF_STOCK',
      messageKey: 'errors.OUT_OF_STOCK',
      requestId: 'req-123',
    });
    const en = renderApiError(error, 'en');
    expect(en.code).toBe('OUT_OF_STOCK');
    expect(en.status).toBe(409);
    expect(en.requestId).toBe('req-123');
    expect(en.message).not.toContain('OUT_OF_STOCK');
    const ne = renderApiError(error, 'ne');
    expect(ne.message).not.toBe(en.message);
    expect(ne.message).not.toContain('OUT_OF_STOCK');
  });

  it('interpolates envelope params', () => {
    const error = new ApiClientError({
      status: 429,
      code: 'RATE_LIMITED',
      messageKey: 'errors.RATE_LIMITED',
      params: { retryAfterSeconds: 30 },
      requestId: 'req-1',
    });
    // Whatever the exact copy, no unfilled placeholder may survive when the
    // param was supplied (copy without the placeholder also passes).
    expect(renderApiError(error, 'en').message).not.toContain('{');
  });

  it('transport failure (status 0) renders the network message', () => {
    const error = new ApiClientError({
      status: 0,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
      cause: new Error('fetch failed'),
    });
    const rendered = renderApiError(error, 'en');
    expect(rendered.code).toBe('INTERNAL_ERROR');
    expect(rendered.message).toContain('connection');
    expect(renderApiError(error, 'ne').message).not.toBe(rendered.message);
  });

  it('recognises a raw envelope object (class identity lost)', () => {
    const rendered = renderApiError(
      {
        statusCode: 404,
        code: 'NOT_FOUND',
        messageKey: 'errors.NOT_FOUND',
        requestId: 'req-9',
      },
      'en',
    );
    expect(rendered.code).toBe('NOT_FOUND');
    expect(rendered.status).toBe(404);
    expect(rendered.requestId).toBe('req-9');
  });

  it('keeps structured validation fields for per-field rendering', () => {
    const error = new ApiClientError({
      status: 422,
      code: 'VALIDATION_ERROR',
      messageKey: 'errors.VALIDATION_ERROR',
      params: { fields: [{ field: 'phone', rule: 'invalid' }] },
      requestId: 'req-2',
    });
    expect(renderApiError(error, 'en').fields).toEqual([{ field: 'phone', rule: 'invalid' }]);
    // Malformed field entries from a raw envelope are filtered, not trusted.
    const raw = renderApiError(
      {
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.VALIDATION_ERROR',
        params: { fields: [{ field: 'phone', rule: 'invalid' }, { bogus: true }, 'junk'] },
        requestId: 'req-3',
      },
      'en',
    );
    expect(raw.fields).toEqual([{ field: 'phone', rule: 'invalid' }]);
  });

  it('unknown failures render generic INTERNAL_ERROR, never raw text', () => {
    for (const junk of [new Error('boom secret'), 'nope', null, undefined, 42, { code: 'NOPE' }]) {
      const rendered = renderApiError(junk, 'en');
      expect(rendered.code).toBe('INTERNAL_ERROR');
      expect(rendered.message).not.toContain('boom');
      expect(rendered.fields).toEqual([]);
    }
  });
});
