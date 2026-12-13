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
  CreateReturnBodySchema,
  ReturnListQuerySchema,
  type CreateReturnBody,
  type ReturnDetail,
  type ReturnListQuery,
  type ReturnSummary,
} from '../../openapi/schemas/returns.schema.js';
import { ReturnsService } from './returns.service.js';

/**
 * Customer returns (T5.06): `POST /me/orders/:id/returns`,
 * `GET /me/returns`, `GET /me/returns/:id`. Customer-only;
 * `CsrfGuard` on the claim for cookie-authenticated callers.
 * Another customer's order/return id, a missing id and a
 * malformed id are the one 404. Evidence photos are confirmed
 * `return_photo` upload ids — private, downloaded through
 * `/me/uploads/:id/download` as owner (or admin).
 */
@Controller('me')
@Roles('customer')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Post('orders/:id/returns')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.returnClaims)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateReturnBodySchema)) body: CreateReturnBody,
    @Req() request: Request,
  ): Promise<ReturnDetail> {
    return this.returns.create(caller, id, body, { ip: clientIp(request) });
  }

  @Get('returns')
  @RateLimit(RATE_LIMITS.returnReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(ReturnListQuerySchema)) query: ReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    return this.returns.listCustomer(caller, query);
  }

  @Get('returns/:id')
  @RateLimit(RATE_LIMITS.returnReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<ReturnDetail> {
    return this.returns.getCustomer(caller, id);
  }
}
