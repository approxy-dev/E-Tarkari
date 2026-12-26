import { Global, Injectable, Module } from '@nestjs/common';
import { validateEnv, type Env } from './env.schema.js';

export const ENV = Symbol('ENV');

/**
 * Typed configuration access. Validation happens once, at boot, so every
 * consumer reads an already-validated value and no module needs to defend
 * against a missing variable.
 *
 * This is the ONLY place allowed to read `process.env`. Everything else injects
 * this service, which keeps the validated set and the used set identical: a
 * variable that no getter exposes cannot be read by accident.
 */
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
  get DB_STATEMENT_TIMEOUT_MS(): number {
    return this.env.DB_STATEMENT_TIMEOUT_MS;
  }
  get DB_IDLE_TX_TIMEOUT_MS(): number {
    return this.env.DB_IDLE_TX_TIMEOUT_MS;
  }

  get REDIS_URL(): string | undefined {
    return this.env.REDIS_URL;
  }
  get REDIS_KEY_PREFIX(): string {
    return this.env.REDIS_KEY_PREFIX;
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
  get JWT_ISSUER(): string {
    return this.env.JWT_ISSUER;
  }
  get JWT_AUDIENCE(): string {
    return this.env.JWT_AUDIENCE;
  }

  get ENCRYPTION_KEY(): string | undefined {
    return this.env.ENCRYPTION_KEY;
  }
  get ENCRYPTION_KEY_VERSION(): number {
    return this.env.ENCRYPTION_KEY_VERSION;
  }
  get ENCRYPTION_KEY_PREVIOUS(): string[] {
    return this.env.ENCRYPTION_KEY_PREVIOUS;
  }
  get ENCRYPTION_KEY_PREVIOUS_VERSIONS(): number[] {
    return this.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
  }
  get HMAC_KEY(): string | undefined {
    return this.env.HMAC_KEY;
  }

  get CORS_ORIGINS(): string {
    return this.env.CORS_ORIGINS;
  }
  get corsOrigins(): string[] {
    return this.env.corsOrigins;
  }
  get CONSOLE_ORIGINS(): string {
    return this.env.CONSOLE_ORIGINS;
  }
  get consoleOrigins(): string[] {
    return this.env.consoleOrigins;
  }
  get WEB_ORIGINS(): string {
    return this.env.WEB_ORIGINS;
  }
  get webOrigins(): string[] {
    return this.env.webOrigins;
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
  get SPARROW_BASE_URL(): string {
    return this.env.SPARROW_BASE_URL;
  }
  get SMS_DAILY_BUDGET(): number {
    return this.env.SMS_DAILY_BUDGET;
  }
  get EMAIL_VERIFICATION_ENABLED(): boolean {
    return this.env.EMAIL_VERIFICATION_ENABLED;
  }
  get SMS_VERIFICATION_ENABLED(): boolean {
    return this.env.SMS_VERIFICATION_ENABLED;
  }
  get BREVO_API_KEY(): string | undefined {
    return this.env.BREVO_API_KEY;
  }
  get EMAIL_FROM(): string | undefined {
    return this.env.EMAIL_FROM;
  }
  get SMTP_HOST(): string {
    return this.env.SMTP_HOST;
  }
  get SMTP_PORT(): number {
    return this.env.SMTP_PORT;
  }
  get SMTP_SECURE(): boolean {
    return this.env.SMTP_SECURE;
  }
  get SMTP_USER(): string | undefined {
    return this.env.SMTP_USER;
  }
  get SMTP_PASS(): string | undefined {
    return this.env.SMTP_PASS;
  }
  get SMTP_FROM(): string | undefined {
    return this.env.SMTP_FROM;
  }
  get WHATSAPP_PHONE_NUMBER_ID(): string | undefined {
    return this.env.WHATSAPP_PHONE_NUMBER_ID;
  }
  get WHATSAPP_ACCESS_TOKEN(): string | undefined {
    return this.env.WHATSAPP_ACCESS_TOKEN;
  }
  get WHATSAPP_OTP_TEMPLATE_NAME(): string | undefined {
    return this.env.WHATSAPP_OTP_TEMPLATE_NAME;
  }
  get WHATSAPP_OTP_TEMPLATE_LANG(): string {
    return this.env.WHATSAPP_OTP_TEMPLATE_LANG;
  }
  get TZ(): string {
    return this.env.TZ;
  }

  get DEV_FIXED_OTP(): string | undefined {
    return this.env.DEV_FIXED_OTP;
  }
  get OTP_TTL_SECONDS(): number {
    return this.env.OTP_TTL_SECONDS;
  }
  get OTP_RESEND_COOLDOWN_SECONDS(): number {
    return this.env.OTP_RESEND_COOLDOWN_SECONDS;
  }
  get OTP_MAX_VERIFY_ATTEMPTS(): number {
    return this.env.OTP_MAX_VERIFY_ATTEMPTS;
  }
  get OTP_DAILY_CAP_PER_PHONE(): number {
    return this.env.OTP_DAILY_CAP_PER_PHONE;
  }
  get OTP_DAILY_CAP_PER_EMAIL(): number {
    return this.env.OTP_DAILY_CAP_PER_EMAIL;
  }
  get OTP_DAILY_CAP_PER_IP(): number {
    return this.env.OTP_DAILY_CAP_PER_IP;
  }

  get COOKIE_DOMAIN(): string | undefined {
    return this.env.COOKIE_DOMAIN;
  }
  get COOKIE_SECURE(): boolean {
    return this.env.COOKIE_SECURE;
  }
  get TRUST_PROXY_HOPS(): number {
    return this.env.TRUST_PROXY_HOPS;
  }

  get PHONE_ALLOWED_REGEX(): string {
    return this.env.PHONE_ALLOWED_REGEX;
  }
  get phoneRegex(): RegExp {
    return new RegExp(this.env.PHONE_ALLOWED_REGEX);
  }

  get STORAGE_PROVIDER(): Env['STORAGE_PROVIDER'] {
    return this.env.STORAGE_PROVIDER;
  }
  get STORAGE_LOCAL_DIR(): string {
    return this.env.STORAGE_LOCAL_DIR;
  }
  get S3_ENDPOINT(): string | undefined {
    return this.env.S3_ENDPOINT;
  }
  get S3_REGION(): string | undefined {
    return this.env.S3_REGION;
  }
  get S3_BUCKET(): string | undefined {
    return this.env.S3_BUCKET;
  }
  get S3_ACCESS_KEY_ID(): string | undefined {
    return this.env.S3_ACCESS_KEY_ID;
  }
  get S3_SECRET_ACCESS_KEY(): string | undefined {
    return this.env.S3_SECRET_ACCESS_KEY;
  }
  get S3_PUBLIC_BUCKET(): string | undefined {
    return this.env.S3_PUBLIC_BUCKET;
  }
  get S3_FORCE_PATH_STYLE(): boolean {
    return this.env.S3_FORCE_PATH_STYLE;
  }
  get S3_PUBLIC_BASE_URL(): string | undefined {
    return this.env.S3_PUBLIC_BASE_URL;
  }
  get S3_SIGNED_DOWNLOAD_TTL_SECONDS(): number {
    return this.env.S3_SIGNED_DOWNLOAD_TTL_SECONDS;
  }

  get ESEWA_ENABLED(): boolean {
    return this.env.ESEWA_ENABLED;
  }
  get ESEWA_MERCHANT_ID(): string | undefined {
    return this.env.ESEWA_MERCHANT_ID;
  }
  get ESEWA_SECRET_KEY(): string | undefined {
    return this.env.ESEWA_SECRET_KEY;
  }
  get ESEWA_FORM_URL(): string | undefined {
    return this.env.ESEWA_FORM_URL;
  }
  get ESEWA_STATUS_URL(): string | undefined {
    return this.env.ESEWA_STATUS_URL;
  }
  get ESEWA_CALLBACK_URL(): string | undefined {
    return this.env.ESEWA_CALLBACK_URL;
  }
  get KHALTI_ENABLED(): boolean {
    return this.env.KHALTI_ENABLED;
  }
  get KHALTI_SECRET_KEY(): string | undefined {
    return this.env.KHALTI_SECRET_KEY;
  }
  get KHALTI_BASE_URL(): string | undefined {
    return this.env.KHALTI_BASE_URL;
  }
  get KHALTI_CALLBACK_URL(): string | undefined {
    return this.env.KHALTI_CALLBACK_URL;
  }
  get KHALTI_WEBSITE_URL(): string | undefined {
    return this.env.KHALTI_WEBSITE_URL;
  }
  get PAYMENT_RETURN_REDIRECT_URL(): string | undefined {
    return this.env.PAYMENT_RETURN_REDIRECT_URL;
  }

  get PUSH_PROVIDER(): Env['PUSH_PROVIDER'] {
    return this.env.PUSH_PROVIDER;
  }
  get EXPO_ACCESS_TOKEN(): string | undefined {
    return this.env.EXPO_ACCESS_TOKEN;
  }

  get RUN_JOBS(): boolean {
    return this.env.RUN_JOBS;
  }
  get JOB_RUNNER(): Env['JOB_RUNNER'] {
    return this.env.JOB_RUNNER;
  }
  get TOTP_ISSUER(): string {
    return this.env.TOTP_ISSUER;
  }

  get LOG_LEVEL(): Env['LOG_LEVEL'] {
    return this.env.LOG_LEVEL;
  }
  get SENTRY_DSN(): string | undefined {
    return this.env.SENTRY_DSN;
  }
  get SENTRY_ENVIRONMENT(): string | undefined {
    return this.env.SENTRY_ENVIRONMENT;
  }
  get SENTRY_RELEASE(): string | undefined {
    return this.env.SENTRY_RELEASE;
  }
  get SENTRY_SAMPLE_RATE(): number {
    return this.env.SENTRY_SAMPLE_RATE;
  }
  get ALERT_WEBHOOK_URL(): string | undefined {
    return this.env.ALERT_WEBHOOK_URL;
  }
  get ALERT_WEBHOOK_TOKEN(): string | undefined {
    return this.env.ALERT_WEBHOOK_TOKEN;
  }
  get ALERT_COOLDOWN_MINUTES(): number {
    return this.env.ALERT_COOLDOWN_MINUTES;
  }
  get ALERT_LOW_STOCK_COUNT(): number {
    return this.env.ALERT_LOW_STOCK_COUNT;
  }
  get ALERT_QUEUE_DEPTH(): number {
    return this.env.ALERT_QUEUE_DEPTH;
  }
  get SWAGGER_ENABLED(): boolean {
    return this.env.SWAGGER_ENABLED;
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  /** True where customer data is real, so development shortcuts must be refused. */
  get isProductionLike(): boolean {
    return this.env.NODE_ENV === 'production' || this.env.NODE_ENV === 'staging';
  }

  /**
   * Ceiling reached only in development and test. A feature that needs a secret
   * (JWT signing, OTP hashing) asserts it here and fails loudly if the operator
   * has not supplied one, instead of silently signing with `undefined`.
   */
  requireSecret(
    name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET' | 'HMAC_KEY' | 'ENCRYPTION_KEY',
  ): string {
    const value = this.env[name];
    if (!value) {
      throw new Error(
        `${name} is not set. It is optional only so that a developer can boot the API ` +
          `before setting up auth; any feature that uses it requires a value. See .env.example.`,
      );
    }
    return value;
  }
}

@Global()
@Module({
  providers: [AppConfig, { provide: ENV, useExisting: AppConfig }],
  exports: [AppConfig, ENV],
})
export class ConfigModule {}
