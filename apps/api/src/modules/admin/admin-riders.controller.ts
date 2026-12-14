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
  AdminRiderListQuerySchema,
  ApproveRiderKycBodySchema,
  RejectRiderKycBodySchema,
  ReviewRiderDocumentBodySchema,
  UpdateRiderCommissionBodySchema,
  type AdminRiderDetail,
  type AdminRiderListQuery,
  type AdminRiderSummary,
  type ApproveRiderKycBody,
  type RejectRiderKycBody,
  type ReviewRiderDocumentBody,
  type RiderDocumentReviewResponse,
  type UpdateRiderCommissionBody,
} from '../../openapi/schemas/rider.schema.js';
import { AdminRidersService } from './admin-riders.service.js';

/**
 * `/admin/riders` (T6.02): the KYC review queue, the detail read
 * with signed document URLs, approve/reject, per-document review
 * and the commission edit. Admin-only at the class level; unsafe
 * methods carry `CsrfGuard` for cookie-authenticated console
 * callers (bearer tokens are exempt inside the guard) — a
 * cross-site form must not approve KYC with the admin's browser.
 * Decisions share the `adminRiderMutations` bucket; queue/detail
 * reads use `adminRiderReads` (the detail mints signed URLs).
 */
@Controller('admin/riders')
@Roles('admin')
export class AdminRidersController {
  constructor(private readonly adminRiders: AdminRidersService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminRiderReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminRiderListQuerySchema)) query: AdminRiderListQuery,
  ): Promise<CursorPage<AdminRiderSummary>> {
    return this.adminRiders.list(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminRiderReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<AdminRiderDetail> {
    return this.adminRiders.get(caller, id);
  }

  @Post(':id/kyc/approve')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  approve(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ApproveRiderKycBodySchema)) body: ApproveRiderKycBody,
    @Req() request: Request,
  ): Promise<AdminRiderSummary> {
    return this.adminRiders.approve(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/kyc/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  reject(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RejectRiderKycBodySchema)) body: RejectRiderKycBody,
    @Req() request: Request,
  ): Promise<AdminRiderSummary> {
    return this.adminRiders.reject(caller, id, body, { ip: clientIp(request) });
  }

  @Patch(':id/documents/:docType')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  reviewDocument(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('docType') docType: string,
    @Body(new ZodValidationPipe(ReviewRiderDocumentBodySchema))
    body: ReviewRiderDocumentBody,
    @Req() request: Request,
  ): Promise<RiderDocumentReviewResponse> {
    return this.adminRiders.reviewDocument(caller, id, docType, body, {
      ip: clientIp(request),
    });
  }

  @Patch(':id/commission')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  updateCommission(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateRiderCommissionBodySchema))
    body: UpdateRiderCommissionBody,
  ): Promise<AdminRiderSummary> {
    return this.adminRiders.updateCommission(caller, id, body);
  }
}
