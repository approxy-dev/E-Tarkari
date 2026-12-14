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
  AddCartItemSchema,
  CartQuerySchema,
  PatchCartItemSchema,
  type AddCartItem,
  type CartListResponse,
  type CartQuery,
  type CartResponse,
  type PatchCartItem,
} from '../../openapi/schemas/cart.schema.js';
import { CartService } from './cart.service.js';

/**
 * `/me/cart` (T4.04): the customer's cart, one active cart per store.
 *
 * Customer-only at the class level (the favorites pattern); unsafe
 * methods carry `CsrfGuard` for cookie-authenticated callers.
 *
 * Every operation answers the whole cart envelope with 200 —
 * including `POST`, whether it created the cart, created the line or
 * only incremented it, and the DELETEs, which answer the resulting
 * (possibly empty) cart instead of 204 — so a client always syncs
 * lines and totals from the response (phase4-notes §4). The item
 * `:id` is passed through unvalidated; the service answers a
 * malformed or foreign id with the one ownership 404.
 */
@Controller('me/cart')
@Roles('customer')
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  @RateLimit(RATE_LIMITS.cartReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(CartQuerySchema)) query: CartQuery,
  ): Promise<CartResponse> {
    return this.cart.get(caller, query);
  }

  @Post('items')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.cartMutations)
  addItem(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(AddCartItemSchema)) body: AddCartItem,
  ): Promise<CartResponse> {
    return this.cart.addItem(caller, body);
  }

  @Patch('items/:id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.cartMutations)
  patchItem(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PatchCartItemSchema)) body: PatchCartItem,
  ): Promise<CartResponse> {
    return this.cart.patchItem(caller, id, body);
  }

  @Delete('items/:id')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.cartMutations)
  removeItem(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<CartResponse> {
    return this.cart.removeItem(caller, id);
  }

  @Delete()
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.cartMutations)
  clear(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(CartQuerySchema)) query: CartQuery,
  ): Promise<CartResponse> {
    return this.cart.clear(caller, query);
  }
}

/**
 * `/me/carts` (T8.05): every active cart the customer holds. A
 * separate controller because the path is the plural sibling of
 * `/me/cart`, not a child of it. Customer-only, read-only, so no
 * CSRF guard (safe method); the cart-read rate limit applies.
 */
@Controller('me/carts')
@Roles('customer')
export class CartsController {
  constructor(private readonly cart: CartService) {}

  @Get()
  @RateLimit(RATE_LIMITS.cartReads)
  list(@CurrentUser() caller: AuthenticatedUser): Promise<CartListResponse> {
    return this.cart.list(caller);
  }
}
