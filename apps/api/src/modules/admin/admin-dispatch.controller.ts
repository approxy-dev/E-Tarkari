import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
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
  AdminAssignOrderBodySchema,
  type AdminAssignOrderBody,
  type RiderAssignment,
} from '../../openapi/schemas/rider.schema.js';
import { DispatchService } from '../riders/dispatch.service.js';

/**
 * `POST /admin/orders/:id/assign` (T6.04): the manual dispatch
 * fallback for a ready order push dispatch could not place.
 * Admin-only at the class level; the assignment is created
 * already-accepted through the same DB guards a rider accept
 * passes, with no KYC or online override — an offline rider
 * must go online first. Unsafe method, so `CsrfGuard` for
 * cookie-authenticated callers.
 */
@Controller('admin/orders')
@Roles('admin')
export class AdminDispatchController {
  constructor(private readonly dispatch: DispatchService) {}

  @Post(':id/assign')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminDispatchMutations)
  assign(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminAssignOrderBodySchema)) body: AdminAssignOrderBody,
    @Req() request: Request,
  ): Promise<RiderAssignment> {
    return this.dispatch.adminAssign(caller, id, body, { ip: clientIp(request) });
  }
}
