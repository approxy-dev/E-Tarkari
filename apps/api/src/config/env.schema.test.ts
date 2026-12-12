import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.schema.js';

const base = {
  DATABASE_URL: 'postgres://app_backend:pw@localhost:5432/etarkari',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  ENCRYPTION_KEY: 'c'.repeat(32),
  HMAC_KEY: 'd'.repeat(32),
};

describe('validateEnv', () => {
  it('fills safe development defaults', () => {
    const env = validateEnv({ NODE_ENV: 'development' });
    expect(env.PORT).toBe(4000);
    expect(env.DB_SSL).toBe(false);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.SMS_PROVIDER).toBe('log');
  });

  it('parses booleans and numbers from strings', () => {
    const env = validateEnv({ PORT: '5000', DB_SSL: 'true', SWAGGER_ENABLED: 'false' });
    expect(env.PORT).toBe(5000);
    expect(env.DB_SSL).toBe(true);
    expect(env.SWAGGER_ENABLED).toBe(false);
  });

  it('refuses to boot production without secrets', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL is required/);
  });

  it('refuses the dev fixed OTP in production', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        DEV_FIXED_OTP: '123456',
        SWAGGER_ENABLED: 'false',
        SMS_PROVIDER: 'sparrow',
      }),
    ).toThrow(/DEV_FIXED_OTP must never be set in production/);
  });

  it('refuses swagger and log-SMS in production', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        SWAGGER_ENABLED: 'true',
        SMS_PROVIDER: 'sparrow',
      }),
    ).toThrow(/Swagger must be disabled/);

    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        SWAGGER_ENABLED: 'false',
        SMS_PROVIDER: 'log',
      }),
    ).toThrow(/SMS_PROVIDER=log is not allowed/);
  });

  it('accepts a fully configured production environment', () => {
    const env = validateEnv({
      ...base,
      NODE_ENV: 'production',
      SWAGGER_ENABLED: 'false',
      SMS_PROVIDER: 'sparrow',
    });
    expect(env.NODE_ENV).toBe('production');
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });
});
