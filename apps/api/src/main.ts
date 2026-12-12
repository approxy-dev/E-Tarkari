import 'reflect-metadata';
import helmet from 'helmet';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { AppConfig } from './config/config.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const logger = app.get(Logger);
  app.useLogger(logger);

  const config = app.get(AppConfig);

  app.use(helmet());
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

  await app.listen(config.PORT, '0.0.0.0');
  logger.log(`API listening on http://localhost:${config.PORT} (${config.NODE_ENV})`);
}

void bootstrap();
