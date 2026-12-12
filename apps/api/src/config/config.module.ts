import { Global, Injectable, Module } from '@nestjs/common';
import { validateEnv, type Env } from './env.schema.js';

export const ENV = Symbol('ENV');

/** Typed configuration access. Validation happens once, at boot. */
@Injectable()
export class AppConfig implements Env {
  private readonly env: Env;

  constructor() {
    this.env = validateEnv();
  }

  get NODE_ENV(): Env['NODE_ENV'] {
    return this.env.NODE_ENV;
  }
  get PORT(): number {
    return this.env.PORT;
  }
  get APP_URL(): string {
    return this.env.APP_URL;
  }
  get DATABASE_URL(): string | undefined {
    return this.env.DATABASE_URL;
  }
  get MIGRATION_DATABASE_URL(): string | undefined {
    return this.env.MIGRATION_DATABASE_URL;
  }
  get DB_POOL_MAX(): number {
    return this.env.DB_POOL_MAX;
  }
  get DB_SSL(): boolean {
    return this.env.DB_SSL;
  }
  get REDIS_URL(): string | undefined {
    return this.env.REDIS_URL;
  }
  get JWT_ACCESS_SECRET(): string | undefined {
    return this.env.JWT_ACCESS_SECRET;
  }
  get JWT_REFRESH_SECRET(): string | undefined {
    return this.env.JWT_REFRESH_SECRET;
  }
  get JWT_ACCESS_TTL_SECONDS(): number {
    return this.env.JWT_ACCESS_TTL_SECONDS;
  }
  get JWT_REFRESH_TTL_DAYS(): number {
    return this.env.JWT_REFRESH_TTL_DAYS;
  }
  get ENCRYPTION_KEY(): string | undefined {
    return this.env.ENCRYPTION_KEY;
  }
  get HMAC_KEY(): string | undefined {
    return this.env.HMAC_KEY;
  }
  get CORS_ORIGINS(): string {
    return this.env.CORS_ORIGINS;
  }
  get SMS_PROVIDER(): Env['SMS_PROVIDER'] {
    return this.env.SMS_PROVIDER;
  }
  get SMS_API_KEY(): string | undefined {
    return this.env.SMS_API_KEY;
  }
  get SMS_SENDER_ID(): string | undefined {
    return this.env.SMS_SENDER_ID;
  }
  get DEV_FIXED_OTP(): string | undefined {
    return this.env.DEV_FIXED_OTP;
  }
  get LOG_LEVEL(): Env['LOG_LEVEL'] {
    return this.env.LOG_LEVEL;
  }
  get SENTRY_DSN(): string | undefined {
    return this.env.SENTRY_DSN;
  }
  get SWAGGER_ENABLED(): boolean {
    return this.env.SWAGGER_ENABLED;
  }

  /** Parsed CORS allowlist. */
  get corsOrigins(): string[] {
    return this.env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }
}

@Global()
@Module({
  providers: [AppConfig, { provide: ENV, useExisting: AppConfig }],
  exports: [AppConfig, ENV],
})
export class ConfigModule {}
