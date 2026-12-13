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
  AdminRefundListQuerySchema,
  FailRefundBodySchema,
  type AdminRefund,
  type AdminRefundListQuery,
  type FailRefundBody,
} from '../../openapi/schemas/refunds.schema.js';
import { RefundsService } from './refunds.service.js';

/**
 * `/admin/refunds` (T5.05). Admin-only at the class level;
 * unsafe methods carry `CsrfGuard` for cookie-authenticated
 * console callers (bearer callers are exempt inside the guard)
 * — a cross-site form must not process refunds with the
 * admin's browser. Decisions share the `adminRefundMutations`
 * bucket; queue/detail reads use `adminRefundReads`.
 *
 * There is no create: refunds are queued by the DB (weight
 * adjustment, cancellation) or by returns (T5.06) and only
 * decided here. Processing routes by the original payment
 * method — wallet/store-credit/COD credit the wallet through
 * the DB, eSewa/Khalti go back through the provider adapter
 * (the stub answers 501 and the refund stays pending).
 */
@Controller('admin/refunds')
@Roles('admin')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminRefundReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminRefundListQuerySchema)) query: AdminRefundListQuery,
  ): Promise<CursorPage<AdminRefund>> {
    return this.refunds.list(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminRefundReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<AdminRefund> {
    return this.refunds.get(caller, id);
  }

  @Post(':id/process')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRefundMutations)
  process(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<AdminRefund> {
    return this.refunds.process(caller, id, { ip: clientIp(request) });
  }

  @Post(':id/fail')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRefundMutations)
  fail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(FailRefundBodySchema)) body: FailRefundBody,
    @Req() request: Request,
  ): Promise<AdminRefund> {
    return this.refunds.fail(caller, id, body, { ip: clientIp(request) });
  }
}
