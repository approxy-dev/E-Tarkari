import { Body, Controller, Param, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Roles } from '../../common/decorators/roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AdminUserStatusBodySchema,
  type AdminUserStatusBody,
  type AdminUserStatusResponse,
} from '../../openapi/schemas/users.schema.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * `/admin/users` (T2.15). Admin-only at the class level; the one handler
 * suspends or reactivates an account. `CsrfGuard` matters most here: the
 * admin console authenticates by cookie, so a cross-site form must not be
 * able to suspend accounts with the admin's browser.
 */
@Controller('admin/users')
@Roles('admin')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Patch(':id/status')
  @UseGuards(CsrfGuard)
  updateStatus(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminUserStatusBodySchema)) body: AdminUserStatusBody,
    @Req() request: Request,
  ): Promise<AdminUserStatusResponse> {
    return this.adminUsers.updateStatus(caller, id, body, { ip: clientIp(request) });
  }
}
