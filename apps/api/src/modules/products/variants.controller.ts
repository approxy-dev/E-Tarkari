import {
  Body,
  Controller,
  Delete,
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
import { OptionalAuth } from '../../common/decorators/api-roles.decorator.js';
import {
  CurrentUser,
  OptionalCurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateVariantBodySchema,
  UpdateVariantBodySchema,
  VariantListQuerySchema,
  type CreateVariantBody,
  type UpdateVariantBody,
  type VariantListQuery,
  type VariantListResponse,
  type VariantResponse,
} from '../../openapi/schemas/variants.schema.js';
import { VariantsService } from './variants.service.js';

/**
 * `/stores/:id/products/:productId/variants` (T3.07).
 *
 * Same audience shape as products: writes declare
 * `admin/store_owner/store_staff` so plain staff reach the service,
 * which answers 403 for non-managers (owner/manager/admin write)
 * and the ownership 404 for a cross-store probe. Unsafe methods
 * carry `CsrfGuard` for cookie-authenticated console callers.
 *
 * List/detail are `@Public()` + `@OptionalAuth()`: anonymous shoppers
 * see active variants of an active product of an approved store,
 * and a presented credential widens the view for a caller with
 * store access — the service decides, the audience stays `public`.
 * DELETE deactivates and returns the row (200), idempotently.
 */
@Controller('stores')
export class VariantsController {
  constructor(private readonly variants: VariantsService) {}

  @Post(':id/products/:productId/variants')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.variantMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(CreateVariantBodySchema)) body: CreateVariantBody,
    @Req() request: Request,
  ): Promise<VariantResponse> {
    return this.variants.create(caller, id, productId, body, { ip: clientIp(request) });
  }

  @Get(':id/products/:productId/variants')
  @Public()
  @OptionalAuth()
  @RateLimit(RATE_LIMITS.publicVariants)
  list(
    @OptionalCurrentUser() caller: AuthenticatedUser | undefined,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Query(new ZodValidationPipe(VariantListQuerySchema)) query: VariantListQuery,
  ): Promise<VariantListResponse> {
    return this.variants.list(caller, id, productId, query);
  }

  @Get(':id/products/:productId/variants/:variantId')
  @Public()
  @OptionalAuth()
  @RateLimit(RATE_LIMITS.publicVariants)
  get(
    @OptionalCurrentUser() caller: AuthenticatedUser | undefined,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
  ): Promise<VariantResponse> {
    return this.variants.get(caller, id, productId, variantId);
  }

  @Patch(':id/products/:productId/variants/:variantId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.variantMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
    @Body(new ZodValidationPipe(UpdateVariantBodySchema)) body: UpdateVariantBody,
    @Req() request: Request,
  ): Promise<VariantResponse> {
    return this.variants.update(caller, id, productId, variantId, body, {
      ip: clientIp(request),
    });
  }

  @Delete(':id/products/:productId/variants/:variantId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.variantMutations)
  remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
  ): Promise<VariantResponse> {
    return this.variants.remove(caller, id, productId, variantId);
  }
}
