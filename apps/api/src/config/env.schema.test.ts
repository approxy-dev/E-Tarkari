import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.schema.js';

/**
 * Every secret below is a distinctive sentinel so that an assertion can prove
 * it never appears in an error message. Using a realistic-looking value would
 * hide exactly the leak these tests exist to catch.
 */
const BASE64_32 = Buffer.alloc(32, 7).toString('base64');
const BASE64_24 = Buffer.alloc(24, 3).toString('base64');

const devBase = {
  DATABASE_URL: 'postgres://app_backend:pw@localhost:5432/etarkari',
  MIGRATION_DATABASE_URL: 'postgres://etarkari_owner:pw@localhost:5432/etarkari',
  JWT_ACCESS_SECRET: 'SENTINEL-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'SENTINEL-refresh-secret-0123456789abcdef',
  ENCRYPTION_KEY: BASE64_32,
  HMAC_KEY: 'SENTINEL-hmac-secret-0123456789abcdefgh',
};

/** Everything a production boot requires, so a test can remove exactly one thing. */
const prodBase: NodeJS.ProcessEnv = {
  ...devBase,
  NODE_ENV: 'production',
  REDIS_URL: 'redis://localhost:6379',
  COOKIE_SECURE: 'true',
  SWAGGER_ENABLED: 'false',
  SMS_PROVIDER: 'sparrow',
};

describe('validateEnv defaults', () => {
  it('fills safe development defaults', () => {
    const env = validateEnv({ NODE_ENV: 'development' });
    expect(env.PORT).toBe(4000);
    expect(env.DB_SSL).toBe(false);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.SMS_PROVIDER).toBe('log');
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.RUN_JOBS).toBe(true);
    expect(env.JWT_ISSUER).toBe('etarkari-api');
    expect(env.JWT_AUDIENCE).toBe('etarkari-clients');
    expect(env.ENCRYPTION_KEY_VERSION).toBe(1);
    expect(env.TOTP_ISSUER).toBe('E-Tarkari');
  });

  it('uses Nepal-mobile defaults that the database CHECK accepts', () => {
    const env = validateEnv({});
    const pattern = new RegExp(env.PHONE_ALLOWED_REGEX);
    expect(pattern.test('+9779812345678')).toBe(true);
    expect(pattern.test('+9779612345678')).toBe(true);
    expect(pattern.test('+9779712345678')).toBe(true);
    // Out of range, too short, missing country code.
    expect(pattern.test('+9779912345678')).toBe(false);
    expect(pattern.test('9812345678')).toBe(false);
    expect(pattern.test('+15551234567')).toBe(false);
  });

  it('parses booleans and numbers from strings instead of trusting truthiness', () => {
    const env = validateEnv({ PORT: '5000', DB_SSL: 'true', SWAGGER_ENABLED: 'false' });
    expect(env.PORT).toBe(5000);
    expect(env.DB_SSL).toBe(true);
    expect(env.SWAGGER_ENABLED).toBe(false);
  });

  it('rejects a boolean that is neither "true" nor "false"', () => {
    // `"0"`, `"no"` and `""` are all truthy strings; silently treating them as
    // true would enable COOKIE_SECURE or SWAGGER by accident.
    expect(() => validateEnv({ COOKIE_SECURE: 'yes' })).toThrow(/COOKIE_SECURE/);
    expect(() => validateEnv({ DB_SSL: '0' })).toThrow(/DB_SSL/);
  });

  it('splits CORS_ORIGINS into a trimmed array', () => {
    const env = validateEnv({
      CORS_ORIGINS: ' http://a.test , http://b.test ,',
      // Required once CORS_ORIGINS is customised: the default console origin is
      // not in the new list, and the schema refuses that rather than silently
      // configuring credentials for an unreachable origin.
      CONSOLE_ORIGINS: 'http://a.test',
    });
    expect(env.corsOrigins).toEqual(['http://a.test', 'http://b.test']);
  });

  it('splits CONSOLE_ORIGINS and keeps it a subset of CORS_ORIGINS', () => {
    const env = validateEnv({
      CORS_ORIGINS: 'http://admin.test,http://shop.test',
      CONSOLE_ORIGINS: 'http://admin.test',
    });
    expect(env.consoleOrigins).toEqual(['http://admin.test']);
    // The console is reachable and credentialled; the shop is not credentialled.
    expect(env.corsOrigins).toContain(env.consoleOrigins[0]);
  });

  it('defaults REDIS_KEY_PREFIX and allows disabling it with an empty string', () => {
    expect(validateEnv({}).REDIS_KEY_PREFIX).toBe('etarkari:');
    // A dedicated instance wants no namespacing, and '' is how that is said.
    expect(validateEnv({ REDIS_KEY_PREFIX: '' }).REDIS_KEY_PREFIX).toBe('');
  });
});

