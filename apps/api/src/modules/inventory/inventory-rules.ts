import type { StoreInventoryReason } from '@etarkari/shared/enums';
import type { ValidationFieldError } from '@etarkari/shared/constants';
import { scaleDecimal } from '../products/variant-rules.js';

/**
 * Inventory quantity rules (T3.08), as pure functions.
 *
 * Quantities cross the wire as decimal **strings** in the product's
 * `baseUnit` (roadmap §3 rule 10). The columns are `NUMERIC(12,3)`
 * (`inventory.quantity_on_hand` / `reserved_qty` /
 * `low_stock_threshold`, `inventory_movements.qty_change`) — wider
 * than the variant quantity columns' `NUMERIC(10,3)`, so the regexes
 * here cap at 9 integer digits and overflow is a 422, not a database
 * `22003`. Comparisons scale to `BigInt` milli-units via the
 * variant-rules scaler; no float ever decides a sign.
 *
 * The sign rules mirror `chk_movement_sign` (0001) for the four
 * store-writable reasons (`STORE_INVENTORY_REASONS`):
 *
 *   - `restock`, `return` — strictly positive (stock arrives);
 *   - `spoilage` — strictly negative (stock is written off);
 *   - `adjustment` — either sign, never zero (a stocktake
 *     correction; `qty_change <> 0` in the schema).
 *
 * The remaining reasons (`sale`, `reservation`,
 * `reservation_release`) are written by the order functions in the
 * database, never by the store console; the request schema's enum
 * refuses them with the same 422 before this code runs. The CHECK
 * stays the race backstop, mapped to `VALIDATION_ERROR` in
 * `db-error-mapper`.
 *
 * A movement that would drive `quantity_on_hand` below zero — or
 * below `reserved_qty`, which is stock already promised to orders —
 * is not a validation error: it is `OUT_OF_STOCK` (409), decided by
 * the inventory CHECKs under the trigger's row lock and mapped in
 * `db-error-mapper`. The service deliberately does not pre-check the
 * balance: a pre-check would race the very lock that makes the
 * answer true.
 */

/** `NUMERIC(12,3)` unsigned: up to 9 integer digits, 1–3 decimals. No sign, no exponent. */
export const STOCK_QUANTITY_STRING = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/;
/** `NUMERIC(12,3)` signed, for `qty_change`: optional leading `-`, same width. */
export const SIGNED_STOCK_QUANTITY_STRING = /^-?(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/;

/** Signed quantity string to milli-units. `'-2.500'` → `-2500n`. Input is regex-shaped. */
export function signedQuantityToMilli(value: string): bigint {
  return value.startsWith('-') ? -scaleDecimal(value.slice(1), 3) : scaleDecimal(value, 3);
}

/**
 * Every sign rule a store movement breaks, as `{ field, rule }`
 * pairs. Empty means the movement may be inserted; whether the
 * stock covers it is the database's `OUT_OF_STOCK` decision.
 */
export function movementSignViolations(
  reason: StoreInventoryReason,
  quantity: string,
): ValidationFieldError[] {
  const milli = signedQuantityToMilli(quantity);
  if (milli === 0n) return [{ field: 'quantity', rule: 'must_not_be_zero' }];
  if ((reason === 'restock' || reason === 'return') && milli < 0n) {
    return [{ field: 'quantity', rule: 'must_be_positive_for_reason' }];
  }
  if (reason === 'spoilage' && milli > 0n) {
    return [{ field: 'quantity', rule: 'must_be_negative_for_reason' }];
  }
  return [];
}
