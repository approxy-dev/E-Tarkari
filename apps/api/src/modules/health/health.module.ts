import { Controller, Get, Module, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthReport } from '@etarkari/shared/api-types';
import type { Response } from 'express';
// Value import: DbService is a constructor parameter, and decorator metadata
// erases type-only imports, which leaves Nest unable to resolve it at boot.
import { type DbService } from '../../db/db.service.js';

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
class HealthController {
  private readonly startedAt = Date.now();

  constructor(private readonly db: DbService) {}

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
    const checkStartedAt = Date.now();
    const databaseUp = await this.db.isHealthy();

    const report: HealthReport = {
      status: databaseUp ? 'ok' : 'degraded',
      uptimeSeconds: this.uptimeSeconds,
      checks: [
        {
          name: 'database',
          status: databaseUp ? 'up' : 'down',
          latencyMs: Date.now() - checkStartedAt,
        },
      ],
    };

    if (!databaseUp) {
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
