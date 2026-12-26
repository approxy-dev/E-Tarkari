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
  APP_URL: 'https://api.example.invalid',
  CORS_ORIGINS: 'https://shop.example.invalid,https://console.example.invalid',
  CONSOLE_ORIGINS: 'https://console.example.invalid',
  WEB_ORIGINS: 'https://shop.example.invalid',
  SMS_PROVIDER: 'sparrow',
  SMS_VERIFICATION_ENABLED: 'true',
  SMTP_USER: 'approxydev@gmail.com',
  SMTP_PASS: 'example-app-password',
  SMTP_FROM: 'E-Tarkari <approxydev@gmail.com>',
  // Sparrow boot-requires token + sender id (T11.05).
  SMS_API_KEY: 'example-sparrow-token',
  SMS_SENDER_ID: 'ETARKARI',
  // Production refuses the log push adapter (T7.07); expo is the
  // live adapter and needs no credential by default.
  PUSH_PROVIDER: 'expo',
  // Production refuses the local storage adapter (T3.02), so the
  // production-shaped base carries the full S3 set.
  STORAGE_PROVIDER: 's3',
  S3_ENDPOINT: 'https://storage.example.invalid',
  S3_REGION: 'example-1',
  S3_BUCKET: 'example-bucket',
  S3_ACCESS_KEY_ID: 'example-access-key',
  S3_SECRET_ACCESS_KEY: 'example-secret-key',
};

