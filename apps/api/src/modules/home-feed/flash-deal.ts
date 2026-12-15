import type { FlashDealSummary } from '../../openapi/schemas/common.schema.js';
import { flashDiscountPct } from '../riders/redesign.rules.js';

/**
 * The live flash deal on a variant (0032), shared by every pricing
 * read — catalog, favorites, cart, checkout, home feed — so display
 * and charge can never disagree about which deal applies. A deal
 * applies only while active, inside its window, under its stock
 * cap, and strictly below the variant's current regular price
 * (a price cut under a live deal must not turn the "deal" into a
 * markup). Cheapest deal wins; ties break by soonest expiry.
 *
 * The fragment is a LEFT JOIN LATERAL aliased `fd`; callers select
 * `fd.deal_id`, `fd.deal_price`, `fd.deal_ends_at`,
 * `fd.deal_remaining` (null = uncapped). Aliases are constants from
 * this file, never caller input.
 */
export function flashDealLateral(
  variantIdExpr: string,
  storeIdExpr: string,
  regularPriceExpr: string,
): string {
  return `LEFT JOIN LATERAL (
    SELECT d.id AS deal_id, d.deal_price::text AS deal_price,
           d.ends_at AS deal_ends_at,
           CASE WHEN d.stock_limit IS NULL THEN NULL
                ELSE trim_scale(d.stock_limit - d.sold_count)::text END AS deal_remaining
      FROM flash_deals d
     WHERE d.variant_id = ${variantIdExpr}
       AND d.store_id = ${storeIdExpr}
       AND d.is_active
       AND d.starts_at <= now() AND d.ends_at > now()
       AND d.deal_price < ${regularPriceExpr}
       AND (d.stock_limit IS NULL OR d.sold_count < d.stock_limit)
     ORDER BY d.deal_price ASC, d.ends_at ASC, d.id ASC
     LIMIT 1
  ) fd ON true`;
}

/** The deal columns every pricing read selects alongside its price. */
export interface FlashDealRowFields {
  deal_id: string | null;
  deal_price: string | null;
  deal_ends_at: Date | string | null;
  deal_remaining: string | null;
}

/** Wire shape for a row's deal fields, or null when no deal is live. */
export function toFlashDealSummary(
  row: FlashDealRowFields,
  regularPrice: string,
): FlashDealSummary | null {
  if (row.deal_id === null || row.deal_price === null || row.deal_ends_at === null) {
    return null;
  }
  return {
    id: row.deal_id,
    dealPrice: row.deal_price,
    regularPrice,
    discountPct: flashDiscountPct(regularPrice, row.deal_price),
    endsAt: row.deal_ends_at instanceof Date ? row.deal_ends_at.toISOString() : row.deal_ends_at,
    stockRemaining: row.deal_remaining,
  };
}
