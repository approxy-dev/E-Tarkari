import { AppError } from '../../common/errors/app-error.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';

/**
 * Pure cart decisions (T4.04): quantity validation against a variant's
 * rules and stock, and the money arithmetic behind the totals.
 *
 * Money and quantities are decimal strings on the wire and `BigInt`
 * paisa / milli-units here (the variant-rules pattern, T3.07) — no
 * float ever decides validity or a total. A line total is
 * `round(currentUnitPrice * quantity, 2)`, half-up, exactly the
 * `order_items.line_total` generated column's arithmetic, so a cart
 * subtotal is what placement will derive from the same lines at the
 * same prices. The subtotal sums the **rounded** line totals, so the
 * lines a client displays always add up to the subtotal it displays.
 *
 * Quantity validation order is fixed and documented
 * (phase4-notes §4): minimum, then maximum, then step/whole, then
 * stock. Each failure is its own code with the bound in `params`, so
 * a stepper can render "at least 0.500" / "only 2.5 left" without a
 * second read. The cart does not reserve stock — validation is
 * against `v_variant_stock.available_units` at the moment of the
 * write, and placement (T4.07) re-validates under lock.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a path segment can be a cart-item id at all; anything else is the ownership 404. */
export function isUuidShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

/** Milli-units to the canonical `NUMERIC(10,3)` string: `1500n` → `"1.500"`. */
export function formatMilli(milli: bigint): string {
  const sign = milli < 0n ? '-' : '';
  const abs = milli < 0n ? -milli : milli;
  return `${sign}${abs / 1000n}.${String(abs % 1000n).padStart(3, '0')}`;
}

