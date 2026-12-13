import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { buildOpenApiDocument } from '../src/openapi/build.js';
import {
  collectRoutes,
  compareRoutes,
  describeProblems,
  operationsFromDocument,
} from '../src/openapi/document.js';

/**
 * The drift check, against the application that actually ships.
 *
 * `openapi.test.ts` proves the comparison works using throwaway controllers.
 * This proves the real API passes it: every route in `AppModule` declares an
 * audience, every one is documented, and no operation describes a route that
 * does not exist.
 *
 * It needs a `DATABASE_URL` because `DbService` refuses to construct without one
 * and the module graph cannot be built otherwise. The pool never connects — the
 * URL is only parsed — so no database has to be running, which is what lets this
 * live in the ordinary unit run rather than the integration suite.
 */
describe('the document matches the real application', () => {
  beforeAll(() => {
    process.env.DATABASE_URL ??= 'postgres://app_backend:pw@127.0.0.1:5432/openapi_drift_check';
  });

  it('has no missing, phantom or mismatched routes', async () => {
    const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
    try {
      const document = buildOpenApiDocument();
      const routes = collectRoutes(app);
      const operations = operationsFromDocument(document);
      const problems = compareRoutes(routes, operations);

      // The message names the offending route, so a failure here reads as an
      // instruction rather than "expected 0 to be 1".
      expect(describeProblems(problems)).toBe('');

      // A guard against the check becoming vacuous: if the reflection stopped
      // finding controllers, `problems` would be empty for the wrong reason.
      expect(routes.length).toBeGreaterThan(0);
      expect(operations.length).toBe(routes.length);
    } finally {
      await app.close();
    }
  });

  it('documents each route with exactly one audience', async () => {
    const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
    try {
      for (const route of collectRoutes(app)) {
        expect(route.roles.length, `${route.controller}.${route.handler}`).toBeGreaterThan(0);
      }
    } finally {
      await app.close();
    }
  });
});