describe('validateEnv defaults', () => {
  it('fills safe development defaults', () => {
    const env = validateEnv({ NODE_ENV: 'development' });
    expect(env.PORT).toBe(4000);
    expect(env.DB_SSL).toBe(false);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.SMS_PROVIDER).toBe('log');
    expect(env.PUSH_PROVIDER).toBe('log');
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.RUN_JOBS).toBe(true);
    // Timer is the default scheduler even in production: Redis stays
    // for OTP/rate-limit/cache and queue polling cannot burn a
    // metered quota (2026-12-26).
    expect(env.JOB_RUNNER).toBe('timer');
    expect(validateEnv(prodBase).JOB_RUNNER).toBe('timer');
    expect(env.JWT_ISSUER).toBe('etarkari-api');
    expect(env.JWT_AUDIENCE).toBe('etarkari-clients');
    expect(env.ENCRYPTION_KEY_VERSION).toBe(1);
    expect(env.TOTP_ISSUER).toBe('E-Tarkari');
    expect(env.STORAGE_PROVIDER).toBe('local');
    expect(env.STORAGE_LOCAL_DIR).toBe('.local-storage');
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
      // Required once CORS_ORIGINS is customised: the default console/web
      // origins are not in the new list, and the schema refuses that rather
      // than silently configuring credentials for an unreachable origin.
      CONSOLE_ORIGINS: 'http://a.test',
      WEB_ORIGINS: 'http://b.test',
    });
    expect(env.corsOrigins).toEqual(['http://a.test', 'http://b.test']);
  });

  it('splits CONSOLE_ORIGINS and keeps it a subset of CORS_ORIGINS', () => {
    const env = validateEnv({
      CORS_ORIGINS: 'http://admin.test,http://shop.test',
      CONSOLE_ORIGINS: 'http://admin.test',
      WEB_ORIGINS: 'http://shop.test',
    });
    expect(env.consoleOrigins).toEqual(['http://admin.test']);
    // Both cookie surfaces are reachable and credentialled (T8.02: the
    // shop joined the console as a cookie-authenticated origin).
    expect(env.webOrigins).toEqual(['http://shop.test']);
    expect(env.corsOrigins).toContain(env.consoleOrigins[0]);
    expect(env.corsOrigins).toContain(env.webOrigins[0]);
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
        WEB_ORIGINS: 'http://shop.test',
      }),
    ).toThrow(/admin\.test.*not in CORS_ORIGINS/s);
  });

  it('accepts the defaults, which are self-consistent', () => {
    const env = validateEnv({});
    for (const origin of [...env.consoleOrigins, ...env.webOrigins]) {
      expect(env.corsOrigins).toContain(origin);
    }
  });

  it('refuses a wildcard console origin even in production', () => {
    expect(() =>
      validateEnv({
        ...prodBase,
        CORS_ORIGINS: 'https://admin.example.com',
        CONSOLE_ORIGINS: '*',
        WEB_ORIGINS: 'https://admin.example.com',
      }),
    ).toThrow(/CONSOLE_ORIGINS/);
  });

  it('refuses a web origin that is not in the allowlist (T8.02)', () => {
    expect(() =>
      validateEnv({
        CORS_ORIGINS: 'http://admin.test',
        CONSOLE_ORIGINS: 'http://admin.test',
        WEB_ORIGINS: 'http://shop.test',
      }),
    ).toThrow(/shop\.test.*not in CORS_ORIGINS/s);
  });

  it('refuses a wildcard web origin in production (T8.02)', () => {
    expect(() =>
      validateEnv({
        ...prodBase,
        CORS_ORIGINS: 'https://shop.example.com',
        CONSOLE_ORIGINS: 'https://shop.example.com',
        WEB_ORIGINS: '*',
      }),
    ).toThrow(/WEB_ORIGINS/);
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

  it('refuses log push in production and staging, accepts the stubs', () => {
    expect(() => validateEnv({ ...prodBase, PUSH_PROVIDER: 'log' })).toThrow(
      /PUSH_PROVIDER.*log is not allowed/s,
    );
    expect(() => validateEnv({ ...prodBase, NODE_ENV: 'staging', PUSH_PROVIDER: 'log' })).toThrow(
      /PUSH_PROVIDER/,
    );
    // The stubs boot (fail-loud at send, like SMS sparrow/aakash):
    // a deployment that cannot push yet must say so, not refuse
    // to serve everything else.
    expect(validateEnv({ ...prodBase, PUSH_PROVIDER: 'expo' }).PUSH_PROVIDER).toBe('expo');
    expect(validateEnv({ ...prodBase, PUSH_PROVIDER: 'fcm' }).PUSH_PROVIDER).toBe('fcm');
    expect(() => validateEnv({ PUSH_PROVIDER: 'carrier-pigeon' })).toThrow(/PUSH_PROVIDER/);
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

  it('refuses an https REST URL as REDIS_URL, which would 429 every login', () => {
    expect(() => validateEnv({ ...prodBase, REDIS_URL: 'https://example.upstash.io' })).toThrow(
      /REDIS_URL.*rediss:\/\//,
    );
    expect(
      validateEnv({ ...prodBase, REDIS_URL: 'rediss://default:secret@example.upstash.io:6379' })
        .REDIS_URL,
    ).toContain('rediss://');
  });

  it('JOB_RUNNER=bullmq is opt-in and requires REDIS_URL', () => {
    expect(validateEnv({ ...prodBase, JOB_RUNNER: 'bullmq' }).JOB_RUNNER).toBe('bullmq');
    expect(validateEnv({ JOB_RUNNER: 'timer' }).JOB_RUNNER).toBe('timer');
    // Even outside production: an explicit bullmq with nowhere to queue
    // must refuse loudly, not silently fall back to timers.
    expect(() => validateEnv({ JOB_RUNNER: 'bullmq' })).toThrow(/JOB_RUNNER.*REDIS_URL/);
    expect(() => validateEnv({ JOB_RUNNER: 'cron' })).toThrow(/JOB_RUNNER/);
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

  it('accepts a keyring with only the current key', () => {
    const env = validateEnv({ ...devBase });
    expect(env.ENCRYPTION_KEY_PREVIOUS).toEqual([]);
    expect(env.ENCRYPTION_KEY_PREVIOUS_VERSIONS).toEqual([]);
  });

  it('defaults TZ to Nepal, because a UTC day boundary is 05:45 local', () => {
    expect(validateEnv({ ...devBase }).TZ).toBe('Asia/Kathmandu');
  });

  it('accepts any timezone the runtime knows', () => {
    for (const zone of ['UTC', 'Asia/Kathmandu', 'Asia/Kolkata', 'America/New_York']) {
      expect(validateEnv({ ...devBase, TZ: zone }).TZ).toBe(zone);
    }
  });

  it('refuses a timezone that does not exist, rather than failing inside a request', () => {
    // A misspelled zone would throw at the first `Intl.DateTimeFormat`, which is
    // inside the SMS budget check — a 500 on every OTP request instead of a boot
    // failure. Verified against ICU: `Asia/Katmandu` is a real alias and
    // `+05:45` is a valid offset zone, so neither belongs in this list.
    for (const zone of ['Nepal', '', 'asia/kathmandu ', 'Mars/Olympus', 'Asia/Kathmandoo']) {
      expect(() => validateEnv({ ...devBase, TZ: zone }), JSON.stringify(zone)).toThrow(
        /IANA timezone/,
      );
    }
  });

  it('parses a previous-key keyring with matching versions in the same order', () => {
    // Parallel comma-separated lists, because a map would need its own parser
    // and a second format to get wrong.
    const first = Buffer.alloc(32, 1).toString('base64');
    const second = Buffer.alloc(32, 2).toString('base64');
    const env = validateEnv({
      ...devBase,
      ENCRYPTION_KEY_VERSION: '3',
      ENCRYPTION_KEY_PREVIOUS: `${first}, ${second}`,
      ENCRYPTION_KEY_PREVIOUS_VERSIONS: '1, 2',
    });
    expect(env.ENCRYPTION_KEY_PREVIOUS).toEqual([first, second]);
    expect(env.ENCRYPTION_KEY_PREVIOUS_VERSIONS).toEqual([1, 2]);
  });

  it('refuses a keyring whose keys and versions do not line up', () => {
    // A misaligned list would pair key 1 with version 2 and strand the rows
    // written with either.
    expect(() =>
      validateEnv({
        ...devBase,
        ENCRYPTION_KEY_VERSION: '3',
        ENCRYPTION_KEY_PREVIOUS: `${Buffer.alloc(32, 1).toString('base64')},${Buffer.alloc(32, 2).toString('base64')}`,
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: '1',
      }),
    ).toThrow(/ENCRYPTION_KEY_PREVIOUS/);
  });

  it('refuses the current version listed as a previous version', () => {
    expect(() =>
      validateEnv({
        ...devBase,
        ENCRYPTION_KEY_VERSION: '2',
        ENCRYPTION_KEY_PREVIOUS: Buffer.alloc(32, 5).toString('base64'),
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: '2',
      }),
    ).toThrow(/cannot be both/);
  });

  it('refuses a duplicated previous version', () => {
    expect(() =>
      validateEnv({
        ...devBase,
        ENCRYPTION_KEY_VERSION: '3',
        ENCRYPTION_KEY_PREVIOUS: `${Buffer.alloc(32, 1).toString('base64')},${Buffer.alloc(32, 2).toString('base64')}`,
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: '1,1',
      }),
    ).toThrow(/more than once/);
  });

  it('refuses a previous key that is not 32 bytes', () => {
    // A short or malformed key would pass config and fail only at the first
    // decryption, which for a TOTP secret means the account cannot log in.
    for (const bad of ['not-base64!', BASE64_24, 'x'.repeat(32)]) {
      expect(
        () =>
          validateEnv({
            ...devBase,
            ENCRYPTION_KEY_VERSION: '3',
            ENCRYPTION_KEY_PREVIOUS: bad,
            ENCRYPTION_KEY_PREVIOUS_VERSIONS: '1',
          }),
        bad,
      ).toThrow(/32-byte base64/);
    }
  });

  it('treats an empty keyring as unconfigured rather than malformed', () => {
    // `.env.example` ships both variables blank so an operator sees them. That
    // must mean "no previous keys", not an error.
    const env = validateEnv({
      ...devBase,
      ENCRYPTION_KEY_PREVIOUS: '',
      ENCRYPTION_KEY_PREVIOUS_VERSIONS: '',
    });
    expect(env.ENCRYPTION_KEY_PREVIOUS).toEqual([]);
  });

  it('refuses previous keys without a current key', () => {
    // Previous keys exist only to decrypt; without a current key there is
    // nothing to encrypt new values with.
    expect(() =>
      validateEnv({
        ...devBase,
        ENCRYPTION_KEY: undefined,
        ENCRYPTION_KEY_VERSION: '2',
        ENCRYPTION_KEY_PREVIOUS: Buffer.alloc(32, 1).toString('base64'),
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: '1',
      }),
    ).toThrow(/ENCRYPTION_KEY/);
  });

  it('refuses a previous version outside one byte', () => {
    expect(() =>
      validateEnv({
        ...devBase,
        ENCRYPTION_KEY_VERSION: '9',
        ENCRYPTION_KEY_PREVIOUS: Buffer.alloc(32, 1).toString('base64'),
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: '256',
      }),
    ).toThrow(/between 1 and 255/);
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
        SMS_VERIFICATION_ENABLED: 'true',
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

describe('validateEnv object storage (T3.02)', () => {
  it('refuses the local adapter in production and staging', () => {
    expect(() => validateEnv({ ...prodBase, STORAGE_PROVIDER: 'local' })).toThrow(
      /STORAGE_PROVIDER.*local is not allowed/s,
    );
    expect(() =>
      validateEnv({ ...prodBase, NODE_ENV: 'staging', STORAGE_PROVIDER: 'local' }),
    ).toThrow(/STORAGE_PROVIDER/);
    expect(() =>
      validateEnv({ ...prodBase, NODE_ENV: 'staging', SWAGGER_ENABLED: 'true' }),
    ).toThrow(/SWAGGER_ENABLED/);
    expect(() => validateEnv({ ...prodBase, NODE_ENV: 'staging', COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() => validateEnv({ ...prodBase, CORS_ORIGINS: 'http://localhost:3000' })).toThrow(
      /CORS_ORIGINS/,
    );
    expect(() => validateEnv({ ...prodBase, APP_URL: 'http://localhost:4000' })).toThrow(/APP_URL/);
    expect(() => validateEnv({ ...devBase, JWT_ACCESS_TTL_SECONDS: '7200' })).toThrow(
      /JWT_ACCESS_TTL_SECONDS/,
    );
    expect(() => validateEnv({ ...devBase, OTP_TTL_SECONDS: '3600' })).toThrow(/OTP_TTL_SECONDS/);
  });

  it('refuses s3 without the full S3_* set, naming each missing variable', () => {
    let message = '';
    try {
      validateEnv({ STORAGE_PROVIDER: 's3', S3_BUCKET: 'only-this-one' });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of ['S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      expect(message).toContain(name);
    }
    expect(message).not.toContain('only-this-one');
  });

  it('accepts s3 with the full set, public base URL optional', () => {
    const env = validateEnv({
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://storage.example.invalid',
      S3_REGION: 'example-1',
      S3_BUCKET: 'example-bucket',
      S3_ACCESS_KEY_ID: 'example-access-key',
      S3_SECRET_ACCESS_KEY: 'example-secret-key',
    });
    expect(env.STORAGE_PROVIDER).toBe('s3');
    expect(env.S3_PUBLIC_BASE_URL).toBeUndefined();
  });

  it('defaults the T11.04 storage knobs and accepts the split-bucket layout', () => {
    const base = {
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://storage.example.invalid',
      S3_REGION: 'example-1',
      S3_BUCKET: 'example-private',
      S3_ACCESS_KEY_ID: 'example-access-key',
      S3_SECRET_ACCESS_KEY: 'example-secret-key',
    };
    const env = validateEnv(base);
    expect(env.S3_PUBLIC_BUCKET).toBeUndefined();
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.S3_SIGNED_DOWNLOAD_TTL_SECONDS).toBe(300);

    const split = validateEnv({
      ...base,
      S3_PUBLIC_BUCKET: 'example-public',
      S3_FORCE_PATH_STYLE: 'true',
      S3_SIGNED_DOWNLOAD_TTL_SECONDS: '120',
    });
    expect(split.S3_PUBLIC_BUCKET).toBe('example-public');
    expect(split.S3_FORCE_PATH_STYLE).toBe(true);
    expect(split.S3_SIGNED_DOWNLOAD_TTL_SECONDS).toBe(120);
  });

  it('refuses naming the private bucket as the public bucket', () => {
    expect(() =>
      validateEnv({
        STORAGE_PROVIDER: 's3',
        S3_ENDPOINT: 'https://storage.example.invalid',
        S3_REGION: 'example-1',
        S3_BUCKET: 'same-bucket',
        S3_PUBLIC_BUCKET: 'same-bucket',
        S3_ACCESS_KEY_ID: 'example-access-key',
        S3_SECRET_ACCESS_KEY: 'example-secret-key',
      }),
    ).toThrow(/S3_PUBLIC_BUCKET/);
  });

  it('refuses a plaintext S3 endpoint outside loopback, allows loopback MinIO', () => {
    const base = {
      STORAGE_PROVIDER: 's3',
      S3_REGION: 'example-1',
      S3_BUCKET: 'example-private',
      S3_ACCESS_KEY_ID: 'example-access-key',
      S3_SECRET_ACCESS_KEY: 'example-secret-key',
    };
    expect(() => validateEnv({ ...base, S3_ENDPOINT: 'http://storage.example.invalid' })).toThrow(
      /S3_ENDPOINT/,
    );
    expect(validateEnv({ ...base, S3_ENDPOINT: 'http://127.0.0.1:9000' }).S3_ENDPOINT).toBe(
      'http://127.0.0.1:9000',
    );
  });

  it('caps the signed-download TTL at five minutes (roadmap §8)', () => {
    expect(() => validateEnv({ S3_SIGNED_DOWNLOAD_TTL_SECONDS: '301' })).toThrow(
      /S3_SIGNED_DOWNLOAD_TTL_SECONDS/,
    );
    expect(() => validateEnv({ S3_SIGNED_DOWNLOAD_TTL_SECONDS: '10' })).toThrow(
      /S3_SIGNED_DOWNLOAD_TTL_SECONDS/,
    );
  });

  it('refuses a malformed S3 endpoint without echoing it', () => {
    let message = '';
    try {
      validateEnv({ STORAGE_PROVIDER: 's3', S3_ENDPOINT: 'SENTINEL-not-a-url' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('S3_ENDPOINT');
    expect(message).not.toContain('SENTINEL');
  });
});

describe('validateEnv payment providers (T5.03, live T11.05)', () => {
  it('defaults both providers to disabled', () => {
    const env = validateEnv({ NODE_ENV: 'development' });
    expect(env.ESEWA_ENABLED).toBe(false);
    expect(env.KHALTI_ENABLED).toBe(false);
  });

  it('refuses enabling eSewa without credentials, naming each missing variable', () => {
    let message = '';
    try {
      validateEnv({ ESEWA_ENABLED: 'true', ESEWA_MERCHANT_ID: 'SENTINEL-merchant' });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of [
      'ESEWA_SECRET_KEY',
      'ESEWA_FORM_URL',
      'ESEWA_STATUS_URL',
      'ESEWA_CALLBACK_URL',
    ]) {
      expect(message).toContain(name);
    }
    expect(message).not.toContain('SENTINEL');
  });

  it('refuses enabling Khalti with no credentials at all, naming all four', () => {
    let message = '';
    try {
      validateEnv({ KHALTI_ENABLED: 'true' });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of [
      'KHALTI_SECRET_KEY',
      'KHALTI_BASE_URL',
      'KHALTI_CALLBACK_URL',
      'KHALTI_WEBSITE_URL',
    ]) {
      expect(message).toContain(name);
    }
  });

  it('accepts an enabled provider with the full https set', () => {
    const env = validateEnv({
      ESEWA_ENABLED: 'true',
      ESEWA_MERCHANT_ID: 'example-merchant',
      ESEWA_SECRET_KEY: 'example-secret',
      ESEWA_FORM_URL: 'https://provider.example.invalid/api/epay/main/v2/form',
      ESEWA_STATUS_URL: 'https://provider.example.invalid/api/epay/transaction/status/',
      ESEWA_CALLBACK_URL: 'https://api.example.invalid/api/v1/webhooks/payments/esewa/return',
    });
    expect(env.ESEWA_ENABLED).toBe(true);
  });

  it('refuses plaintext provider URLs when enabled, loopback excepted', () => {
    expect(() =>
      validateEnv({
        KHALTI_ENABLED: 'true',
        KHALTI_SECRET_KEY: 'example-secret',
        KHALTI_BASE_URL: 'http://provider.example.invalid',
        KHALTI_CALLBACK_URL: 'https://api.example.invalid/api/v1/webhooks/payments/khalti/return',
        KHALTI_WEBSITE_URL: 'https://web.example.invalid',
      }),
    ).toThrow(/KHALTI_BASE_URL.*https/s);
    const env = validateEnv({
      KHALTI_ENABLED: 'true',
      KHALTI_SECRET_KEY: 'example-secret',
      KHALTI_BASE_URL: 'http://localhost:9999',
      KHALTI_CALLBACK_URL: 'http://127.0.0.1:4000/api/v1/webhooks/payments/khalti/return',
      KHALTI_WEBSITE_URL: 'http://localhost:3000',
    });
    expect(env.KHALTI_ENABLED).toBe(true);
  });

  it('refuses sparrow without token/sender, naming both (T11.05)', () => {
    let message = '';
    try {
      validateEnv({ SMS_PROVIDER: 'sparrow', SMS_API_KEY: '', SMS_SENDER_ID: '' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('SMS_API_KEY');
    expect(message).toContain('SMS_SENDER_ID');
    const env = validateEnv({
      SMS_PROVIDER: 'sparrow',
      SMS_VERIFICATION_ENABLED: 'true',
      SMTP_USER: 'approxydev@gmail.com',
      SMTP_PASS: 'example-app-password',
      SMTP_FROM: 'E-Tarkari <approxydev@gmail.com>',
      SMS_API_KEY: 'example-token',
      SMS_SENDER_ID: 'ETARKARI',
    });
    expect(env.SPARROW_BASE_URL).toBe('http://api.sparrowsms.com/v2/sms/');
  });

  it('allows credentials while disabled (pre-provisioning)', () => {
    const env = validateEnv({
      ESEWA_MERCHANT_ID: 'example-merchant',
      ESEWA_SECRET_KEY: 'example-secret',
    });
    expect(env.ESEWA_ENABLED).toBe(false);
  });
});

describe('observability config (T11.07)', () => {
  it('defaults to disabled Sentry, log-fallback alerts, documented thresholds', () => {
    const env = validateEnv({});
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.SENTRY_SAMPLE_RATE).toBe(1);
    expect(env.ALERT_WEBHOOK_URL).toBeUndefined();
    expect(env.ALERT_COOLDOWN_MINUTES).toBe(60);
    expect(env.ALERT_LOW_STOCK_COUNT).toBe(10);
    expect(env.ALERT_QUEUE_DEPTH).toBe(50);
    // Empty reads as unset, like the other optional providers.
    expect(validateEnv({ SENTRY_DSN: '', ALERT_WEBHOOK_URL: '' }).SENTRY_DSN).toBeUndefined();
  });

  it('accepts a real DSN and refuses a pasted project URL without echoing it', () => {
    const env = validateEnv({
      SENTRY_DSN: 'https://SENTINEL-dsn-key@o42.ingest.example.invalid/4501',
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_RELEASE: 'v1.2.3',
      SENTRY_SAMPLE_RATE: '0.25',
    });
    expect(env.SENTRY_ENVIRONMENT).toBe('staging');
    expect(env.SENTRY_SAMPLE_RATE).toBe(0.25);

    let message = '';
    try {
      validateEnv({
        SENTRY_DSN: 'https://sentry.example.invalid/organizations/SENTINEL-org/projects/api/',
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('SENTRY_DSN');
    expect(message).not.toContain('SENTINEL-org');
    expect(() => validateEnv({ SENTRY_SAMPLE_RATE: '1.5' })).toThrow(/SENTRY_SAMPLE_RATE/);
  });

  it('refuses a plaintext alert webhook outside loopback', () => {
    expect(() => validateEnv({ ALERT_WEBHOOK_URL: 'http://bridge.example.invalid/hook' })).toThrow(
      /ALERT_WEBHOOK_URL.*https/s,
    );
    const env = validateEnv({
      ALERT_WEBHOOK_URL: 'http://127.0.0.1:9999/hook',
      ALERT_WEBHOOK_TOKEN: 'example-token',
      ALERT_COOLDOWN_MINUTES: '15',
    });
    expect(env.ALERT_COOLDOWN_MINUTES).toBe(15);
  });
});

describe('email-only verification boot', () => {
  it('accepts production with email OTP and SMS disabled, no Sparrow', () => {
    const env = validateEnv({
      ...prodBase,
      SMS_PROVIDER: 'log',
      SMS_VERIFICATION_ENABLED: 'false',
      EMAIL_VERIFICATION_ENABLED: 'true',
      SMS_API_KEY: '',
      SMS_SENDER_ID: '',
    });
    expect(env.EMAIL_VERIFICATION_ENABLED).toBe(true);
    expect(env.SMS_VERIFICATION_ENABLED).toBe(false);
    expect(env.SMTP_HOST).toBe('smtp.gmail.com');
    expect(env.SMTP_PORT).toBe(587);
  });

  it('refuses production email verification without any mail provider', () => {
    expect(() => validateEnv({ ...prodBase, SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' })).toThrow(
      /BREVO_API_KEY[\s\S]*SMTP_USER/,
    );
  });

  it('accepts production email verification on Brevo alone, no SMTP', () => {
    const env = validateEnv({
      ...prodBase,
      SMTP_USER: '',
      SMTP_PASS: '',
      SMTP_FROM: '',
      BREVO_API_KEY: 'example-brevo-key',
      EMAIL_FROM: 'E-Tarkari <approxydev@gmail.com>',
    });
    expect(env.BREVO_API_KEY).toBe('example-brevo-key');
    expect(env.SMTP_USER).toBeUndefined();
  });

  it('refuses a Brevo key with no sender, and a malformed EMAIL_FROM', () => {
    expect(() =>
      validateEnv({ ...prodBase, SMTP_FROM: '', BREVO_API_KEY: 'example-brevo-key' }),
    ).toThrow(/EMAIL_FROM/);
    expect(() => validateEnv({ EMAIL_FROM: 'not-an-address' })).toThrow(/EMAIL_FROM/);
  });

  it('refuses both channels disabled', () => {
    expect(() =>
      validateEnv({
        EMAIL_VERIFICATION_ENABLED: 'false',
        SMS_VERIFICATION_ENABLED: 'false',
      }),
    ).toThrow(/verification channel/);
  });
});

describe('whatsapp verification config', () => {
  it('boots with WhatsApp absent entirely; template lang defaults en_US', () => {
    const env = validateEnv({
      WHATSAPP_PHONE_NUMBER_ID: '',
      WHATSAPP_ACCESS_TOKEN: '',
      WHATSAPP_OTP_TEMPLATE_NAME: '',
    });
    expect(env.WHATSAPP_PHONE_NUMBER_ID).toBeUndefined();
    expect(env.WHATSAPP_ACCESS_TOKEN).toBeUndefined();
    expect(env.WHATSAPP_OTP_TEMPLATE_NAME).toBeUndefined();
    expect(env.WHATSAPP_OTP_TEMPLATE_LANG).toBe('en_US');
  });

  it('refuses partial WhatsApp config naming each missing variable', () => {
    expect(() => validateEnv({ WHATSAPP_ACCESS_TOKEN: 'SENTINEL-whatsapp-token' })).toThrow(
      /WHATSAPP_PHONE_NUMBER_ID[\s\S]*WHATSAPP_OTP_TEMPLATE_NAME/,
    );
    // The token value itself never appears in the boot error.
    try {
      validateEnv({ WHATSAPP_ACCESS_TOKEN: 'SENTINEL-whatsapp-token' });
      throw new Error('expected boot refusal');
    } catch (error) {
      expect((error as Error).message).not.toContain('SENTINEL-whatsapp-token');
    }
  });

  it('accepts the full WhatsApp set as the only verification channel', () => {
    const env = validateEnv({
      EMAIL_VERIFICATION_ENABLED: 'false',
      SMS_VERIFICATION_ENABLED: 'false',
      WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
      WHATSAPP_ACCESS_TOKEN: 'example-token',
      WHATSAPP_OTP_TEMPLATE_NAME: 'etarkari_otp',
      WHATSAPP_OTP_TEMPLATE_LANG: 'en',
    });
    expect(env.WHATSAPP_OTP_TEMPLATE_NAME).toBe('etarkari_otp');
    expect(env.WHATSAPP_OTP_TEMPLATE_LANG).toBe('en');
  });
});
