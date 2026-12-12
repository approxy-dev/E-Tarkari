import { Controller, Get, Module } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthReport } from '@etarkari/shared/api-types';

/** Liveness: proves the process is up. Dependency checks land in /ready (Phase 2). */
@ApiTags('health')
@Controller()
class HealthController {
  private readonly startedAt = Date.now();

  @Get('health')
  @ApiOperation({ summary: 'Process liveness' })
  health(): { status: 'ok'; uptimeSeconds: number } {
    return {
      status: 'ok',
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: database and cache reachable' })
  ready(): HealthReport {
    // Phase 2 wires the real database/redis probes. Until then the API is
    // "ready" only in the sense that it can serve requests.
    return {
      status: 'ok',
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      checks: [],
    };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
