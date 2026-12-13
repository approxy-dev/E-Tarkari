import 'reflect-metadata';
import helmet from 'helmet';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { AppConfig } from './config/config.module.js';
import { loadEnvFile } from './config/load-env.js';
import { validateEnv } from './config/env.schema.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';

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

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });

  app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED && !config.isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('E-Tarkari API')
        .setDescription(
          'REST API for the customer app, rider app, admin/store console and web store. ' +
            'Errors use stable codes; the client renders text in English or Nepali.',
        )
        .setVersion('0.1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, document, {
      jsonDocumentUrl: 'docs/openapi.json',
      // Keep the docs outside /api/v1 (it is a developer surface, not part of
      // the versioned contract) and avoid path-to-regexp wildcard warnings.
      useGlobalPrefix: false,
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
