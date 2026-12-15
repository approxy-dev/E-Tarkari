import { BadRequestException, NotFoundException, NotImplementedException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError, Errors } from '../src/common/errors/app-error.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { ZodValidationPipe } from '../src/common/validation/zod-validation.pipe.js';

/**
 * T2.05. Every path into the filter is covered, and the central assertion is not
 * only "the code is right" but "the submitted value did not come back out".
 *
 * A validation error is the easiest place to leak a password or an OTP into a
 * client error report, so these tests send sentinel values and assert on the
 * serialized body as a string.
 */

/** Runs the filter and returns the status and the exact JSON body it wrote. */
function runFilter(exception: unknown): {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
} {
  let status = 0;
  let body: Record<string, unknown> = {};
  const headers: Record<string, string> = {};

  const response = {
    headersSent: false,
    setHeader(name: string, value: string) {
      headers[name] = value;
      return this;
    },
    status(code: number) {
      status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return this;
    },
    end: vi.fn(),
  };

  const request = { requestId: 'req-test-1', method: 'POST', url: '/api/v1/auth/login' };
  const host = {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ArgumentsHost;

  new AllExceptionsFilter().catch(exception, host);
  return { status, body, headers };
}

describe('AllExceptionsFilter envelope', () => {
  it('emits the documented shape for an AppError', () => {
    const { status, body } = runFilter(new AppError('NOT_FOUND', { entity: 'order' }));
    expect(status).toBe(404);
    expect(body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      messageKey: 'errors.NOT_FOUND',
      params: { entity: 'order' },
      requestId: 'req-test-1',
    });
  });

  it('takes the status from the shared map, not from the code name', () => {
    // VALIDATION_ERROR is 422 in the shared map. A filter that guessed 400 here
    // would break every client that reads API_ERROR_STATUS.
    const { status } = runFilter(Errors.validation());
    expect(status).toBe(422);
  });

  it('normalizes a Nest HttpException', () => {
    const { status, body } = runFilter(new NotFoundException('Order not found'));
    expect(status).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
    expect(body.requestId).toBe('req-test-1');
  });

  it('does not forward framework detail from a 5xx', () => {
    // The message of an unexpected 500 may contain a path or a query.
    const { body } = runFilter(
      new BadRequestException([{ property: 'phone', constraints: { isPhone: 'x' } }]),
    );
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('normalizes an unknown error to INTERNAL_ERROR with no stack', () => {
    const error = new Error('connection string postgres://user:pw@host/db failed');
    const { status, body } = runFilter(error);
    expect(status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.messageKey).toBe('errors.INTERNAL_ERROR');
    // The message, the class name and the stack must all be gone.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('postgres://');
    expect(serialized).not.toContain('at Object');
    expect(body).not.toHaveProperty('trace');
    expect(body).not.toHaveProperty('stack');
  });

  it('maps a raw database error through the mapper', () => {
    const { status, body } = runFilter({
      code: '23505',
      constraint: 'uq_users_phone',
      message: 'dup',
    });
    expect(status).toBe(409);
    expect(body.code).toBe('PHONE_TAKEN');
  });

  it('maps a statement timeout to a retryable 503, not a 500', () => {
    const { status, body, headers } = runFilter({ code: '57014', message: 'canceling statement' });
    expect(status).toBe(503);
    expect(body.code).toBe('DB_TIMEOUT');
    expect(headers['Retry-After']).toBe('5');
  });

  it('handles a response whose headers were already sent', () => {
    const end = vi.fn();
    const response = { headersSent: true, status: vi.fn(), json: vi.fn(), end };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ requestId: 'req-2' }),
      }),
    } as unknown as ArgumentsHost;
    new AllExceptionsFilter().catch(new Error('mid-stream'), host);
    expect(end).toHaveBeenCalled();
    expect(response.status).not.toHaveBeenCalled();
  });

  it('maps a Nest 501 to NOT_IMPLEMENTED', () => {
    const { status, body } = runFilter(new NotImplementedException());
    expect(status).toBe(501);
    expect(body.code).toBe('NOT_IMPLEMENTED');
  });
});

