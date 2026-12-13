import { describe, expect, it } from 'vitest';
import { isSafeRequestId, requestIdMiddleware, resolveRequestId } from './request-id.middleware.js';

/**
 * The request id is the only link between what a customer saw and what the log
 * recorded. These tests cover the two ways it can go wrong: an id that is not
 * preserved, and an inbound header that is trusted when it should not be.
 */

describe('isSafeRequestId', () => {
  it('accepts an id an operator or a gateway would generate', () => {
    expect(isSafeRequestId('abc12345')).toBe(true);
    expect(isSafeRequestId('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isSafeRequestId('A'.repeat(64))).toBe(true);
  });

  it('rejects anything that could break a header or a log line', () => {
    // A newline would let a caller inject a second log line or header.
    expect(isSafeRequestId('abc12345\r\nX-Injected: 1')).toBe(false);
    expect(isSafeRequestId('abc 12345')).toBe(false);
    expect(isSafeRequestId('')).toBe(false);
    expect(isSafeRequestId('short')).toBe(false); // under 8 characters
    expect(isSafeRequestId('A'.repeat(65))).toBe(false);
    expect(isSafeRequestId(undefined)).toBe(false);
    expect(isSafeRequestId(42)).toBe(false);
  });
});

describe('resolveRequestId', () => {
  it('prefers an id the stack already assigned', () => {
    expect(resolveRequestId({ requestId: 'from-pino', id: 'other' })).toBe('from-pino');
    expect(resolveRequestId({ id: 'from-pino' })).toBe('from-pino');
  });

  it('falls back to a valid inbound header', () => {
    expect(resolveRequestId({ headers: { 'x-request-id': 'abc12345-ok' } })).toBe('abc12345-ok');
  });

  it('ignores an unsafe inbound header and generates a uuid instead', () => {
    const id = resolveRequestId({ headers: { 'x-request-id': 'bad id with spaces' } });
    expect(id).not.toBe('bad id with spaces');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('always returns something, even with no source at all', () => {
    // A request that reaches the filter before the logger's middleware must
    // still get an id, or the customer's report cannot be traced.
    expect(resolveRequestId({})).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('requestIdMiddleware', () => {
  it('assigns an id and echoes it as a header', () => {
    const headers: Record<string, string> = {};
    const req = { headers: { 'x-request-id': 'abc12345-ok' } } as unknown as Parameters<
      typeof requestIdMiddleware
    >[0];
    const res = {
      setHeader(name: string, value: string) {
        headers[name] = value;
      },
    } as unknown as Parameters<typeof requestIdMiddleware>[1];
    let called = false;

    requestIdMiddleware(req, res, () => {
      called = true;
    });

    expect(called).toBe(true);
    expect(headers['x-request-id']).toBe('abc12345-ok');
    expect((req as unknown as { requestId: string }).requestId).toBe('abc12345-ok');
  });
});
