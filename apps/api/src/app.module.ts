import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule } from './config/config.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { loggerConfig } from './common/logging/logger.config.js';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRoot(loggerConfig),
    HealthModule,
    // Phase 2+: AuthModule, UsersModule, AddressesModule, StoresModule, ...
  ],
})
export class AppModule {}