describe('validateEnv CORS consistency', () => {
  it('refuses a console origin that is not in the allowlist', () => {
    // A console origin outside CORS_ORIGINS can never be reached, so allowing
    // it to start would mean credentials are configured for an origin that
    // cannot call the API at all. Failing at boot is the honest outcome.
    expect(() =>
      validateEnv({
        CORS_ORIGINS: 'http://shop.test',
        CONSOLE_ORIGINS: 'http://admin.test',
      }),
    ).toThrow(/admin\.test.*not in CORS_ORIGINS/s);
  });

  it('accepts the defaults, which are self-consistent', () => {
    const env = validateEnv({});
    for (const origin of env.consoleOrigins) {
      expect(env.corsOrigins).toContain(origin);
    }
  });

  it('refuses a wildcard console origin even in production', () => {
    expect(() =>
      validateEnv({
        ...prodBase,
        CORS_ORIGINS: 'https://admin.example.com',
        CONSOLE_ORIGINS: '*',
      }),
    ).toThrow(/CONSOLE_ORIGINS/);
  });
});

describe('validateEnv failures', () => {
  it('refuses to boot when DATABASE_URL is missing at all in production', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
  });

  it('names every missing production variable in one pass', () => {
    // A boot that reports one problem at a time makes an operator do five
    // deploy cycles; all problems must come back together.
    let message = '';
    try {
      validateEnv({ NODE_ENV: 'production' });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'HMAC_KEY']) {
      expect(message).toContain(name);
    }
    expect(message).toMatch(/problem/);
  });

  it('refuses the dev fixed OTP in production', () => {
    expect(() => validateEnv({ ...prodBase, DEV_FIXED_OTP: '123456' })).toThrow(/DEV_FIXED_OTP/);
  });

  it('refuses a malformed dev OTP', () => {
    expect(() => validateEnv({ DEV_FIXED_OTP: '12345' })).toThrow(/DEV_FIXED_OTP/);
    expect(() => validateEnv({ DEV_FIXED_OTP: 'abcdef' })).toThrow(/DEV_FIXED_OTP/);
  });

  it('refuses swagger and log-SMS in production', () => {
    expect(() => validateEnv({ ...prodBase, SWAGGER_ENABLED: 'true' })).toThrow(/SWAGGER_ENABLED/);
    expect(() => validateEnv({ ...prodBase, SMS_PROVIDER: 'log' })).toThrow(/SMS_PROVIDER/);
  });

  it('refuses a CORS wildcard in production', () => {
    expect(() => validateEnv({ ...prodBase, CORS_ORIGINS: '*' })).toThrow(/CORS_ORIGINS/);
    expect(() => validateEnv({ ...prodBase, CORS_ORIGINS: 'https://a.test,*' })).toThrow(
      /CORS_ORIGINS/,
    );
  });

  it('refuses production without Redis, because the memory cache is per-process', () => {
    const { REDIS_URL: _omit, ...withoutRedis } = prodBase;
    expect(() => validateEnv(withoutRedis)).toThrow(/REDIS_URL/);
  });

  it('refuses production with insecure cookies', () => {
    expect(() => validateEnv({ ...prodBase, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
  });

  it('applies the production-shaped rules to staging, but not the Redis rule', () => {
    // Staging holds real customer data, so the development shortcuts go; it is
    // allowed a single instance without Redis.
    expect(() =>
      validateEnv({ ...prodBase, NODE_ENV: 'staging', DEV_FIXED_OTP: '123456' }),
    ).toThrow(/DEV_FIXED_OTP/);
    expect(() => validateEnv({ ...prodBase, NODE_ENV: 'staging', SMS_PROVIDER: 'log' })).toThrow(
      /SMS_PROVIDER/,
    );
    const staging = validateEnv({ ...prodBase, NODE_ENV: 'staging', REDIS_URL: undefined });
    expect(staging.NODE_ENV).toBe('staging');
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...devBase, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects an encryption key that is not exactly 32 bytes', () => {
    // 24 bytes would silently truncate or pad a real AES-256 key.
    expect(() => validateEnv({ ...devBase, ENCRYPTION_KEY: BASE64_24 })).toThrow(/ENCRYPTION_KEY/);
    expect(() =>
      validateEnv({ ...devBase, ENCRYPTION_KEY: Buffer.alloc(33, 9).toString('base64') }),
    ).toThrow(/ENCRYPTION_KEY/);
  });

  it('rejects an encryption key that is 32 characters but not base64', () => {
    expect(() => validateEnv({ ...devBase, ENCRYPTION_KEY: 'x'.repeat(32) })).toThrow(
      /ENCRYPTION_KEY/,
    );
  });

  it('rejects the same secret reused for two different purposes', () => {
    expect(() =>
      validateEnv({ ...devBase, JWT_REFRESH_SECRET: devBase.JWT_ACCESS_SECRET }),
    ).toThrow(/must differ from JWT_ACCESS_SECRET/);
    expect(() => validateEnv({ ...devBase, HMAC_KEY: devBase.JWT_ACCESS_SECRET })).toThrow(
      /must differ/,
    );
  });

  it('refuses to run with the migration role as the runtime role', () => {
    expect(() => validateEnv({ ...devBase, DATABASE_URL: devBase.MIGRATION_DATABASE_URL })).toThrow(
      /MIGRATION_DATABASE_URL/,
    );
  });

  it('rejects an OTP attempt cap the database would refuse', () => {
    // otp_codes.attempts has CHECK (attempts <= 10); 11 would make the
    // increment raise instead of returning "no row".
    expect(() => validateEnv({ OTP_MAX_VERIFY_ATTEMPTS: '11' })).toThrow(/OTP_MAX_VERIFY_ATTEMPTS/);
  });

  it('rejects an invalid PHONE_ALLOWED_REGEX instead of failing on first signup', () => {
    expect(() => validateEnv({ PHONE_ALLOWED_REGEX: '(unclosed' })).toThrow(/PHONE_ALLOWED_REGEX/);
  });

  it('accepts a fully configured production environment', () => {
    const env = validateEnv(prodBase);
    expect(env.NODE_ENV).toBe('production');
    expect(env.COOKIE_SECURE).toBe(true);
  });
});

describe('validateEnv never prints a value', () => {
  it('keeps every secret out of the boot error', () => {
    // A production boot with several deliberate faults. Each value below is a
    // sentinel; if any reaches the message, an operator's log has leaked it.
    const sentinels = {
      DB: 'SENTINEL-db-password-should-not-appear',
      JWT: 'SENTINEL-jwt-should-not-appear-0123456789',
      HMAC: 'SENTINEL-hmac-should-not-appear-0123456',
      SMS: 'SENTINEL-sms-key-should-not-appear',
    };

    let message = '';
    try {
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: `postgres://app_backend:${sentinels.DB}@localhost:5432/etarkari`,
        JWT_ACCESS_SECRET: sentinels.JWT,
        JWT_REFRESH_SECRET: sentinels.JWT,
        HMAC_KEY: sentinels.HMAC,
        SMS_API_KEY: sentinels.SMS,
        SMS_PROVIDER: 'log',
        SWAGGER_ENABLED: 'true',
      });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toBe('');
    for (const [name, value] of Object.entries(sentinels)) {
      expect(message, `${name} leaked into the boot error`).not.toContain(value);
    }
    // The variable names themselves are the useful part, so they must survive.
    expect(message).toContain('SMS_PROVIDER');
    expect(message).toContain('SWAGGER_ENABLED');
  });

  it('never echoes a rejected value for a malformed number', () => {
    let message = '';
    try {
      validateEnv({ PORT: 'SENTINEL-not-a-port' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('PORT');
    expect(message).not.toContain('SENTINEL');
  });
});
