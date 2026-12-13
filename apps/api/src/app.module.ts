import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AppConfig, ConfigModule } from './config/config.module.js';
import { DbModule } from './db/db.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { buildLoggerConfig } from './common/logging/logger.config.js';

@Module({
  imports: [
    ConfigModule,
    // Built from the validated config, not process.env: the log level and the
    // pretty-print decision then cannot disagree with what the schema accepted.
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [AppConfig],
      // The type requires `providers` even though the factory needs none.
      providers: [],
      useFactory: (config: AppConfig) =>
        buildLoggerConfig({
          level: config.LOG_LEVEL,
          // Pretty printing is for a human watching a terminal. It emits
          // multi-line, coloured text, which a log collector cannot parse.
          pretty: config.NODE_ENV === 'development',
        }),
    }),
    DbModule,
    HealthModule,
    // Phase 2+: AuthModule, UsersModule, AddressesModule, StoresModule, ...
  ],
})
export class AppModule {}
