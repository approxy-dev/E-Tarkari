import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  UpdatePlatformSettingsBodySchema,
  type PlatformSettingsResponse,
  type UpdatePlatformSettingsBody,
} from '../../openapi/schemas/admin-settings.schema.js';
import { AdminSettingsService } from './admin-settings.service.js';

/**
 * `/admin/settings` (T7.02). Admin-only at the class level; the
 * PATCH carries `CsrfGuard` because the console authenticates by
 * cookie and a cross-site form must not flip `maintenance_mode`
 * or `cod_enabled` with the admin's browser.
 */
@Controller('admin/settings')
@Roles('admin')
export class AdminSettingsController {
  constructor(private readonly settings: AdminSettingsService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminSettingsReads)
  list(): Promise<PlatformSettingsResponse> {
    return this.settings.list();
  }

  @Patch()
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminSettingsMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdatePlatformSettingsBodySchema))
    body: UpdatePlatformSettingsBody,
    @Req() request: Request,
  ): Promise<PlatformSettingsResponse> {
    return this.settings.update(caller, body, { ip: clientIp(request) });
  }
}
