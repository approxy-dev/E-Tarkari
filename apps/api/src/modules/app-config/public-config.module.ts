import { Controller, Get, Module } from '@nestjs/common';
import type { AppConfigResponse } from '@etarkari/shared/api-types';
import { ApiRoles } from '../../common/decorators/api-roles.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { PublicConfigService } from './public-config.service.js';

/**
 * Startup configuration for the mobile apps.
 *
 * Public on purpose: a client has to learn the minimum supported version and
 * whether the service is in maintenance *before* it can authenticate, and a
 * force-update gate that requires a valid token is useless when the reason for
 * the update is that tokens are no longer accepted.
 *
 * It exposes two settings chosen for that purpose, not the settings table: adding
 * a key here is a decision about what any anonymous caller may read.
 */
@Controller('app')
@ApiRoles('public')
class PublicConfigController {
  constructor(private readonly config: PublicConfigService) {}

  @Get('config')
  // A generous per-IP limit. The endpoint is cheap and called once per app
  // launch, so the coarse global limit would be adequate; a route limit exists so
  // the intended rate is written down next to the route.
  @RateLimit(RATE_LIMITS.appConfig)
  read(): Promise<AppConfigResponse> {
    return this.config.read();
  }
}

@Module({
  controllers: [PublicConfigController],
  providers: [PublicConfigService],
})
export class PublicConfigModule {}
