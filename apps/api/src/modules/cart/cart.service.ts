import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AddCartItem,
  CartItem,
  CartListItem,
  CartListResponse,
  CartQuery,
  CartResponse,
  PatchCartItem,
} from '../../openapi/schemas/cart.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { toFlashDealSummary } from '../home-feed/flash-deal.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';
import { imageFields } from '../stores/stores.service.js';
import { CartRepository, type CartItemRow, type CartViewRow } from './cart.repository.js';
import { cartTotals, formatMilli, isUuidShape, validateCartQuantity } from './cart.rules.js';

/**
 * Cart (T4.04), customer only by the global `RolesGuard` and
 * repeated here for internal callers.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §4:
 *
 *   1. **No row until the first add.** `GET` with no active cart
 *      answers the empty envelope (`cart: null`, zero totals) and
 *      writes nothing; a store that is missing or not approved is
 *      the catalog 404 — unless a cart already exists there, which
 *      stays readable (and clearable) after a suspension.
 *   2. **POST increments.** Adding a variant already in the cart
 *      adds to its line; the merged quantity is what min/max/step
 *      and stock judge. The `unit_price_at_add` snapshot is the
 *      first-add price and is never refreshed by an increment or a
 *      PATCH, so `priceChanged` keeps meaning "moved since you
 *      first put this in". Remove + re-add takes a fresh snapshot.
 *   3. **Stock is validated, not reserved.** A merged/set quantity
 *      above `v_variant_stock.available_units` is 409
 *      `OUT_OF_STOCK` with `availableUnits` in params. Stock can
 *      still drain afterwards; the line then renders
 *      `stockSufficient: false` and placement re-validates.
 *   4. **Cross-store is 422, non-live is 404.** A live variant of
 *      another store named against this store is a mismatched pair
 *      the client can fix (`variant_store_mismatch` field error);
 *      an inactive variant/product or unapproved store is the
 *      catalog's indistinguishable 404. `guard_item_store` is the
 *      database backstop either way.
 *   5. **PATCH `"0"` removes the line** (stepper-to-zero), DELETE
 *      item/cart answer the resulting envelope, and clearing
 *      **abandons** the cart rather than deleting it — the same
 *      transition as the 7-day stale-cart job, freeing
 *      `uq_active_cart` for a fresh cart on the next add. Deleting
 *      the last line keeps the (now empty) active cart.
 *   6. At most {@link MAX_CART_LINES} distinct lines, refused with
 *      409 `CART_LIMIT_REACHED` for a new line; incrementing an
 *      existing line at the cap still succeeds.
 *
 * Every mutation answers 200 with the whole cart envelope — POST
 * included, whether it created the cart, the line, or only
 * incremented — so the answer never distinguishes them and a client
 * always syncs totals from the response. No audit rows: a cart is
 * not consequential (the roadmap's call, as with favorites).
 * Mutations serialise on the user row, then the cart row (see the
 * repository), so parallel adds merge exactly.
 */

/**
 * The per-cart line cap. One hundred distinct lines is beyond any
 * grocery order a rider carries; the bound exists so one cart cannot
 * accumulate unbounded lines every read joins and prices.
 */
export const MAX_CART_LINES = 100;

