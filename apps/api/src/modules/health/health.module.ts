import { Controller, Get, Inject, Module, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthReport } from '@etarkari/shared/api-types';
import type { Response } from 'express';
// Value import: DbService is a constructor parameter, and decorator metadata
// erases type-only imports, which leaves Nest unable to resolve it at boot.
import { type DbService } from '../../db/db.service.js';
import { CACHE_STORE, type CacheStore } from '../../cache/cache-store.js';
import { type AppConfig } from '../../config/config.module.js';
import { SkipRateLimit } from '../../common/decorators/rate-limit.decorator.js';

/**
 * Liveness and readiness are deliberately separate.
 *
 * `/health` answers "is this process alive" and must never touch a dependency:
 * if it did, a database blip would make the orchestrator restart healthy
 * processes and turn a short outage into a long one.
 *
 * `/ready` answers "should traffic be sent here" and does touch dependencies.
 * It sets 503 when a check fails, because a load balancer reads the status code
 * and ignores the body. The body keeps the full report so an operator can see
 * which check failed without reading the logs.
 */
@ApiTags('health')
@Controller()
// A readiness probe that returns 429 is read as "not ready", so limiting it
// would drain every instance at once — the opposite of what a limiter is for.
@SkipRateLimit()
class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    private readonly db: DbService,
    @Inject(CACHE_STORE) private readonly cache: CacheStore,
    private readonly config: AppConfig,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Process liveness' })
  health(): { status: 'ok'; uptimeSeconds: number } {
    return {
      status: 'ok',
      uptimeSeconds: this.uptimeSeconds,
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: database and cache reachable' })
  async ready(@Res({ passthrough: true }) response: Response): Promise<HealthReport> {
    const checks: HealthReport['checks'] = [];

    const dbStartedAt = Date.now();
    const databaseUp = await this.db.isHealthy();
    checks.push({
      name: 'database',
      status: databaseUp ? 'up' : 'down',
      latencyMs: Date.now() - dbStartedAt,
    });

    // The cache is only a dependency when it is real. The memory adapter always
    // answers, so probing it would pad the report with a check that can never
    // fail, and an operator would learn to ignore the list.
    let cacheUp = true;
    if (this.config.REDIS_URL) {
      const cacheStartedAt = Date.now();
      cacheUp = await this.cache.ping();
      checks.push({
        name: 'redis',
        status: cacheUp ? 'up' : 'down',
        latencyMs: Date.now() - cacheStartedAt,
      });
    }

    const healthy = databaseUp && cacheUp;
    const report: HealthReport = {
      status: healthy ? 'ok' : 'degraded',
      uptimeSeconds: this.uptimeSeconds,
      checks,
    };

    if (!healthy) {
      // Still a HealthReport, not the error envelope: the caller of a readiness
      // probe is an orchestrator, and "which dependency is down" is the only
      // question it can act on.
      response.status(503);
    }
    return report;
  }

  private get uptimeSeconds(): number {
    return Math.round((Date.now() - this.startedAt) / 1000);
  }
}

@Module({
  controllers: [HealthController],
})
export class HealthModule {}
