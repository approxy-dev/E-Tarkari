import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { OfferCandidate } from './offer-discount.rules.js';

/**
 * The offer reads behind discount computation (T4.05; CRUD is
 * T4.06). Two shapes: one offer by code (any state — the rules
 * decide what its state means and what may be revealed), and the
 * auto-applied candidates for a store (pre-filtered to approved,
 * active, in-window, this-store-or-platform, so the common quote
 * reads a handful of rows; the rules still judge every candidate,
 * because placement reuses this inside its transaction where the
 * pre-filter is not the authority).
 *
 * Every read also carries the customer facts eligibility needs —
 * prior-order existence and this customer's unreleased redemption
 * count per offer — and the database's `now()`, so the window is
 * judged on the same clock `guard_offer_redemption` will use.
 * Targets ride as id arrays; a targeted offer with no target rows
 * simply has an empty eligible set.
 *
 * Reads accept a transaction client so placement (T4.07) evaluates
 * inside its `withTx` and sees its own writes; the quote passes
 * null and reads the pool, writing nothing.
 */

export interface OfferRow extends Row {
  id: string;
  scope: string;
  store_id: string | null;
  code: string | null;
  title_en: string;
  title_ne: string;
  discount_type: string;
  discount_value: string;
  max_discount_amount: string | null;
  min_order_amount: string;
  applies_to: string;
  target_product_ids: string[];
  target_category_ids: string[];
  starts_at: Date;
  ends_at: Date;
  usage_limit_total: number | null;
  usage_limit_per_user: number | null;
  used_count: number;
  first_order_only: boolean;
  approval: string;
  is_active: boolean;
  user_redemption_count: number;
  has_prior_order: boolean;
  db_now: Date;
}

/** One offer read: the candidates plus the facts judged beside them. */
export interface OfferRead {
  candidates: OfferCandidate[];
  hasPriorOrder: boolean;
  now: Date;
}

const OFFER_SELECT = `
  SELECT o.id, o.scope, o.store_id, o.code, o.title_en, o.title_ne,
         o.discount_type, o.discount_value::text AS discount_value,
         o.max_discount_amount::text AS max_discount_amount,
         o.min_order_amount::text AS min_order_amount,
         o.applies_to,
         COALESCE((SELECT array_agg(t.product_id) FROM offer_targets t
                    WHERE t.offer_id = o.id AND t.product_id IS NOT NULL),
                  '{}'::uuid[]) AS target_product_ids,
         COALESCE((SELECT array_agg(t.category_id) FROM offer_targets t
                    WHERE t.offer_id = o.id AND t.category_id IS NOT NULL),
                  '{}'::uuid[]) AS target_category_ids,
         o.starts_at, o.ends_at,
         o.usage_limit_total, o.usage_limit_per_user, o.used_count,
         o.first_order_only, o.approval, o.is_active,
         (SELECT count(*)::int FROM offer_redemptions r
           WHERE r.offer_id = o.id AND r.customer_id = $1
             AND r.released_at IS NULL) AS user_redemption_count,
         EXISTS (SELECT 1 FROM orders ord
                  WHERE ord.customer_id = $1
                    AND ord.status NOT IN ('cancelled', 'rejected'))
           AS has_prior_order,
         now() AS db_now
    FROM offers o`;

@Injectable()
export class OffersRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The offer a code names, in any state and any scope, or no
   * candidates when the code is unknown. Lookup is case-insensitive
   * (`uq_offer_code` is on `upper(code)`), so `fest50` finds
   * `FEST50`. Whether the row may be revealed is the rules' call.
   */
  async findByCode(client: TxClient | null, customerId: string, code: string): Promise<OfferRead> {
    const rows = await this.query(
      client,
      `${OFFER_SELECT} WHERE o.code IS NOT NULL AND upper(o.code) = upper($2)`,
      [customerId, code],
    );
    return toRead(rows);
  }

  /**
   * Auto-applied candidates (`code IS NULL`) that could apply at
   * this store: platform scope everywhere, store scope only here,
   * approved, active and in window at the database's `now()`
   * (inclusive end, the redemption guard's window). Limits,
   * first-order, minimums and eligibility are judged by the rules
   * per cart, so they are not filtered here.
   */
  async findAutoCandidates(
    client: TxClient | null,
    customerId: string,
    storeId: string,
  ): Promise<OfferRead> {
    const rows = await this.query(
      client,
      `${OFFER_SELECT}
        WHERE o.code IS NULL
          AND o.is_active AND o.approval = 'approved'
          AND o.starts_at <= now() AND o.ends_at >= now()
          AND (o.scope = 'platform' OR o.store_id = $2)
        ORDER BY o.ends_at, o.id`,
      [customerId, storeId],
    );
    return toRead(rows);
  }

  /** Runs a read on the transaction client when given, else the pool. */
  private async query(
    client: TxClient | null,
    text: string,
    params: readonly unknown[],
  ): Promise<OfferRow[]> {
    if (client !== null) {
      const { rows } = await client.query<OfferRow>(text, params);
      return rows;
    }
    return this.db.query<OfferRow>(text, params);
  }
}

function toRead(rows: OfferRow[]): OfferRead {
  return {
    candidates: rows.map(toCandidate),
    // The facts repeat on every row; with no rows they are moot
    // (an unknown code is rejected before facts matter).
    hasPriorOrder: rows[0]?.has_prior_order ?? false,
    now: rows[0]?.db_now ?? new Date(),
  };
}

function toCandidate(row: OfferRow): OfferCandidate {
  return {
    id: row.id,
    scope: row.scope as OfferCandidate['scope'],
    storeId: row.store_id,
    code: row.code,
    titleEn: row.title_en,
    titleNe: row.title_ne,
    discountType: row.discount_type as OfferCandidate['discountType'],
    discountValue: row.discount_value,
    maxDiscountAmount: row.max_discount_amount,
    minOrderAmount: row.min_order_amount,
    appliesTo: row.applies_to as OfferCandidate['appliesTo'],
    targetProductIds: row.target_product_ids,
    targetCategoryIds: row.target_category_ids,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    usageLimitTotal: row.usage_limit_total,
    usageLimitPerUser: row.usage_limit_per_user,
    usedCount: row.used_count,
    firstOrderOnly: row.first_order_only,
    approval: row.approval,
    isActive: row.is_active,
    userRedemptionCount: row.user_redemption_count,
  };
}