@Injectable()
export class CartService {
  constructor(
    private readonly db: DbService,
    private readonly repo: CartRepository,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  /** `GET /me/cart?storeId`: the active cart, or the empty envelope. Never writes. */
  async get(caller: AuthenticatedUser, query: CartQuery): Promise<CartResponse> {
    this.requireCustomer(caller);
    const view = await this.repo.findViewByStore(null, caller.id, query.storeId);
    if (view !== null) return this.toResponse(view);
    // No cart: an approved store answers empty; anything else is the
    // catalog 404, so the endpoint cannot probe store existence
    // beyond what discovery already shows. An existing cart above
    // stays readable even if the store was since suspended.
    if (!(await this.repo.isLiveStore(null, query.storeId))) {
      throw Errors.notFound('store');
    }
    return emptyCart(query.storeId);
  }

  /**
   * `GET /me/carts` (T8.05): every active cart the caller holds,
   * most recently active first, each with its store summary. The
   * per-store read cannot discover carts — it needs a `storeId` —
   * so a customer who shopped on mobile (or last week) had no way
   * to find those carts on web, and no header badge could count
   * them. Never writes; empty active carts are listed too.
   */
  async list(caller: AuthenticatedUser): Promise<CartListResponse> {
    this.requireCustomer(caller);
    const views = await this.repo.findViewsByCustomer(caller.id);
    return { carts: views.map((view) => this.toListItem(view)) };
  }

  /**
   * `POST /me/cart/items`: create/reuse the active cart and add or
   * increment the variant's line, answering the whole cart.
   */
  async addItem(caller: AuthenticatedUser, body: AddCartItem): Promise<CartResponse> {
    this.requireCustomer(caller);
    const addMilli = quantityToMilli(body.quantity);
    const view = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        if (!(await this.repo.isLiveStore(client, body.storeId))) {
          throw Errors.notFound('store');
        }
        const variant = await this.repo.findVariant(client, body.variantId);
        if (variant === null || !variant.is_live) throw Errors.notFound('variant');
        if (variant.store_id !== body.storeId) {
          throw Errors.validation([{ field: 'variantId', rule: 'variant_store_mismatch' }]);
        }
        if (addMilli === 0n) {
          // An increment of nothing is below any minimum; naming the
          // minimum keeps the stepper guidance identical to a
          // too-small first add.
          throw new AppError('QTY_MIN_INVALID', {
            quantity: '0.000',
            minOrderQty: formatMilli(quantityToMilli(variant.min_order_qty)),
          });
        }

        const cartId =
          (await this.repo.lockActiveCart(client, caller.id, body.storeId)) ??
          (await this.repo.createCart(client, caller.id, body.storeId));
        const line = await this.repo.findLine(client, cartId, body.variantId);
        const mergedMilli = (line === null ? 0n : quantityToMilli(line.quantity)) + addMilli;
        validateCartQuantity(mergedMilli, variant, variant.available_units);

        if (line === null) {
          if ((await this.repo.countLines(client, cartId)) >= MAX_CART_LINES) {
            throw new AppError('CART_LIMIT_REACHED', { max: MAX_CART_LINES });
          }
          await this.repo.insertLine(
            client,
            cartId,
            body.variantId,
            formatMilli(mergedMilli),
            variant.price,
          );
        } else {
          // Increment: quantity only — the first-add snapshot stands.
          await this.repo.setLineQuantity(client, line.id, formatMilli(mergedMilli));
        }
        await this.repo.touchCart(client, cartId);
        return this.requireView(client, cartId);
      },
      { retries: 2 },
    );
    return this.toResponse(view);
  }

  /**
   * `PATCH /me/cart/items/:id`: set a line's quantity; `"0"` removes
   * it. Another customer's line, a line in a non-active cart and a
   * malformed id are the one ownership 404.
   */
  async patchItem(
    caller: AuthenticatedUser,
    itemId: string,
    body: PatchCartItem,
  ): Promise<CartResponse> {
    this.requireCustomer(caller);
    if (!isUuidShape(itemId)) throw Errors.notFound('cart_item');
    const quantityMilli = quantityToMilli(body.quantity);
    const view = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const item = await this.repo.findOwnedItem(client, caller.id, itemId);
        if (item === null) throw Errors.notFound('cart_item');
        if ((await this.repo.lockCartById(client, item.cart_id)) !== 'active') {
          throw Errors.notFound('cart_item');
        }
        if (quantityMilli === 0n) {
          await this.repo.deleteLine(client, item.item_id);
        } else {
          // A non-live line skips only the stock check: the customer
          // must still manage their own cart, and checkout refuses
          // the line. Min/max/step still judge the quantity.
          validateCartQuantity(quantityMilli, item, item.is_live ? item.available_units : null);
          await this.repo.setLineQuantity(client, item.item_id, formatMilli(quantityMilli));
        }
        await this.repo.touchCart(client, item.cart_id);
        return this.requireView(client, item.cart_id);
      },
      { retries: 2 },
    );
    return this.toResponse(view);
  }

  /** `DELETE /me/cart/items/:id`: remove a line, answering the cart. Unknown line is 404. */
  async removeItem(caller: AuthenticatedUser, itemId: string): Promise<CartResponse> {
    this.requireCustomer(caller);
    if (!isUuidShape(itemId)) throw Errors.notFound('cart_item');
    const view = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const item = await this.repo.findOwnedItem(client, caller.id, itemId);
        if (item === null) throw Errors.notFound('cart_item');
        if ((await this.repo.lockCartById(client, item.cart_id)) !== 'active') {
          throw Errors.notFound('cart_item');
        }
        await this.repo.deleteLine(client, item.item_id);
        await this.repo.touchCart(client, item.cart_id);
        return this.requireView(client, item.cart_id);
      },
      { retries: 2 },
    );
    return this.toResponse(view);
  }

  /**
   * `DELETE /me/cart?storeId`: abandon the active cart at the store,
   * answering the empty envelope. Idempotent — no cart is the same
   * answer — and never gated on the store still being approved: a
   * customer can always clear their own cart.
   */
  async clear(caller: AuthenticatedUser, query: CartQuery): Promise<CartResponse> {
    this.requireCustomer(caller);
    await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const cartId = await this.repo.lockActiveCart(client, caller.id, query.storeId);
        if (cartId !== null) await this.repo.abandonCart(client, cartId);
      },
      { retries: 2 },
    );
    return emptyCart(query.storeId);
  }

  /**
   * Reorder's fresh cart (T5.07), inside the caller's transaction
   * with the customer row already locked (the orders service owns
   * the transaction, the source-order judgement and the audit row;
   * this owns the cart mechanics). The existing active cart at the
   * store is **abandoned and replaced** — the clear transition,
   * lines kept as history — never merged into, so a reorder cannot
   * silently double quantities the customer was already building.
   * Lines arrive pre-judged addable, each with the snapshot price
   * its `priceChanged` flag should compare against (the source
   * order's unit price), and insert staggered so the view renders
   * them in source order. At least one line is required: the
   * all-skipped reorder writes nothing and never reaches here.
   */
  async replaceWithReorderLines(
    client: TxClient,
    customerId: string,
    storeId: string,
    lines: readonly { variantId: string; quantity: string; unitPriceAtAdd: string }[],
  ): Promise<{ cart: CartResponse; replacedCartId: string | null }> {
    const replacedCartId = await this.repo.lockActiveCart(client, customerId, storeId);
    if (replacedCartId !== null) await this.repo.abandonCart(client, replacedCartId);
    const cartId = await this.repo.createCart(client, customerId, storeId);
    for (const [index, line] of lines.entries()) {
      await this.repo.insertLine(
        client,
        cartId,
        line.variantId,
        line.quantity,
        line.unitPriceAtAdd,
        index,
      );
    }
    await this.repo.touchCart(client, cartId);
    return { cart: this.toResponse(await this.requireView(client, cartId)), replacedCartId };
  }

  /**
   * The active cart envelope inside a transaction, or the empty
   * envelope — reorder's all-skipped answer (T5.07): the existing
   * cart untouched, or no cart, exactly as a cart read would say.
   * Unlike `get`, a non-live store is not a 404 here: the source
   * order proved the store, and its suspension is a skip reason,
   * not a probe.
   */
  async currentEnvelope(
    client: TxClient,
    customerId: string,
    storeId: string,
  ): Promise<CartResponse> {
    const view = await this.repo.findViewByStore(client, customerId, storeId);
    return view === null ? emptyCart(storeId) : this.toResponse(view);
  }

  private requireCustomer(caller: AuthenticatedUser): void {
    if (caller.role !== 'customer') throw Errors.forbidden();
  }

  /** The cart view inside a mutation; absence means it was abandoned mid-transaction. */
  private async requireView(
    client: Parameters<CartRepository['findViewById']>[0],
    cartId: string,
  ): Promise<CartViewRow> {
    const view = await this.repo.findViewById(client, cartId);
    if (view === null) throw Errors.notFound('cart');
    return view;
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toResponse(view: CartViewRow): CartResponse {
    const totals = cartTotals(
      view.items.map((item) => ({
        currentUnitPrice: item.current_unit_price,
        regularUnitPrice: item.regular_unit_price,
        quantity: item.quantity,
        flashDeal:
          item.deal_price === null
            ? null
            : { dealPrice: item.deal_price, remaining: item.deal_remaining },
      })),
    );
    return {
      cart: {
        id: view.cart_id,
        storeId: view.store_id,
        status: 'active',
        createdAt: view.created_at.toISOString(),
        updatedAt: view.updated_at.toISOString(),
      },
      storeId: view.store_id,
      items: view.items.map((item, index) => this.toItem(item, totals.lineTotals[index]!)),
      subtotal: totals.subtotal,
      itemCount: totals.itemCount,
    };
  }

  /** The list item: the per-store envelope plus the store summary. */
  private toListItem(view: CartViewRow): CartListItem {
    const envelope = this.toResponse(view);
    return {
      ...envelope,
      // A listed cart exists by construction; toResponse only
      // answers `cart: null` for the empty envelope, never here.
      cart: envelope.cart!,
      store: {
        id: view.store_id,
        slug: view.store_slug,
        nameEn: view.store_name_en,
        nameNe: view.store_name_ne,
        logoUrl: imageFields(view.store_logo_url, 'store_logo', this.storage).url,
        status: view.store_status as CartListItem['store']['status'],
        openNow: view.store_open_now,
      },
    };
  }

  private toItem(row: CartItemRow, lineTotal: string): CartItem {
    const availableMilli = quantityToMilli(row.available_units);
    return {
      id: row.id,
      variantId: row.variant_id,
      productId: row.product_id,
      productNameEn: row.product_name_en,
      productNameNe: row.product_name_ne,
      variantNameEn: row.variant_name_en,
      variantNameNe: row.variant_name_ne,
      unit: row.unit as CartItem['unit'],
      imageUrl: imageFields(row.image_url, 'product_image', this.storage).url,
      quantity: row.quantity,
      unitPriceAtAdd: row.unit_price_at_add,
      currentUnitPrice: row.current_unit_price,
      regularUnitPrice: row.regular_unit_price,
      flashDeal: toFlashDealSummary(row, row.regular_unit_price),
      currentMrp: row.current_mrp,
      priceChanged: moneyToPaisa(row.current_unit_price) !== moneyToPaisa(row.unit_price_at_add),
      lineTotal,
      availableUnits: row.available_units,
      inStock: row.is_live && availableMilli > 0n,
      stockSufficient: row.is_live && availableMilli >= quantityToMilli(row.quantity),
      allowFractional: row.allow_fractional,
      minOrderQty: row.min_order_qty,
      qtyStep: row.qty_step,
      maxOrderQty: row.max_order_qty,
      addedAt: new Date(row.added_at).toISOString(),
    };
  }
}

/** The no-cart answer: same envelope, `cart: null`, zero totals. */
function emptyCart(storeId: string): CartResponse {
  return { cart: null, storeId, items: [], subtotal: '0.00', itemCount: 0 };
}
