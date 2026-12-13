import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AppConfig, ConfigModule } from './config/config.module.js';
import { DbModule } from './db/db.module.js';
import { CacheModule } from './cache/cache.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PublicConfigModule } from './modules/app-config/public-config.module.js';
import { buildLoggerConfig } from './common/logging/logger.config.js';
import { RateLimitGuard } from './common/guards/rate-limit.guard.js';
import { CryptoModule } from './crypto/crypto.module.js';
import { SmsModule } from './sms/sms.module.js';
import { OtpModule } from './auth/otp.module.js';
import { SessionModule } from './auth/session.module.js';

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
    CacheModule,
    CryptoModule,
    SmsModule,
    // T2.10. Exposes `OtpService` for T2.12's mobile auth endpoints; it has no
    // controller of its own, because a route that verifies a code but cannot yet
    // mint a session would be a broken contract in the published document.
    OtpModule,
    // T2.11. Tokens and rotating refresh tokens; no controller for the same
    // reason as `OtpModule` above.
    SessionModule,
    HealthModule,
    PublicConfigModule,
    // Phase 2+: AuthModule, UsersModule, AddressesModule, StoresModule, ...
  ],
  providers: [
    {
      // Global so a new route inherits the per-route machinery without opting
      // in. It does nothing for a route without `@RateLimit`: the coarse limit
      // is Express middleware in `main.ts`, because a guard never runs for a
      // request whose path did not match a route.
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
  ],
})
export class AppModule {}
