import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
// Value import: `DbService` is a constructor parameter, and decorator
// metadata erases type-only imports, which leaves Nest unable to resolve
// it at boot.
import { DbService } from '../../db/db.service.js';

/**
 * The caller as ownership checks need them: the id and role from the
 * verified token (`@CurrentUser()`), nothing the client can assert.
 */
export type OwnershipCaller = Pick<AuthenticatedUser, 'id' | 'role'>;

export interface StoreAccessOptions {
  /**
   * Only the store's owner (or an admin) passes; `store_staff` membership
   * does not. For the decisions a staff account must not make — payouts,
   * staff management, closing the store — as opposed to day-to-day
   * operations, where staff access is the point.
   */
  ownerOnly?: boolean;
  /**
   * Answer `404 NOT_FOUND` instead of `403 FORBIDDEN` when access is
   * refused, so the response does not confirm the object exists.
   * Defaults to `true`: these checks guard lookups by id, and a 403 for
   * "exists but not yours" beside a 404 for "does not exist" is an
   * existence oracle an attacker can enumerate ids against. Pass `false`
   * only where the caller already legitimately knows the object exists
   * (it was listed to them) and the clearer 403 helps the client explain
   * itself.
   */
  hideExistence?: boolean;
}

export interface SelfAccessOptions {
  /**
   * Let an admin pass for another user's id. Defaults to `false`, unlike
   * store access: "self" checks guard things like password change and
   * account deletion, where even an admin acting as the user is the
   * wrong outcome. Opt in only for read/admin tooling routes, which
   * should usually be `@Roles('admin')` instead.
   */
  allowAdmin?: boolean;
  /** As `StoreAccessOptions.hideExistence`; defaults to `true`. */
  hideExistence?: boolean;
}

/**
 * The one ownership failure (T2.14 §5: consistency).
 *
 * Every ownership refusal in the API goes through here so the status a
 * cross-owner probe receives is a single decision, not a per-service
 * habit the T2.18 role-matrix test would have to guess at: `404` by
 * default (existence is not confirmed), `403` only when the caller
 * explicitly opts out of hiding. Exported for the services whose
 * ownership rule is a `WHERE user_id = $caller` clause rather than a
 * call into this service (addresses, T2.15) — they throw this, not a
 * hand-rolled error, when the row is not theirs.
 */
export function ownershipFailure(hideExistence = true): never {
  throw hideExistence ? Errors.notFound() : Errors.forbidden();
}

/** Shape check only; the database remains the authority on existence. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether this caller may touch that object (T2.14).
 *
 * `RolesGuard` decides what *kind* of caller may reach a route; this
 * service decides whether *this* caller may reach *that* store or that
 * user's data. The two are deliberately separate: a `store_owner` role
 * proves nothing about a particular store, and conflating them is how
 * cross-store access ships.
 *
 * The store check is one parameterized query, not a load-then-compare in
 * application code: the owner branch and the staff branch are a `UNION
 * ALL` over `stores`/`store_staff`, both filtered to live stores
 * (`deleted_at IS NULL` — `store_staff` has no `deleted_at` of its own,
 * so the join carries the store's). One round trip, no window where the
 * row changes between checking and using the answer beyond what any
 * check-then-act already has, and nothing about the store is loaded
 * into the response path.
 */
@Injectable()
export class OwnershipService {
  constructor(private readonly db: DbService) {}

  /**
   * Throws unless `user` owns the store, is staff of it (unless
   * `ownerOnly`), or is an admin.
   *
   * Admin passes without a query — including for a store id that does
   * not exist. Existence for an admin is the caller's own lookup's job
   * (it will 404 there); making this check double as an existence check
   * would give admins and owners different answers for the same missing
   * store for no security gain, since admins may see every store.
   *
   * A malformed (non-UUID) id is an ownership failure, not a 422: the
   * caller learns the same thing as for a well-formed id that is not
   * theirs, and the query never reaches PostgreSQL's `22P02`.
   */
  async assertStoreAccess(
    user: OwnershipCaller,
    storeId: string,
    options: StoreAccessOptions = {},
  ): Promise<void> {
    if (user.role === 'admin') return;
    if (!UUID_SHAPE.test(storeId)) ownershipFailure(options.hideExistence);

    // Two constant statements, chosen by the boolean — never built from
    // caller input. `ownerOnly` removes the staff branch entirely rather
    // than filtering it, so the query that runs is the query a reader
    // sees.
    const sql = options.ownerOnly
      ? `SELECT 1 AS found FROM stores
          WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL
          LIMIT 1`
      : `SELECT 1 AS found FROM stores
          WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL
          UNION ALL
          SELECT 1 FROM store_staff ss
            JOIN stores s ON s.id = ss.store_id
           WHERE ss.store_id = $1 AND ss.user_id = $2 AND s.deleted_at IS NULL
          LIMIT 1`;

    const row = await this.db.queryOne<{ found: number }>(sql, [storeId, user.id]);
    if (row === null) ownershipFailure(options.hideExistence);
  }

  /**
   * Throws unless the caller *is* `ownerUserId` (or, only when opted in,
   * an admin). Synchronous and query-free: both ids are already known,
   * so there is nothing to look up and no reason to make callers await.
   */
  assertSelf(user: OwnershipCaller, ownerUserId: string, options: SelfAccessOptions = {}): void {
    if (user.id === ownerUserId) return;
    if (options.allowAdmin && user.role === 'admin') return;
    ownershipFailure(options.hideExistence);
  }
}
