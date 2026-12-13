import 'reflect-metadata';
import helmet from 'helmet';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { AppConfig } from './config/config.module.js';
import { loadEnvFile } from './config/load-env.js';
import { validateEnv } from './config/env.schema.js';
import { corsMiddleware } from './config/cors.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { globalRateLimitMiddleware } from './common/middleware/global-rate-limit.middleware.js';
import { RateLimiterService } from './cache/rate-limiter.service.js';
import { GLOBAL_RATE_LIMIT } from './cache/rate-limit.rules.js';
import { documentAndVerify, asSwaggerDocument } from './openapi/verify.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from './http/routing.js';

async function bootstrap(): Promise<void> {
  // Local development only; a no-op in production and test. Must run before
  // anything reads process.env.
  loadEnvFile();

  // Validate before Nest is constructed. AppConfig would catch the same
  // problems a moment later, but only after Nest has started building the
  // module graph, and the readable message would be wrapped in a Nest
  // bootstrap error. Doing it here means a misconfigured deploy prints the
  // variable names and exits.
  const preflight = validateEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });

  const logger = app.get(Logger);
  app.useLogger(logger);

  const config = app.get(AppConfig);

  // TRUST_PROXY_HOPS=0 by default: X-Forwarded-For is set by the client unless
  // a proxy overwrites it, so trusting it blindly lets anyone fake their IP and
  // slip past the per-IP rate limiter.
  if (config.TRUST_PROXY_HOPS > 0) {
    app.set('trust proxy', config.TRUST_PROXY_HOPS);
  }
  // Do not advertise the framework.
  app.disable('x-powered-by');

  // A 100 KB body limit. Every JSON endpoint accepts small documents; without a
  // limit, one client can allocate memory faster than the event loop frees it.
  // Nest's default parser is replaced rather than layered, so there is exactly
  // one parser and one limit in effect.
  //
  // The one raw-body route, PUT /me/uploads/:id/content (T3.02), needs no
  // parser and gets none: image/pdf content types match neither parser, so
  // the request stream reaches the handler untouched and is streamed to
  // storage under the grant's declared-size cap (at most 10 MiB, enforced
  // while streaming, never buffered). Registering a raw parser here with a
  // larger limit would buffer whole files in memory and apply to every
  // route; the per-grant cap in the storage adapter is the right bound.
  app.useBodyParser('json', { limit: '100kb' });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });

  app.use(
    helmet({
      // The API serves JSON and Swagger, not pages, so the CSP that matters is
      // the strict one; Swagger needs inline styles and scripts to render.
      contentSecurityPolicy: config.SWAGGER_ENABLED
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:'],
            },
          }
        : undefined,
      // Tokens never belong in a URL and never in a Referer header.
      referrerPolicy: { policy: 'no-referrer' },
      hsts: config.isProductionLike ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );

  // Credentials are scoped to the console origins, so this cannot be the plain
  // `enableCors` call: that applies one policy to every origin.
  app.use(corsMiddleware({ origins: config.corsOrigins, consoleOrigins: config.consoleOrigins }));

  // Mounted before the router, so a request to a path that does not exist is
  // still counted. A guard would never run for it, which left the coarse limit
  // trivially bypassable.
  app.use(
    globalRateLimitMiddleware(app.get(RateLimiterService), GLOBAL_RATE_LIMIT.limit, {
      // Probes must never be limited: a 429 is read as "not ready".
      exemptPaths: ['/health', '/ready'],
    }),
  );

  app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED && !config.isProduction) {
    // The document is generated from the Zod schemas (ADR 0005) and verified
    // against the routes the application actually serves. `documentAndVerify`
    // throws if a route has no audience, is undocumented, or is documented with
    // a different audience — so a mismatch fails the boot here rather than
    // reaching a generated client.
    const { document, routeCount } = documentAndVerify(app);
    SwaggerModule.setup('docs', app, asSwaggerDocument(document), {
      jsonDocumentUrl: 'docs/openapi.json',
      // Keep the docs outside /api/v1 (it is a developer surface, not part of
      // the versioned contract) and avoid path-to-regexp wildcard warnings.
      useGlobalPrefix: false,
    });
    logger.log(`OpenAPI document at /docs (${routeCount} routes verified)`, {
      context: 'Bootstrap',
    });
  }

  // A request that is still streaming when the proxy gives up should be cut
  // here rather than held until the client or the OS gives up.
  app.getHttpServer().headersTimeout = 30_000;
  app.getHttpServer().requestTimeout = 60_000;

  await app.listen(config.PORT, '0.0.0.0');
  logger.log(`API listening on http://localhost:${config.PORT} (${preflight.NODE_ENV})`, {
    context: 'Bootstrap',
  });
}

bootstrap().catch((error: unknown) => {
  // The last line of defence for a failed boot. This runs before the pino
  // logger exists, so it writes to stderr directly; the environment validator
  // guarantees no secret value is in the message.
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal: the API could not start.\n${message}\n`);
  process.exitCode = 1;
});
