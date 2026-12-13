import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppConfig, ConfigModule } from '../src/config/config.module.js';
import { DbModule } from '../src/db/db.module.js';
import { DbService } from '../src/db/db.service.js';

/**
 * Dependency injection is resolved from decorator metadata, which behaves
 * differently in an ESM project: a class imported with `import type` is erased
 * at build time, so the constructor parameter's metadata becomes `Function` and
 * Nest fails at boot with "Nest can't resolve dependencies of X".
 *
 * TypeScript is happy and the unit tests are happy; the failure only appears
 * when the process actually starts. This test builds the real module graph, so
 * that class of mistake fails in CI instead of on a deploy.
 *
 * It deliberately does NOT stub DbService. Stubbing the provider would make the
 * test pass even with a broken import, which is exactly the bug it exists to
 * catch — that mistake was made once while writing this file.
 */

describe('module graph', () => {
  it('constructs DbService from a real AppConfig, so its metadata resolves', async () => {
    // DATABASE_URL is required for construction, and this test must not need a
    // running server: the pool is lazy, so a syntactically valid URL is enough.
    process.env.DATABASE_URL ??= 'postgres://app_backend:pw@127.0.0.1:5432/etarkari_metadata_check';

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DbModule],
    }).compile();

    const db = moduleRef.get(DbService);
    expect(db).toBeInstanceOf(DbService);
    // The constructor ran, which is what proves the injected type resolved.
    expect(db.poolStats.total).toBe(0);

    await db.onApplicationShutdown();
    await moduleRef.close();
  });

  it('exposes the validated environment through AppConfig', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ConfigModule] }).compile();
    const config = moduleRef.get(AppConfig);

    // A value the schema fills by default, proving validation actually ran.
    expect(config.PORT).toBeTypeOf('number');
    expect(config.NODE_ENV).toMatch(/^(development|test|staging|production)$/);
    expect(config.corsOrigins.length).toBeGreaterThan(0);

    await moduleRef.close();
  });

  it('refuses to construct DbService without DATABASE_URL', async () => {
    // The failure must be a readable message, not a pool that throws later on
    // the first request.
    const { DbService: Service } = await import('../src/db/db.service.js');
    const config = { DATABASE_URL: undefined } as unknown as AppConfig;
    expect(() => new Service(config)).toThrow(/DATABASE_URL/);
  });
});
