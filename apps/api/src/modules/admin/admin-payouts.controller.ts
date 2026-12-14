import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AdminRiderPayoutListQuerySchema,
  CodRemittanceBodySchema,
  ProcessRiderPayoutBodySchema,
  RejectRiderPayoutBodySchema,
  type AdminRiderPayout,
  type AdminRiderPayoutDetail,
  type AdminRiderPayoutListQuery,
  type CodRemittanceBody,
  type ProcessRiderPayoutBody,
  type RejectRiderPayoutBody,
} from '../../openapi/schemas/rider.schema.js';
import { AdminPayoutsService } from './admin-payouts.service.js';

/**
 * `/admin/rider-payouts` + COD remittance (T6.08): the payout
 * process queue, process/reject decisions, and recording COD
 * cash a rider handed back. Admin-only at the class level;
 * unsafe methods carry `CsrfGuard` for cookie-authenticated
 * console callers — a cross-site form must not move money with
 * the admin's browser. Decisions share `adminPayoutMutations`;
 * queue/detail reads use `adminPayoutReads`. Account references
 * are masked in every answer, admins included.
 */
@Controller('admin')
@Roles('admin')
export class AdminPayoutsController {
  constructor(private readonly payouts: AdminPayoutsService) {}

  @Get('rider-payouts')
  @RateLimit(RATE_LIMITS.adminPayoutReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminRiderPayoutListQuerySchema))
    query: AdminRiderPayoutListQuery,
  ): Promise<CursorPage<AdminRiderPayout>> {
    return this.payouts.list(caller, query);
  }

  @Get('rider-payouts/:id')
  @RateLimit(RATE_LIMITS.adminPayoutReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<AdminRiderPayoutDetail> {
    return this.payouts.get(caller, id);
  }

  @Post('rider-payouts/:id/process')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminPayoutMutations)
  process(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ProcessRiderPayoutBodySchema))
    body: ProcessRiderPayoutBody,
    @Req() request: Request,
  ): Promise<AdminRiderPayout> {
    return this.payouts.process(caller, id, body, { ip: clientIp(request) });
  }

  @Post('rider-payouts/:id/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminPayoutMutations)
  reject(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RejectRiderPayoutBodySchema))
    body: RejectRiderPayoutBody,
    @Req() request: Request,
  ): Promise<AdminRiderPayout> {
    return this.payouts.reject(caller, id, body, { ip: clientIp(request) });
  }

  @Post('riders/:id/cod-remittance')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminPayoutMutations)
  remitCod(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CodRemittanceBodySchema)) body: CodRemittanceBody,
    @Req() request: Request,
  ): Promise<AdminRiderPayout> {
    return this.payouts.remitCod(caller, id, body, { ip: clientIp(request) });
  }
}
