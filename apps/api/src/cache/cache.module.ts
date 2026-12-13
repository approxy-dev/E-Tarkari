import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { AppConfig } from '../config/config.module.js';
import { CACHE_STORE } from './cache-store.js';
import { MemoryCacheStore } from './memory.store.js';
import { RedisCacheStore } from './redis.store.js';
import { RateLimiterService } from './rate-limiter.service.js';

/**
 * Drives the lifecycle hooks of whichever store was chosen.
 *
 * Nest calls `onModuleInit`/`onApplicationShutdown` only on providers it
 * instantiated by class. A store created by a factory would never be connected
 * on boot and never be closed on shutdown, so this provider owns those two calls
 * instead. The store exposes an optional `init`; the memory adapter has nothing
 * to open, so it defines none.
 */
@Injectable()
class CacheLifecycle implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Cache');

  constructor(
    @Inject(CACHE_STORE)
    private readonly store: { init?: () => Promise<void>; close: () => Promise<void> },
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.store.init) return;
    // Failure here is not fatal: Redis may come back, and requests fail fast
    // until it does. A cache that is down must not stop the API from booting
    // into a state where it can serve cached-free.
    try {
      await this.store.init();
    } catch (error) {
      this.logger.warn(`Cache store init failed: ${(error as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.store.close();
  }
}

/**
 * Chooses the cache adapter once, at boot.
 *
 * Nothing outside this directory imports `ioredis` or asks which store is live:
 * feature code injects `CACHE_STORE` and gets the same interface either way.
 * That is the point of the port — the development machine, the test suite and
 * production run the same code with a different backing store.
 *
 * The choice is made **from validated config**, never from `process.env` here,
 * so the "production must have Redis" rule enforced by the schema cannot be
 * bypassed by a second reading of the environment.
 */
@Global()
@Module({
  providers: [
    {
      provide: CACHE_STORE,
      inject: [AppConfig],
      useFactory: (config: AppConfig): MemoryCacheStore | RedisCacheStore => {
        const url = config.REDIS_URL;
        if (url) return new RedisCacheStore(url, config.REDIS_KEY_PREFIX);

        // The schema already refuses this combination in production, so
        // reaching here with no URL means a non-production environment.
        new Logger('Cache').warn(
          'REDIS_URL is not set: using the in-process memory cache. Rate limits and ' +
            'token deny-lists are per-process and will not hold across instances.',
        );
        return new MemoryCacheStore();
      },
    },
    CacheLifecycle,
    RateLimiterService,
  ],
  exports: [CACHE_STORE, RateLimiterService],
})
export class CacheModule {}
