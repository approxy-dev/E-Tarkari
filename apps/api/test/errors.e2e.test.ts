import { Controller, Module, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Body, Controller, Module, Post } from '@nestjs/common';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { AppError } from '../src/common/errors/app-error.js';
import { ZodValidationPipe } from '../src/common/validation/zod-validation.pipe.js';

/**
 * T2.05 acceptance over real HTTP.
 *
 * The unit tests prove the filter and the pipe in isolation. This proves the
 * wiring: that a request carrying an unknown field actually comes back as 422
 * with the documented envelope, that a thrown generic Error cannot leak a stack
 * through a real response, and that an inbound request id is echoed so a
 * customer's screenshot can be matched to a log line.
 *
 * A throwaway controller is used rather than the whole AppModule, because the
 * subject here is the error path, not the database or the auth module.
 */

const ProbeBody = z
  .object({
    phone: z.string().regex(/^\+9779[6-8][0-9]{8}$/),
    password: z.string().min(12),
  })
  .strict();

@Controller('probe')
class ProbeController {
  @Post('validated')
  validated(@Body(new ZodValidationPipe(ProbeBody)) body: z.infer<typeof ProbeBody>) {
    return { ok: true, phone: body.phone };
  }

  @Post('boom')
  boom(): never {
    // A realistic failure: a library error whose message contains internal
    // detail, thrown from a handler that did not catch it.
    throw new Error('connect ECONNREFUSED 10.0.0.5:5432 (password=hunter2)');
  }

  @Post('app-error')
  appError(): never {
    throw new AppError('FORBIDDEN');
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('error envelope over HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    // Deliberately no global ValidationPipe: this proves the explicit
    // ZodValidationPipe on the parameter is enough.
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a valid body', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe/validated')
      .send({ phone: '+9779812345678', password: 'a-long-enough-password' });
    expect(response.status).toBe(201);
    expect(response.body.ok).toBe(true);
  });

  it('returns 422 VALIDATION_ERROR for an unknown field', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe/validated')
      .send({ phone: '+9779812345678', password: 'a-long-enough-password', role: 'admin' });

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.messageKey).toBe('errors.VALIDATION_ERROR');
    expect(response.body.requestId).toBeTypeOf('string');
    const fields = response.body.params.fields as Array<{ field: string; rule: string }>;
    expect(fields.some((f) => f.rule.includes('role'))).toBe(true);
  });

  it('never returns the submitted password', async () => {
    const sentinel = 'SENTINEL-password-must-not-come-back';
    const response = await request(app.getHttpServer())
      .post('/probe/validated')
      .send({ phone: 'not-a-phone', password: sentinel });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).not.toContain(sentinel);
    expect(JSON.stringify(response.body)).not.toContain('not-a-phone');
  });

  it('hides an unhandled error behind a generic 500 with no stack', async () => {
    const response = await request(app.getHttpServer()).post('/probe/boom').send({});

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
      requestId: expect.any(String),
    });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('ECONNREFUSED');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('10.0.0.5');
  });

  it('echoes a valid inbound request id', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe/validated')
      .set('X-Request-Id', 'abc12345-valid')
      .send({ phone: 'bad', password: 'short' });
    expect(response.body.requestId).toBe('abc12345-valid');
  });

  it('returns 404 with the envelope for an unknown route', async () => {
    const response = await request(app.getHttpServer()).get('/probe/does-not-exist');
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(response.body.messageKey).toBe('errors.NOT_FOUND');
  });

  it('returns an AppError code and its mapped status', async () => {
    const response = await request(app.getHttpServer()).post('/probe/app-error').send({});
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('FORBIDDEN');
    expect(response.body.messageKey).toBe('errors.FORBIDDEN');
  });
});
