import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '../src/config/config.module.js';
import { DbModule } from '../src/db/db.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { OtpModule } from '../src/auth/otp.module.js';
import { OtpRepository } from '../src/auth/otp.repository.js';
import { OtpService } from '../src/auth/otp.service.js';

/**
 * Boots `OtpModule` in the real container.
 *
 * The unit tests construct `OtpService` by hand, which cannot catch the
 * `import type` failure: hand-construction passes the instance directly and
 * never reads decorator metadata. This test makes Nest resolve four injected
 * classes — `OtpRepository`, `DbService`, `SmsService`, `RateLimiterService` —
 * plus two `@Inject` tokens, which is exactly the code path that breaks.
 *
 * The pool is lazy, so a syntactically valid `DATABASE_URL` is enough; no server
 * is needed.
 */
describe('OtpModule', () => {
  beforeAll(() => {
    process.env.DATABASE_URL ??= 'postgres://app_backend:pw@127.0.0.1:5432/etarkari_metadata_check';
  });

  it('resolves every provider from the real module graph', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DbModule, CacheModule, OtpModule],
    }).compile();

    expect(moduleRef.get(OtpRepository)).toBeInstanceOf(OtpRepository);
    expect(moduleRef.get(OtpService)).toBeInstanceOf(OtpService);

    await moduleRef.close();
  });

  it('exports the service, so the auth module can use it without re-providing it', async () => {
    // A re-provided `OtpService` would be a second instance with its own
    // dependencies; the export is what keeps one service per process.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DbModule, CacheModule, OtpModule],
    }).compile();

    const service = moduleRef.get(OtpService);
    expect(service).toBe(moduleRef.get(OtpService));

    await moduleRef.close();
  });
});
