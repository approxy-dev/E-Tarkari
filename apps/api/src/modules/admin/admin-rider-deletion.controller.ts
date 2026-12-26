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
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AdminRiderDeletionRequestListQuerySchema,
  RejectRiderDeletionRequestBodySchema,
  type AdminRiderDeletionRequestDecision,
  type AdminRiderDeletionRequestListQuery,
  type AdminRiderDeletionRequestListResponse,
  type RejectRiderDeletionRequestBody,
  type TemporaryDeletedRiderListResponse,
} from '../../openapi/schemas/users.schema.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Rider deletion queues (0035): the deletion-request inbox and
 * the Temporary Deleted section. Admin-only at the class level;
 * unsafe methods carry `CsrfGuard` (cookie-authenticated console),
 * reads share `adminUserReads`, decisions `adminUserMutations`.
 * Approving a request is stage 1 (temporary delete), never
 * permanent erasure — that is
 * `POST /admin/users/:id/permanent-delete`, from the trash list.
 */
@Controller('admin')
@Roles('admin')
export class AdminRiderDeletionController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get('rider-deletion-requests')
  @RateLimit(RATE_LIMITS.adminUserReads)
  listDeletionRequests(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminRiderDeletionRequestListQuerySchema))
    query: AdminRiderDeletionRequestListQuery,
  ): Promise<AdminRiderDeletionRequestListResponse> {
    return this.adminUsers.listDeletionRequests(caller, query);
  }

  @Post('rider-deletion-requests/:id/approve')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  approveDeletionRequest(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<AdminRiderDeletionRequestDecision> {
    return this.adminUsers.approveDeletionRequest(caller, id, { ip: clientIp(request) });
  }

  @Post('rider-deletion-requests/:id/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  rejectDeletionRequest(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RejectRiderDeletionRequestBodySchema))
    body: RejectRiderDeletionRequestBody,
    @Req() request: Request,
  ): Promise<AdminRiderDeletionRequestDecision> {
    return this.adminUsers.rejectDeletionRequest(caller, id, body, {
      ip: clientIp(request),
    });
  }

  @Get('temporary-deleted-riders')
  @RateLimit(RATE_LIMITS.adminUserReads)
  listTemporaryDeleted(
    @CurrentUser() caller: AuthenticatedUser,
  ): Promise<TemporaryDeletedRiderListResponse> {
    return this.adminUsers.listTemporaryDeleted(caller);
  }
}
