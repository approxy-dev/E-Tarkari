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
  ApproveReturnBodySchema,
  RejectReturnBodySchema,
  ReturnListQuerySchema,
  type ApproveReturnBody,
  type RejectReturnBody,
  type ReturnDetail,
  type ReturnListQuery,
  type ReturnSummary,
} from '../../openapi/schemas/returns.schema.js';
import { ReturnsService } from './returns.service.js';

/**
 * `/stores/:id/returns` (T5.06 store review + admin override on
 * the same routes).
 *
 * Every route declares `admin/store_owner/store_staff`: reads and
 * the physical walk (schedule-pickup/receive) admit any staff of
 * the store, while approve/reject/complete reach the service,
 * which answers 403 for plain staff (owner/manager/admin decide
 * money) and the ownership 404 for a cross-store probe. Unsafe
 * methods carry `CsrfGuard` for cookie-authenticated console
 * callers. Every operation answers the return detail as decided.
 */
@Controller('stores')
export class StoreReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get(':id/returns')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.returnReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ReturnListQuerySchema)) query: ReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    return this.returns.listStore(caller, id, query);
  }

  @Get(':id/returns/:returnId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.returnReads)
  detail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
  ): Promise<ReturnDetail> {
    return this.returns.getStore(caller, id, returnId);
  }

  @Post(':id/returns/:returnId/approve')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeReturnMutations)
  approve(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
    @Body(new ZodValidationPipe(ApproveReturnBodySchema)) body: ApproveReturnBody,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.transition(caller, id, returnId, 'approve', body, {
      ip: clientIp(request),
    });
  }

  @Post(':id/returns/:returnId/reject')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeReturnMutations)
  reject(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
    @Body(new ZodValidationPipe(RejectReturnBodySchema)) body: RejectReturnBody,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.transition(caller, id, returnId, 'reject', body, {
      ip: clientIp(request),
    });
  }

  @Post(':id/returns/:returnId/schedule-pickup')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeReturnMutations)
  schedulePickup(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.transition(caller, id, returnId, 'schedule-pickup', undefined, {
      ip: clientIp(request),
    });
  }

  @Post(':id/returns/:returnId/receive')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeReturnMutations)
  receive(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.transition(caller, id, returnId, 'receive', undefined, {
      ip: clientIp(request),
    });
  }

  @Post(':id/returns/:returnId/complete')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeReturnMutations)
  complete(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('returnId') returnId: string,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.transition(caller, id, returnId, 'complete', undefined, {
      ip: clientIp(request),
    });
  }
}
