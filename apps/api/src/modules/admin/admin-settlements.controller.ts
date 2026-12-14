import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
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
  AdminSettlementListQuerySchema,
  CreateSettlementBodySchema,
  FailSettlementBodySchema,
  ProcessSettlementBodySchema,
  SettlementCandidatesQuerySchema,
  type AdminSettlementListQuery,
  type CreateSettlementBody,
  type FailSettlementBody,
  type ProcessSettlementBody,
  type Settlement,
  type SettlementCandidatesQuery,
  type SettlementCandidatesResponse,
  type SettlementDetail,
} from '../../openapi/schemas/settlement.schema.js';
import { SettlementService } from '../settlements/settlement.service.js';

/**
 * `/admin/settlements` (T6.09): candidates, batch creation, the
 * process queue, and process/fail decisions. Admin-only at the
 * class level; unsafe methods carry `CsrfGuard` for
 * cookie-authenticated console callers — a cross-site form must
 * not move money with the admin's browser. Decisions share
 * `adminSettlementMutations`; reads use `adminSettlementReads`.
 * `GET candidates` is declared before `GET :id` so the literal
 * segment wins.
 */
@Controller('admin/settlements')
@Roles('admin')
export class AdminSettlementsController {
  constructor(private readonly settlements: SettlementService) {}

  @Get('candidates')
  @RateLimit(RATE_LIMITS.adminSettlementReads)
  candidates(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(SettlementCandidatesQuerySchema))
    query: SettlementCandidatesQuery,
  ): Promise<SettlementCandidatesResponse> {
    return this.settlements.candidates(caller, query);
  }

  @Post()
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminSettlementMutations)
  async create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateSettlementBodySchema)) body: CreateSettlementBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Settlement> {
    const result = await this.settlements.create(caller, body, { ip: clientIp(request) });
    response.status(result.created ? 201 : 200);
    return result.settlement;
  }

  @Get()
  @RateLimit(RATE_LIMITS.adminSettlementReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminSettlementListQuerySchema))
    query: AdminSettlementListQuery,
  ): Promise<CursorPage<Settlement>> {
    return this.settlements.listAdmin(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminSettlementReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<SettlementDetail> {
    return this.settlements.getAdmin(caller, id);
  }

  @Post(':id/process')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminSettlementMutations)
  process(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ProcessSettlementBodySchema)) body: ProcessSettlementBody,
    @Req() request: Request,
  ): Promise<Settlement> {
    return this.settlements.process(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/fail')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminSettlementMutations)
  fail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(FailSettlementBodySchema)) body: FailSettlementBody,
    @Req() request: Request,
  ): Promise<Settlement> {
    return this.settlements.fail(caller, id, body, { ip: clientIp(request) });
  }
}
