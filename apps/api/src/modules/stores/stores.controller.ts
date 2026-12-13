import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateStoreBodySchema,
  CreateStoreStaffBodySchema,
  UpdateStoreBodySchema,
  UpdateStoreStaffBodySchema,
  type CreateStoreBody,
  type CreateStoreStaffBody,
  type StoreResponse,
  type StoreStaffResponse,
  type UpdateStoreBody,
  type UpdateStoreStaffBody,
} from '../../openapi/schemas/stores.schema.js';
import { StoresService } from './stores.service.js';

/**
 * `/stores` (T3.03): store lifecycle + staff provisioning.
 *
 * Roles are declared per handler because the audience genuinely varies
 * (create/delete/staff-management are owner-only; reads and open/close
 * include staff; PATCH includes staff so the service can answer the
 * clearer 403 instead of the guard's). Ownership — *which* store —
 * is the service's `assertStoreAccess` decision, answering 404 by
 * default. Unsafe methods carry `CsrfGuard` for cookie-authenticated
 * console callers; bearer callers are exempt inside the guard.
 *
 * `GET mine` is declared before `GET :id` so the literal segment wins.
 */
@Controller('stores')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  @Post()
  @Roles('store_owner')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateStoreBodySchema)) body: CreateStoreBody,
  ): Promise<StoreResponse> {
    return this.stores.create(caller, body);
  }

  @Get('mine')
  @Roles('store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  listMine(@CurrentUser() caller: AuthenticatedUser): Promise<StoreResponse[]> {
    return this.stores.listMine(caller);
  }

  @Get(':id')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<StoreResponse> {
    return this.stores.get(caller, id);
  }

  @Patch(':id')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateStoreBodySchema)) body: UpdateStoreBody,
  ): Promise<StoreResponse> {
    return this.stores.update(caller, id, body);
  }

  @Post(':id/open')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  open(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<StoreResponse> {
    return this.stores.setOpen(caller, id, true);
  }

  @Post(':id/close')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  close(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<StoreResponse> {
    return this.stores.setOpen(caller, id, false);
  }

  @Delete(':id')
  @Roles('store_owner')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  async remove(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<void> {
    await this.stores.remove(caller, id);
  }

  @Post(':id/staff')
  @Roles('store_owner')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  addStaff(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateStoreStaffBodySchema)) body: CreateStoreStaffBody,
  ): Promise<StoreStaffResponse> {
    return this.stores.addStaff(caller, id, body);
  }

  @Get(':id/staff')
  @Roles('store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  listStaff(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StoreStaffResponse[]> {
    return this.stores.listStaff(caller, id);
  }

  @Patch(':id/staff/:userId')
  @Roles('store_owner')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  updateStaff(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(UpdateStoreStaffBodySchema)) body: UpdateStoreStaffBody,
  ): Promise<StoreStaffResponse> {
    return this.stores.updateStaff(caller, id, userId, body);
  }

  @Delete(':id/staff/:userId')
  @Roles('store_owner')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  async removeStaff(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.stores.removeStaff(caller, id, userId);
  }
}
