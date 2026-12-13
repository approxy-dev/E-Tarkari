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
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AdminStoreListQuerySchema,
  ApproveStoreBodySchema,
  CloseStoreBodySchema,
  SuspendStoreBodySchema,
  UpdateStoreCommissionBodySchema,
  type AdminStoreListQuery,
  type AdminStoreResponse,
  type ApproveStoreBody,
  type CloseStoreBody,
  type SuspendStoreBody,
  type UpdateStoreCommissionBody,
} from '../../openapi/schemas/stores.schema.js';
import { AdminStoresService } from './admin-stores.service.js';

/**
 * `/admin/stores` (T3.10). Admin-only at the class level; unsafe
 * methods carry `CsrfGuard` for cookie-authenticated console callers
 * (bearer callers are exempt inside the guard) — a cross-site form
 * must not approve or suspend stores with the admin's browser.
 * Decisions and commission edits share the `adminStoreMutations`
 * bucket; queue/detail reads use `adminStoreReads`.
 */
@Controller('admin/stores')
@Roles('admin')
export class AdminStoresController {
  constructor(private readonly adminStores: AdminStoresService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminStoreReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminStoreListQuerySchema)) query: AdminStoreListQuery,
  ): Promise<CursorPage<AdminStoreResponse>> {
    return this.adminStores.list(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminStoreReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<AdminStoreResponse> {
    return this.adminStores.get(caller, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminStoreMutations)
  approve(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ApproveStoreBodySchema)) body: ApproveStoreBody,
    @Req() request: Request,
  ): Promise<AdminStoreResponse> {
    return this.adminStores.approve(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminStoreMutations)
  suspend(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SuspendStoreBodySchema)) body: SuspendStoreBody,
    @Req() request: Request,
  ): Promise<AdminStoreResponse> {
    return this.adminStores.suspend(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/close')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminStoreMutations)
  close(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CloseStoreBodySchema)) body: CloseStoreBody,
    @Req() request: Request,
  ): Promise<AdminStoreResponse> {
    return this.adminStores.close(caller, id, body, { ip: clientIp(request) });
  }

  @Patch(':id/commission')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminStoreMutations)
  updateCommission(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateStoreCommissionBodySchema))
    body: UpdateStoreCommissionBody,
  ): Promise<AdminStoreResponse> {
    return this.adminStores.updateCommission(caller, id, body);
  }
}
