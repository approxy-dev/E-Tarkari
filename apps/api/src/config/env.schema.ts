import { z } from 'zod';

/**
 * Environment schema. The API refuses to boot with bad config (Playbook 0.5):
 * missing or malformed variables stop the process with a readable message instead
 * of failing at the first customer request.
 */

const port = z.coerce.number().int().min(1).max(65535);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: port.default(4000),
    /** Public base URL, used in links and CORS defaults. */
    APP_URL: z.string().url().default('http://localhost:4000'),

    /**
     * DATABASE_URL is the app_backend role (least privilege).
     * MIGRATION_DATABASE_URL is the owner role and is only read by migration scripts.
     * They must never be the same role in production (Playbook 1.1).
     */
    DATABASE_URL: z.string().min(1).optional(),
    MIGRATION_DATABASE_URL: z.string().min(1).optional(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DB_SSL: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    REDIS_URL: z.string().min(1).optional(),

    JWT_ACCESS_SECRET: z.string().min(32).optional(),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

    /** 32-byte key, base64. Used for AES-256-GCM (KYC numbers) and OTP hashing. */
    ENCRYPTION_KEY: z.string().min(32).optional(),
    HMAC_KEY: z.string().min(32).optional(),

    CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),

    SMS_PROVIDER: z.enum(['log', 'sparrow', 'aakash']).default('log'),
    SMS_API_KEY: z.string().optional(),
    SMS_SENDER_ID: z.string().optional(),

    /** Dev/staging only. Production validation rejects any value here. */
    DEV_FIXED_OTP: z.string().length(6).optional(),

    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
    SENTRY_DSN: z.string().url().optional(),

    SWAGGER_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
  })
  .superRefine((value, ctx) => {
    const production = value.NODE_ENV === 'production';

    if (production) {
      const required: Array<keyof typeof value> = [
        'DATABASE_URL',
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'ENCRYPTION_KEY',
        'HMAC_KEY',
      ];
      for (const key of required) {
        if (!value[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${String(key)} is required when NODE_ENV=production`,
          });
        }
      }
      if (value.DEV_FIXED_OTP) {
        ctx.addIssue({
          code: 'custom',
          path: ['DEV_FIXED_OTP'],
          message: 'DEV_FIXED_OTP must never be set in production',
        });
      }
      if (value.SWAGGER_ENABLED) {
        ctx.addIssue({
          code: 'custom',
          path: ['SWAGGER_ENABLED'],
          message: 'Swagger must be disabled in production',
        });
      }
      if (value.SMS_PROVIDER === 'log') {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_PROVIDER'],
          message: 'SMS_PROVIDER=log is not allowed in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Parses and validates the environment. Throws a readable, grouped error. */
export function validateEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (parsed.success) return parsed.data;

  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${details}\n\nSee .env.example.`);
}
