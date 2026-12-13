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
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateProductBodySchema,
  ProductListQuerySchema,
  UpdateProductBodySchema,
  type CreateProductBody,
  type ProductDetailResponse,
  type ProductListQuery,
  type ProductResponse,
  type UpdateProductBody,
} from '../../openapi/schemas/products.schema.js';
import { ProductsService } from './products.service.js';

/**
 * `/stores/:id/products` (T3.06).
 *
 * Writes declare `admin/store_owner/store_staff` so plain staff reach
 * the service, which answers 403 for non-managers (owner/manager/
 * admin write) and the ownership 404 for a cross-store probe — the
 * T3.04 config pattern. Unsafe methods carry `CsrfGuard` for
 * cookie-authenticated console callers; bearer callers are exempt
 * inside the guard.
 *
 * List/detail are `@Public()` + `@OptionalAuth()`: anonymous shoppers
 * see active products of an approved store, and a presented
 * credential widens the view for a caller with store access
 * (inactive products, unapproved store) — the service decides, the
 * audience stays `public` in `x-roles` because anonymous is admitted.
 */
@Controller('stores')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Post(':id/products')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.productMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateProductBodySchema)) body: CreateProductBody,
    @Req() request: Request,
  ): Promise<ProductResponse> {
    return this.products.create(caller, id, body, { ip: clientIp(request) });
  }

  @Get(':id/products')
  @Public()
  @OptionalAuth()
  @RateLimit(RATE_LIMITS.publicProducts)
  list(
    @OptionalCurrentUser() caller: AuthenticatedUser | undefined,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
  ): Promise<CursorPage<ProductResponse>> {
    return this.products.list(caller, id, query);
  }

  @Get(':id/products/:productId')
  @Public()
  @OptionalAuth()
  @RateLimit(RATE_LIMITS.publicProducts)
  get(
    @OptionalCurrentUser() caller: AuthenticatedUser | undefined,
    @Param('id') id: string,
    @Param('productId') productId: string,
  ): Promise<ProductDetailResponse> {
    return this.products.get(caller, id, productId);
  }

  @Patch(':id/products/:productId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.productMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(UpdateProductBodySchema)) body: UpdateProductBody,
    @Req() request: Request,
  ): Promise<ProductResponse> {
    return this.products.update(caller, id, productId, body, { ip: clientIp(request) });
  }

  @Delete(':id/products/:productId')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.productMutations)
  async remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.products.remove(caller, id, productId, { ip: clientIp(request) });
  }
}
