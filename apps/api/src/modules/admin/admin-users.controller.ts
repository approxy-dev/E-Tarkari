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
  AdminAnonymiseUserBodySchema,
  AdminPermanentDeleteBodySchema,
  AdminRestoreTemporaryDeleteBodySchema,
  AdminTemporaryDeleteBodySchema,
  AdminUserListQuerySchema,
  AdminUserStatusBodySchema,
  type AdminAnonymiseUserBody,
  type AdminAnonymiseUserResponse,
  type AdminPermanentDeleteBody,
  type AdminRestoreTemporaryDeleteBody,
  type AdminRestoreTemporaryDeleteResponse,
  type AdminTemporaryDeleteBody,
  type AdminTemporaryDeleteResponse,
  type AdminUserDetail,
  type AdminUserListQuery,
  type AdminUserStatusBody,
  type AdminUserStatusResponse,
  type AdminUserSummary,
} from '../../openapi/schemas/users.schema.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * `/admin/users` (T2.15 status, T7.01 list/detail/anonymise,
 * 0035 two-stage rider deletion). Admin-only at the class
 * level. Unsafe methods carry
 * `CsrfGuard`: the admin console authenticates by cookie, so a
 * cross-site form must not be able to suspend or anonymise
 * accounts with the admin's browser. Reads share the
 * `adminUserReads` bucket (the list is a phone-suffix search
 * over every account); decisions share `adminUserMutations`.
 */
@Controller('admin/users')
@Roles('admin')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminUserReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminUserListQuerySchema)) query: AdminUserListQuery,
  ): Promise<CursorPage<AdminUserSummary>> {
    return this.adminUsers.list(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminUserReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<AdminUserDetail> {
    return this.adminUsers.get(caller, id);
  }

  @Patch(':id/status')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  updateStatus(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminUserStatusBodySchema)) body: AdminUserStatusBody,
    @Req() request: Request,
  ): Promise<AdminUserStatusResponse> {
    return this.adminUsers.updateStatus(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/anonymise')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  anonymise(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminAnonymiseUserBodySchema)) body: AdminAnonymiseUserBody,
    @Req() request: Request,
  ): Promise<AdminAnonymiseUserResponse> {
    return this.adminUsers.anonymise(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/temporary-delete')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  temporaryDelete(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminTemporaryDeleteBodySchema))
    body: AdminTemporaryDeleteBody,
    @Req() request: Request,
  ): Promise<AdminTemporaryDeleteResponse> {
    return this.adminUsers.temporaryDelete(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/restore-temporary-delete')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  restoreTemporaryDelete(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminRestoreTemporaryDeleteBodySchema))
    body: AdminRestoreTemporaryDeleteBody,
    @Req() request: Request,
  ): Promise<AdminRestoreTemporaryDeleteResponse> {
    return this.adminUsers.restoreTemporaryDelete(caller, id, body, {
      ip: clientIp(request),
    });
  }

  @Post(':id/permanent-delete')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminUserMutations)
  permanentDelete(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminPermanentDeleteBodySchema))
    body: AdminPermanentDeleteBody,
    @Req() request: Request,
  ): Promise<AdminAnonymiseUserResponse> {
    return this.adminUsers.permanentDelete(caller, id, body, { ip: clientIp(request) });
  }
}