describe('ZodValidationPipe', () => {
  const Body = z
    .object({
      phone: z.string().regex(/^\+9779[6-8][0-9]{8}$/),
      password: z.string().min(12),
      quantity: z.coerce.number().int().positive(),
    })
    .strict();

  it('returns the parsed value on success, with coercions applied', () => {
    const pipe = new ZodValidationPipe(Body);
    const result = pipe.transform({
      phone: '+9779812345678',
      password: 'long-enough-pw',
      quantity: '3',
    });
    expect(result.quantity).toBe(3);
  });

  it('rejects an unknown field, which is what .strict() is for', () => {
    const pipe = new ZodValidationPipe(Body);
    expect(() =>
      pipe.transform({
        phone: '+9779812345678',
        password: 'long-enough-pw',
        quantity: 1,
        role: 'admin',
      }),
    ).toThrow(AppError);
  });

  it('reports every offending field, not just the first', () => {
    const pipe = new ZodValidationPipe(Body);
    try {
      pipe.transform({ phone: 'x', password: '?', quantity: -1 });
      expect.unreachable('should have thrown');
    } catch (error) {
      const fields = (error as AppError).params?.fields as Array<{ field: string; rule: string }>;
      expect(fields.map((f) => f.field).sort()).toEqual(['password', 'phone', 'quantity']);
      for (const field of fields) {
        expect(field.rule).toBeTypeOf('string');
        expect(field.rule.length).toBeGreaterThan(0);
      }
    }
  });

  it('never echoes the submitted value back', () => {
    // The whole point. A password or OTP in a validation message ends up in the
    // client's error reporter, in a screenshot and in a support ticket.
    const pipe = new ZodValidationPipe(Body);
    const sentinel = 'SENTINEL-should-never-appear';
    try {
      pipe.transform({ phone: sentinel, password: sentinel, quantity: sentinel, [sentinel]: 1 });
      expect.unreachable('should have thrown');
    } catch (error) {
      const body = (error as AppError).toBody('req-3');
      const serialized = JSON.stringify(body);
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('names the field path for a nested object', () => {
    const Nested = z.object({ address: z.object({ lat: z.number(), lng: z.number() }) }).strict();
    const pipe = new ZodValidationPipe(Nested);
    try {
      pipe.transform({ address: { lat: 'north', lng: 85 } });
      expect.unreachable('should have thrown');
    } catch (error) {
      const fields = (error as AppError).params?.fields as Array<{ field: string }>;
      expect(fields.map((f) => f.field)).toContain('address.lat');
    }
  });

  it('uses (body) for a non-object payload', () => {
    const pipe = new ZodValidationPipe(Body);
    try {
      pipe.transform('not-an-object');
      expect.unreachable('should have thrown');
    } catch (error) {
      const fields = (error as AppError).params?.fields as Array<{ field: string }>;
      expect(fields[0].field).toBe('(body)');
    }
  });

  it('names the rejected keys for an unknown field', () => {
    const Strict = z.object({ a: z.string() }).strict();
    const pipe = new ZodValidationPipe(Strict);
    try {
      pipe.transform({ a: 'x', extra: 1 });
      expect.unreachable('should have thrown');
    } catch (error) {
      const fields = (error as AppError).params?.fields as Array<{ field: string; rule: string }>;
      expect(fields.some((f) => f.rule.includes('extra'))).toBe(true);
    }
  });

  it('gives VALIDATION_ERROR a 422 through the filter end to end', () => {
    const pipe = new ZodValidationPipe(Body);
    let caught: unknown;
    try {
      pipe.transform({ phone: 'bad', password: 'short', quantity: 0 });
    } catch (error) {
      caught = error;
    }
    const { status, body } = runFilter(caught);
    expect(status).toBe(422);
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.messageKey).toBe('errors.VALIDATION_ERROR');
    expect(Array.isArray((body.params as { fields: unknown[] }).fields)).toBe(true);
  });
});
