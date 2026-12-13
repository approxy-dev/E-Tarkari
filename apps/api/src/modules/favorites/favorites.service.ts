import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type { FavoriteItem, FavoritesQuery } from '../../openapi/schemas/favorites.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { imageFields } from '../stores/stores.service.js';
import { FavoritesRepository, type FavoriteRow } from './favorites.repository.js';
import { decodeFavoritesCursor, isUuidShape } from './favorites.rules.js';

/**
 * Favorites (T4.03), customer only by the global `RolesGuard` and
 * repeated here for internal callers: the saved list is a shopper's,
 * and riders/owners/admins have no list to read — their 403 is the
 * guard's, before any of this runs.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §3:
 *
 *   1. `PUT` answers 200 for a first save and a repeat alike (the
 *      devices rule, T2.16), with the favorite as the list renders
 *      it — current price/stock, original `favoritedAt`. A repeat
 *      save does not move the item to the top: the list is "when I
 *      saved it", and a heart re-tapped by a retrying client must
 *      not reshuffle it.
 *   2. The product must be live (active, not deleted, approved
 *      store) or the answer is the catalog's 404 — a customer cannot
 *      save what shoppers cannot see. Liveness is checked at
 *      admission and again on every list read; a product deactivated
 *      in the instant after the check leaves a row that simply does
 *      not render until restored, the same state as deactivating it
 *      a second after a successful save.
 *   3. At most {@link MAX_FAVORITES_PER_CUSTOMER} rows per customer,
 *      refused with 409 `FAVORITE_LIMIT_REACHED` rather than pruned:
 *      a favorite is a deliberate save (contrast device tokens,
 *      where the device in hand must win), so silently dropping the
 *      oldest would lose data the customer chose to keep, while a
 *      refusal lets the client ask them to remove one. Hidden rows
 *      (non-live products) count — they return on restore.
 *   4. `DELETE` is 204 whether or not a row went, malformed id
 *      included — the devices rule again: the answer reveals nothing
 *      about anyone's list, and a retry after a lost response is
 *      safe. It removes hidden rows too, freeing cap slots.
 *
 * No audit rows: saving a favorite is not consequential (the cart's
 * roadmap line makes the same call), and no trigger watches the
 * table. Mutations serialise on the caller's user row (see the
 * repository), so the cap is decided against a stable set.
 */

/**
 * The per-customer favorites cap. Five hundred is far beyond a
 * grocery list anyone curates — it exists so one account cannot
 * accumulate unbounded rows that every list read joins against —
 * while never being a limit a real shopper meets.
 */
export const MAX_FAVORITES_PER_CUSTOMER = 500;

@Injectable()
export class FavoritesService {
  constructor(
    private readonly db: DbService,
    private readonly repo: FavoritesRepository,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  /** `GET /me/favorites`: the caller's live favorites, newest saved first. */
  async list(caller: AuthenticatedUser, query: FavoritesQuery): Promise<CursorPage<FavoriteItem>> {
    this.requireCustomer(caller);
    // Decode before the database: a malformed cursor is a 422 about
    // the request, answered the same for every caller.
    const cursor = query.cursor === undefined ? null : decodeFavoritesCursor(query.cursor);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.list(caller.id, { cursor, fetchLimit: limit + 1 });
    return cursorPage(
      rows,
      limit,
      (row) => this.toItem(row),
      (row) => ({ t: row.favorited_at_cursor, id: row.product_id }),
    );
  }

  /**
   * `PUT /me/favorites/:productId`: save the product, idempotently.
   * The answer is the favorite as the list renders it right now, so
   * a client can insert it without a follow-up read.
   */
  async add(caller: AuthenticatedUser, productId: string): Promise<FavoriteItem> {
    this.requireCustomer(caller);
    if (!isUuidShape(productId)) throw Errors.notFound('product');
    const row = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        if (!(await this.repo.isLiveProduct(client, productId))) {
          throw Errors.notFound('product');
        }
        // A repeat save succeeds even at the cap: it adds no row.
        if (!(await this.repo.favoriteExists(client, caller.id, productId))) {
          const count = await this.repo.countForCustomer(client, caller.id);
          if (count >= MAX_FAVORITES_PER_CUSTOMER) {
            throw new AppError('FAVORITE_LIMIT_REACHED', {
              max: MAX_FAVORITES_PER_CUSTOMER,
            });
          }
          await this.repo.insert(client, caller.id, productId);
        }
        const item = await this.repo.findItem(client, caller.id, productId);
        // The product stopped being live (or was hard-deleted,
        // cascading the row away) between the check and the read:
        // the same 404 as if it had never been live.
        if (item === null) throw Errors.notFound('product');
        return item;
      },
      { retries: 2 },
    );
    return this.toItem(row);
  }

  /**
   * `DELETE /me/favorites/:productId`: remove the caller's save.
   * Only their own row can go; another customer's favorite, a
   * product never saved and a malformed id are all the same silent
   * success.
   */
  async remove(caller: AuthenticatedUser, productId: string): Promise<void> {
    this.requireCustomer(caller);
    await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        if (isUuidShape(productId)) {
          await this.repo.deleteForCustomer(client, caller.id, productId);
        }
      },
      { retries: 2 },
    );
  }

  private requireCustomer(caller: AuthenticatedUser): void {
    if (caller.role !== 'customer') throw Errors.forbidden();
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toItem(row: FavoriteRow): FavoriteItem {
    return {
      productId: row.product_id,
      storeId: row.store_id,
      storeSlug: row.store_slug,
      storeNameEn: row.store_name_en,
      storeNameNe: row.store_name_ne,
      nameEn: row.name_en,
      nameNe: row.name_ne,
      imageUrl: imageFields(row.image_url, 'product_image', this.storage).url,
      minVariantPrice: row.min_variant_price,
      inStock: row.in_stock,
      bestVariant: row.best_variant,
      favoritedAt: row.favorited_at.toISOString(),
    };
  }
}
