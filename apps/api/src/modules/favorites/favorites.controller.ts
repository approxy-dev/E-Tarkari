import { Controller, Delete, Get, HttpCode, Param, Put, Query, UseGuards } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  FavoritesQuerySchema,
  type FavoriteItem,
  type FavoritesQuery,
} from '../../openapi/schemas/favorites.schema.js';
import { FavoritesService } from './favorites.service.js';

/**
 * `/me/favorites` (T4.03): the customer's saved list.
 *
 * Customer-only at the class level, so a handler added later
 * inherits the audience instead of forgetting it; riders, owners,
 * staff and admins get the guard's 403 and anonymous callers its
 * 401. Unsafe methods carry `CsrfGuard` for cookie-authenticated
 * callers (the global auth guard accepts the `et_at` cookie here
 * too); bearer callers — the mobile apps — are exempt inside the
 * guard.
 *
 * Status codes, decided in `docs/phase4-notes.md` §3: `PUT` answers
 * 200 for a first save and a repeat alike, with the favorite as the
 * list renders it (current price/stock, original `favoritedAt`), so
 * the response never distinguishes them and a retry is safe.
 * `DELETE` answers 204 whether or not a row was removed — another
 * customer's favorite, a never-saved product and a malformed id are
 * indistinguishable. The `:productId` is passed through unvalidated;
 * the service answers a malformed id with the `PUT` 404 / `DELETE`
 * 204 above, never a validation error that would teach a caller
 * which ids are well-formed.
 */
@Controller('me/favorites')
@Roles('customer')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @RateLimit(RATE_LIMITS.favoriteReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(FavoritesQuerySchema)) query: FavoritesQuery,
  ): Promise<CursorPage<FavoriteItem>> {
    return this.favorites.list(caller, query);
  }

  @Put(':productId')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.favoriteMutations)
  add(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('productId') productId: string,
  ): Promise<FavoriteItem> {
    return this.favorites.add(caller, productId);
  }

  @Delete(':productId')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.favoriteMutations)
  async remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('productId') productId: string,
  ): Promise<void> {
    await this.favorites.remove(caller, productId);
  }
}