/** Paisa to the canonical `NUMERIC(12,2)` string: `12345n` → `"123.45"`. */
export function formatPaisa(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Milli-units with trailing zeros trimmed, the catalog's `availableUnits` shape: `2500n` → `"2.5"`. */
export function trimMilli(milli: bigint): string {
  return formatMilli(milli).replace(/\.?0+$/, '') || '0';
}

/** The variant quantity rules a cart line is judged against. Decimals are wire strings. */
export interface VariantQtyRules {
  allow_fractional: boolean;
  min_order_qty: string;
  qty_step: string;
  max_order_qty: string | null;
}

/**
 * Validates a **resulting** line quantity (the merged quantity on an
 * increment, the set quantity on a PATCH) against the variant's
 * min/max/step/whole rules and, when `availableUnits` is not null,
 * current stock. Throws the specific `QTY_*` / `OUT_OF_STOCK` code.
 *
 * `availableUnits: null` skips only the stock check — the PATCH path
 * for a line whose variant/product/store stopped being live, where
 * the customer must still be able to manage (and shrink) their own
 * cart; checkout is where a non-live line is refused.
 */
export function validateCartQuantity(
  quantityMilli: bigint,
  rules: VariantQtyRules,
  availableUnits: string | null,
): void {
  const quantity = formatMilli(quantityMilli);
  const min = quantityToMilli(rules.min_order_qty);
  if (quantityMilli < min) {
    throw new AppError('QTY_MIN_INVALID', {
      quantity,
      minOrderQty: formatMilli(min),
    });
  }
  if (rules.max_order_qty !== null) {
    const max = quantityToMilli(rules.max_order_qty);
    if (quantityMilli > max) {
      throw new AppError('QTY_MAX_INVALID', {
        quantity,
        maxOrderQty: formatMilli(max),
      });
    }
  }
  const step = quantityToMilli(rules.qty_step);
  const wholeOnlyBroken = !rules.allow_fractional && quantityMilli % 1000n !== 0n;
  if (wholeOnlyBroken || (step > 0n && quantityMilli % step !== 0n)) {
    throw new AppError('QTY_STEP_INVALID', {
      quantity,
      qtyStep: formatMilli(step),
    });
  }
  if (availableUnits !== null) {
    const available = quantityToMilli(availableUnits);
    if (quantityMilli > available) {
      throw new AppError('OUT_OF_STOCK', {
        quantity,
        availableUnits: trimMilli(available),
      });
    }
  }
}

/**
 * One line's total in paisa: current price × quantity, rounded
 * half-up to the paisa — `round(unit_price * quantity, 2)` as
 * PostgreSQL computes it for `order_items.line_total` (positive
 * values, so half-away-from-zero is half-up).
 */
export function lineTotalPaisa(currentUnitPrice: string, quantity: string): bigint {
  const product = moneyToPaisa(currentUnitPrice) * quantityToMilli(quantity);
  return (product + 500n) / 1000n;
}

/** Cart totals from the lines as rendered: subtotal of rounded line totals, line count. */
export function cartTotals(
  lines: ReadonlyArray<{
    currentUnitPrice: string;
    quantity: string;
    regularUnitPrice?: string;
    flashDeal?: FlashDealPricing | null;
  }>,
): {
  subtotal: string;
  itemCount: number;
  lineTotals: string[];
} {
  const lineTotals = lines.map(
    (line) =>
      flashLineTotalPaisa(
        line.regularUnitPrice ?? line.currentUnitPrice,
        line.flashDeal ?? null,
        line.quantity,
      ).totalPaisa,
  );
  const subtotal = lineTotals.reduce((sum, paisa) => sum + paisa, 0n);
  return {
    subtotal: formatPaisa(subtotal),
    // Distinct lines, not summed quantities: lines sell in different
    // units (kg beside packs), so a summed quantity would be a number
    // in no unit (the favorites `availableUnits` reasoning, §3.1).
    itemCount: lines.length,
    lineTotals: lineTotals.map(formatPaisa),
  };
}

/**
 * Reorder line judgement (T5.07), phase5-notes §7. A source-order
 * line is added to the fresh cart only when a plain cart add of the
 * same quantity would be admitted today — live store/variant,
 * quantity rules, stock covering the **ordered** quantity — and is
 * otherwise skipped with a reason the client can render. The
 * alternatives were rejected deliberately: clamping to the
 * available stock silently changes how much food (and money) the
 * customer asked for and can land under the variant minimum or off
 * its step; adding an uncheckoutable line defers the refusal to
 * checkout, where it blocks the whole order instead of one line.
 * `insufficient_stock` therefore skips the line whole and reports
 * `availableUnits`, so the client may offer the smaller quantity
 * as its own explicit add.
 */
export type ReorderSkipReason =
  | 'store_unavailable'
  | 'variant_unavailable'
  | 'out_of_stock'
  | 'insufficient_stock'
  | 'quantity_not_orderable'
  | 'cart_limit_reached';

export interface ReorderLineFacts extends VariantQtyRules {
  /** The source order's store is still approved and not deleted. */
  store_live: boolean;
  /** Variant + product + store live (the catalog definition). */
  is_live: boolean;
  /** The variant is still sold by the source order's store. */
  variant_store_matches: boolean;
  available_units: string;
}

/**
 * The reason a reorder line cannot be added, or null when it can.
 * Judged in a fixed order — store, variant, quantity rules, stock —
 * so a line failing several checks reports the most fundamental
 * one (a suspended store's lines all say `store_unavailable`, not
 * a stock story). The cart-line cap is the caller's, judged last
 * among addable lines.
 */
export function reorderSkipReason(
  quantityMilli: bigint,
  facts: ReorderLineFacts,
): ReorderSkipReason | null {
  if (!facts.store_live) return 'store_unavailable';
  if (!facts.is_live || !facts.variant_store_matches) return 'variant_unavailable';
  try {
    validateCartQuantity(quantityMilli, facts, null);
  } catch {
    return 'quantity_not_orderable';
  }
  const available = quantityToMilli(facts.available_units);
  if (quantityMilli > available) {
    return available === 0n ? 'out_of_stock' : 'insufficient_stock';
  }
  return null;
}

/** A live flash deal as pricing judges it (0032). Decimals are wire strings. */
export interface FlashDealPricing {
  dealPrice: string;
  /** Claimable quantity left; null = uncapped. */
  remaining: string | null;
}

/**
 * One line's total when a flash deal prices (part of) it — the exact
 * arithmetic `fill_order_item` snapshots in the database, so cart,
 * quote and order agree to the paisa:
 *
 *   - quantity inside the cap: `round(dealPrice × quantity)`;
 *   - quantity straddling the cap: `round(regular × quantity)` minus
 *     `round((regular − deal) × dealQty)` (the order line's
 *     `discount_amount`);
 *   - no deal / cap exhausted: `round(regular × quantity)`.
 *
 * Returns the deal quantity claimed by this line alongside, so
 * placement can verify the DB claimed what the quote promised.
 */
export function flashLineTotalPaisa(
  regularUnitPrice: string,
  deal: FlashDealPricing | null,
  quantity: string,
): { totalPaisa: bigint; dealQtyMilli: bigint; discountPaisa: bigint } {
  const quantityMilli = quantityToMilli(quantity);
  const regularTotal = lineTotalPaisa(regularUnitPrice, quantity);
  if (deal === null) {
    return { totalPaisa: regularTotal, dealQtyMilli: 0n, discountPaisa: 0n };
  }
  const remainingMilli = deal.remaining === null ? quantityMilli : quantityToMilli(deal.remaining);
  const dealQtyMilli = remainingMilli < quantityMilli ? remainingMilli : quantityMilli;
  if (dealQtyMilli <= 0n) {
    return { totalPaisa: regularTotal, dealQtyMilli: 0n, discountPaisa: 0n };
  }
  if (dealQtyMilli >= quantityMilli) {
    const totalPaisa = lineTotalPaisa(deal.dealPrice, quantity);
    return { totalPaisa, dealQtyMilli, discountPaisa: regularTotal - totalPaisa };
  }
  const savingPerUnitPaisa = moneyToPaisa(regularUnitPrice) - moneyToPaisa(deal.dealPrice);
  const discountPaisa = (savingPerUnitPaisa * dealQtyMilli + 500n) / 1000n;
  return { totalPaisa: regularTotal - discountPaisa, dealQtyMilli, discountPaisa };
}
