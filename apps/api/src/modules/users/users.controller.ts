import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateRiderDeletionRequestBodySchema,
  UpdateProfileBodySchema,
  type CreateRiderDeletionRequestBody,
  type ProfileResponse,
  type RiderDeletionRequestCreated,
  type RiderDeletionRequestState,
  type UpdateProfileBody,
} from '../../openapi/schemas/users.schema.js';
import { UsersService } from './users.service.js';

/**
 * `/me` (T2.15): the caller's own profile, customer account
 * deletion, and the rider deletion-request lifecycle (0035).
 *
 * Thin by design, like the auth controllers: each handler names its
 * audience (`@AnyRole`/`@Roles`, the single `@ApiRoles` source the global
 * guards enforce and the document publishes), its CSRF guard and its
 * validation schema, then delegates. Unsafe methods carry `CsrfGuard`
 * because the global auth guard also accepts the `et_at` cookie — a
 * cookie-authenticated PATCH/DELETE must prove the double-submit header,
 * while bearer callers (mobile) are exempt inside the guard.
 *
 * Deletion audiences are the policy: `DELETE /me` is customer-only
 * (a rider gets 403), and `/me/deletion-request` is rider-only —
 * a rider asks, only an admin approves.
 */
@Controller('me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @AnyRole()
  getProfile(@CurrentUser() caller: AuthenticatedUser): Promise<ProfileResponse> {
    return this.users.getProfile(caller);
  }

  @Patch()
  @AnyRole()
  @UseGuards(CsrfGuard)
  updateProfile(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateProfileBodySchema)) body: UpdateProfileBody,
  ): Promise<ProfileResponse> {
    return this.users.updateProfile(caller, body);
  }

  @Delete()
  @HttpCode(204)
  @Roles('customer')
  @UseGuards(CsrfGuard)
  async deleteAccount(
    @CurrentUser() caller: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<void> {
    await this.users.deleteAccount(caller, { ip: clientIp(request) });
  }

  @Post('deletion-request')
  @HttpCode(201)
  @Roles('rider')
  @UseGuards(CsrfGuard)
  createDeletionRequest(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateRiderDeletionRequestBodySchema))
    body: CreateRiderDeletionRequestBody,
    @Req() request: Request,
  ): Promise<RiderDeletionRequestCreated> {
    return this.users.createDeletionRequest(caller, body, { ip: clientIp(request) });
  }

  @Get('deletion-request')
  @Roles('rider')
  getDeletionRequest(@CurrentUser() caller: AuthenticatedUser): Promise<RiderDeletionRequestState> {
    return this.users.getDeletionRequest(caller);
  }

  @Delete('deletion-request')
  @HttpCode(204)
  @Roles('rider')
  @UseGuards(CsrfGuard)
  async cancelDeletionRequest(
    @CurrentUser() caller: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<void> {
    await this.users.cancelDeletionRequest(caller, { ip: clientIp(request) });
  }
}
