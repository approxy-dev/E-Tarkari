import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { CACHE_STORE, type CacheStore } from '../src/cache/cache-store.js';
import { MemoryCacheStore } from '../src/cache/memory.store.js';
import { AppConfig, ConfigModule } from '../src/config/config.module.js';
import { DbModule } from '../src/db/db.module.js';
import { DbService } from '../src/db/db.service.js';
import { CacheModule } from '../src/cache/cache.module.js';
// The real controller, not a copy of its logic: a duplicate would keep passing
// after the controller itself was changed.
import { HealthModule } from '../src/modules/health/health.module.js';

/**
 * T2.07 acceptance over real HTTP.
 *
 * The spec names one case that cannot be produced with a working cache: "returns
 * 503 when the cache ping fails". With no Redis the memory adapter always pings
 * true, so the failure is injected through the `CacheStore` port — which is the
 * interface the controller depends on, so the real code path runs unchanged.
 *
 * `DbService` is replaced because a readiness probe is about reporting the state
 * of dependencies, and a real database would make this suite depend on one.
 */

/** A cache that is configured but unreachable: `ping()` says so. */
class FailingCacheStore implements CacheStore {
  async get(): Promise<string | null> {
    return null;
  }
  async set(): Promise<void> {}
  async del(): Promise<void> {}
  async mget(): Promise<(string | null)[]> {
    return [];
  }
  async incrWithTtl(): Promise<number> {
    return 1;
  }
  async ping(): Promise<boolean> {
    return false;
  }
  async ttl(): Promise<number> {
    return -2;
  }
  async close(): Promise<void> {}
}

async function buildApp(options: {
  cache: CacheStore;
  redisUrl?: string;
  databaseUp?: boolean;
  dbThrows?: boolean;
}): Promise<INestApplication> {
  const db = {
    isHealthy: async (): Promise<boolean> => {
      if (options.dbThrows) throw new Error('liveness must not touch the database');
      return options.databaseUp ?? true;
    },
  };

  const moduleRef = await Test.createTestingModule({
    // The global modules that provide `DbService`, `CacheStore` and `AppConfig`.
    // Without the real modules, `overrideProvider` has nothing to override.
    imports: [ConfigModule, DbModule, CacheModule, HealthModule],
  })
    .overrideProvider(DbService)
    .useValue(db)
    .overrideProvider(CACHE_STORE)
    .useValue(options.cache)
    .overrideProvider(AppConfig)
    .useValue({ REDIS_URL: options.redisUrl })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
  return app;
}

/** The `checks` array as a name to status map, for readable assertions. */
function checkMap(body: { checks: Array<{ name: string; status: string }> }) {
  return Object.fromEntries(body.checks.map((check) => [check.name, check.status]));
}

describe('/ready', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('returns 503 and names the cache when a configured Redis is unreachable', async () => {
    app = await buildApp({
      cache: new FailingCacheStore(),
      redisUrl: 'redis://127.0.0.1:6379',
    });

    const response = await request(app.getHttpServer()).get('/ready');
    expect(response.status).toBe(503);
    expect(response.body.status).toBe('degraded');
    expect(checkMap(response.body)).toEqual({ database: 'up', redis: 'down' });
  });

  it('returns 200 when every configured dependency is up', async () => {
    app = await buildApp({
      cache: new MemoryCacheStore(),
      redisUrl: 'redis://127.0.0.1:6379',
    });

    const response = await request(app.getHttpServer()).get('/ready');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(checkMap(response.body)).toEqual({ database: 'up', redis: 'up' });
  });

  it('never probes the cache when Redis is not configured', async () => {
    // The memory adapter cannot fail, so probing it would add a check that is
    // always green and teach an operator to ignore the list.
    app = await buildApp({ cache: new FailingCacheStore() });

    const response = await request(app.getHttpServer()).get('/ready');
    expect(response.status).toBe(200);
    expect(response.body.checks.map((check: { name: string }) => check.name)).toEqual(['database']);
  });

  it('returns 503 when the database is down, even with no cache configured', async () => {
    app = await buildApp({ cache: new MemoryCacheStore(), databaseUp: false });

    const response = await request(app.getHttpServer()).get('/ready');
    expect(response.status).toBe(503);
    expect(checkMap(response.body)).toEqual({ database: 'down' });
  });

  it('reports liveness without touching any dependency', async () => {
    // The database stub throws, so a 200 proves /health never called it. A
    // liveness probe that fails because the database is down makes an
    // orchestrator restart healthy processes and turns a short outage into a
    // rolling one.
    app = await buildApp({
      cache: new FailingCacheStore(),
      redisUrl: 'redis://127.0.0.1:6379',
      dbThrows: true,
    });

    const response = await request(app.getHttpServer()).get('/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.uptimeSeconds).toBeTypeOf('number');
  });
});
