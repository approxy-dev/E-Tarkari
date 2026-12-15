import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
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
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CommissionRuleBodySchema,
  DecideCodDepositBodySchema,
  RevealIdentityBodySchema,
  RiderAdminListQuerySchema,
  type CodDeposit,
  type CommissionRule,
  type CommissionRuleBody,
  type CommissionRules,
  type DecideCodDepositBody,
  type RevealIdentity,
  type RevealIdentityBody,
  type RiderAdmin360,
  type RiderAdminList,
  type RiderAdminListQuery,
} from '../../openapi/schemas/redesign.schema.js';
import { RiderAdminService } from './rider-admin.service.js';

/**
 * Rider Admin (redesign Phase F, 0030): rider 360 list/detail with
 * location age, current package, earnings and COD held; masked
 * identity numbers with audit-logged reveal; COD deposit
 * reconciliation; commission rules. Admin-only; the KYC queue is
 * this list filtered `kycStatus=pending` (SLA-ordered).
 */
@Controller('admin/rider-admin')
@Roles('admin')
export class RiderAdminController {
  constructor(private readonly riderAdmin: RiderAdminService) {}

  @Get('riders')
  @RateLimit(RATE_LIMITS.adminRiderReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(RiderAdminListQuerySchema)) query: RiderAdminListQuery,
  ): Promise<RiderAdminList> {
    return this.riderAdmin.list(caller, query);
  }

  @Get('riders/:id')
  @RateLimit(RATE_LIMITS.adminRiderReads)
  detail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RiderAdmin360> {
    return this.riderAdmin.detail(caller, id);
  }

  @Post('riders/:id/reveal-identity')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  reveal(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RevealIdentityBodySchema)) body: RevealIdentityBody,
    @Req() request: Request,
  ): Promise<RevealIdentity> {
    return this.riderAdmin.revealIdentity(caller, id, body, { ip: clientIp(request) });
  }

  @Get('cod-deposits')
  @RateLimit(RATE_LIMITS.adminRiderReads)
  listCodDeposits(
    @CurrentUser() caller: AuthenticatedUser,
    @Query('status') status?: string,
  ): Promise<{ items: (CodDeposit & { riderName: string })[] }> {
    return this.riderAdmin.listCodDeposits(caller, status);
  }

  @Post('cod-deposits/:id/confirm')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  confirmCodDeposit(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<CodDeposit> {
    return this.riderAdmin.confirmCodDeposit(caller, id, { ip: clientIp(request) });
  }

  @Post('cod-deposits/:id/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  rejectCodDeposit(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DecideCodDepositBodySchema)) body: DecideCodDepositBody,
    @Req() request: Request,
  ): Promise<CodDeposit> {
    return this.riderAdmin.rejectCodDeposit(caller, id, body, { ip: clientIp(request) });
  }

  @Get('commission-rules')
  @RateLimit(RATE_LIMITS.adminRiderReads)
  listCommissionRules(
    @CurrentUser() caller: AuthenticatedUser,
  ): Promise<CommissionRules> {
    return this.riderAdmin.listCommissionRules(caller);
  }

  @Post('commission-rules')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  createCommissionRule(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CommissionRuleBodySchema)) body: CommissionRuleBody,
    @Req() request: Request,
  ): Promise<CommissionRule> {
    return this.riderAdmin.createCommissionRule(caller, body, { ip: clientIp(request) });
  }

  @Patch('commission-rules/:id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  updateCommissionRule(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CommissionRuleBodySchema)) body: CommissionRuleBody,
    @Req() request: Request,
  ): Promise<CommissionRule> {
    return this.riderAdmin.updateCommissionRule(caller, id, body, {
      ip: clientIp(request),
    });
  }
}
