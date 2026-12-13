import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CategoryAdminListQuerySchema,
  CreateCategoryBodySchema,
  UpdateCategoryBodySchema,
  type CategoryAdminListQuery,
  type CategoryResponse,
  type CategoryTreeNode,
  type CreateCategoryBody,
  type UpdateCategoryBody,
} from '../../openapi/schemas/categories.schema.js';
import { CategoriesService } from './categories.service.js';

/**
 * `/admin/categories` (T3.05). Admin-only at the class level; unsafe
 * methods carry `CsrfGuard` for cookie-authenticated console callers
 * (bearer callers are exempt inside the guard). `DELETE` deactivates
 * and returns the category — rows are never deleted (gap G13).
 */
@Controller('admin/categories')
@Roles('admin')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.categoryMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateCategoryBodySchema)) body: CreateCategoryBody,
    @Req() request: Request,
  ): Promise<CategoryResponse> {
    return this.categories.create(caller, body, { ip: clientIp(request) });
  }

  @Get()
  @RateLimit(RATE_LIMITS.categoryReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(CategoryAdminListQuerySchema))
    query: CategoryAdminListQuery,
  ): Promise<CursorPage<CategoryResponse>> {
    return this.categories.listAdmin(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.categoryReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<CategoryResponse> {
    return this.categories.get(caller, id);
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.categoryMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateCategoryBodySchema)) body: UpdateCategoryBody,
    @Req() request: Request,
  ): Promise<CategoryResponse> {
    return this.categories.update(caller, id, body, { ip: clientIp(request) });
  }

  @Delete(':id')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.categoryMutations)
  deactivate(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<CategoryResponse> {
    return this.categories.deactivate(caller, id, { ip: clientIp(request) });
  }
}

/**
 * `GET /categories` (T3.05): the public tree. Anonymous shoppers
 * browse the taxonomy before login; only active categories appear,
 * and an inactive ancestor hides its whole subtree. The taxonomy
 * changes rarely, so the response is briefly cacheable — a
 * deactivation is visible within a minute at the outside, and
 * `stale-while-revalidate` keeps a slow origin off the shopfront.
 */
@Controller('categories')
export class PublicCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @Public()
  @RateLimit(RATE_LIMITS.publicCategories)
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  tree(): Promise<CategoryTreeNode[]> {
    return this.categories.publicTree();
  }
}
