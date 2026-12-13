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
import { MobileAuthModule } from './auth/mobile-auth.module.js';
import { ConsoleAuthModule } from './auth/console-auth.module.js';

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
    // T2.12. Customer/rider OTP auth. It imports `OtpModule` (T2.10) and
    // `SessionModule` (T2.11), so their providers stay in the real graph —
    // which is what catches an `import type` DI failure at boot.
    MobileAuthModule,
    // T2.13. Admin/store-owner/store-staff password + TOTP auth with cookie
    // sessions. Imports the same Otp/Session modules; Nest deduplicates them.
    ConsoleAuthModule,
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
