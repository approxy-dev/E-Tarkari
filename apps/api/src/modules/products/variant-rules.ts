import type { ProductUnit } from '@etarkari/shared/enums';
import type { ValidationFieldError } from '@etarkari/shared/constants';

/**
 * Variant money/quantity rules (T3.07), as pure functions.
 *
 * Money and quantities cross the wire as decimal **strings** (roadmap
 * §3 rule 10): `price`/`mrp` are `NUMERIC(12,2)` NPR, the quantity
 * fields `NUMERIC(10,3)`. A JSON number is refused by the schema —
 * `55.1` as a float is not fifty-five rupees ten paisa, and accepting
 * it would bake binary rounding into prices. Comparisons here scale
 * the strings to `BigInt` (paisa / milli-units), so no float ever
 * touches a price or a quantity on the way to the database; the
 * strings themselves are what gets bound as parameters, and
 * PostgreSQL canonicalizes them (`'55.1'` reads back `'55.10'`).
 *
 * The semantic rules, checked on the **merged** state so a PATCH
 * touching one field cannot strand the row incoherent (the
 * claim-window pattern from T3.06). Each mirrors a DB CHECK where
 * one exists — the CHECK stays the race backstop, mapped to 422 in
 * `db-error-mapper` — and extends it where the schema is silent:
 *
 *   - `price > 0`. The column allows 0 (free samples exist in
 *     theory); a sellable variant priced zero is a data-entry error
 *     that would give stock away, so the API refuses it.
 *   - `mrp >= price` when present (`chk_mrp`).
 *   - `baseQty`, `minOrderQty`, `qtyStep` all `> 0`;
 *     `maxOrderQty >= minOrderQty` when present (`chk_max_qty`).
 *   - Whole-only (`allowFractional: false`): `minOrderQty` and
 *     `qtyStep` whole (`chk_whole_only`), and `maxOrderQty` whole
 *     too — the DB forgets max, but a 2.5 cap on whole packs is
 *     incoherent. `baseQty` is deliberately **not** required whole:
 *     it is stock consumed per sold unit, so a 500 g pack of a
 *     kg-stocked product is `baseQty: '0.500'` with whole packs.
 *   - `minOrderQty` is a multiple of `qtyStep`: order quantities
 *     must be step multiples (`fill_order_item`), so a minimum that
 *     is not itself orderable would silently raise the real minimum.
 *     `maxOrderQty` need not be a multiple — it is a cap, not a
 *     quantity anyone orders.
 *   - Unit compatibility with the product's `baseUnit` (below).
 */

/** `NUMERIC(12,2)` as a string: up to 10 integer digits, 1–2 decimals. No sign, no exponent. */
export const MONEY_STRING = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
/** `NUMERIC(10,3)` as a string: up to 7 integer digits, 1–3 decimals. No sign, no exponent. */
export const QUANTITY_STRING = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,3})?$/;

/** Scales a decimal string to an integer count of 10^-scale units. Input is regex-shaped. */
export function scaleDecimal(value: string, scale: number): bigint {
  const [intPart = '0', fracPart = ''] = value.split('.');
  return BigInt(intPart) * 10n ** BigInt(scale) + BigInt(fracPart.padEnd(scale, '0') || '0');
}

/** Money string to paisa. `'55.10'` → `5510n`. */
export function moneyToPaisa(value: string): bigint {
  return scaleDecimal(value, 2);
}

/** Quantity string to milli-units. `'0.250'` → `250n`. */
export function quantityToMilli(value: string): bigint {
  return scaleDecimal(value, 3);
}

function isWholeQuantity(value: string): boolean {
  return quantityToMilli(value) % 1000n === 0n;
}

/** The merged variant state the rules judge. All decimals are wire strings. */
export interface VariantRuleState {
  unit: ProductUnit;
  baseQty: string;
  price: string;
  mrp: string | null;
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string | null;
}

/**
 * Which sold units may draw on which stock unit.
 *
 * `pack` is the wildcard: a pack can contain anything (500 g of
 * tomatoes, a tray of 30 eggs), and stock counted in packs can only
 * be sold as packs. `bunch` may draw on mass stock (a coriander
 * bunch ≈ 100 g of a kg-stocked product) as well as bunch stock.
 * Everything else stays in its family — mass {kg, g}, count
 * {piece, dozen}, volume {litre} — because selling litres of a
 * kg-stocked product (or pieces of a litre-stocked one) is a
 * cataloguing error, not a conversion. There is no `ml` unit in the
 * schema; a 500 ml bottle of a litre-stocked product is a `pack`
 * with `baseQty: '0.500'`.
 */
const COMPATIBLE: Record<ProductUnit, ReadonlySet<ProductUnit>> = {
  kg: new Set(['kg', 'g', 'bunch', 'pack']),
  g: new Set(['kg', 'g', 'bunch', 'pack']),
  piece: new Set(['piece', 'dozen', 'pack']),
  dozen: new Set(['piece', 'dozen', 'pack']),
  bunch: new Set(['bunch', 'pack']),
  litre: new Set(['litre', 'pack']),
  pack: new Set(['pack']),
};

/**
 * When the sold unit differs from the stock unit inside one family,
 * `baseQty` is not a free choice — it is the conversion, and a wrong
 * one silently mis-prices and mis-reserves every order (a "kg"
 * variant consuming 0.9 kg of gram-stocked product). The exact
 * ratios, in milli-units of base per one sold unit:
 *
 *   - 1 g of kg stock = 0.001; 1 kg of g stock = 1000
 *   - 1 dozen of piece stock = 12
 *
 * 1 piece of dozen stock would be 1/12, which `NUMERIC(10,3)` cannot
 * hold exactly, so that combination is refused outright: count
 * countable stock in pieces (as the seed does for eggs) and sell
 * dozens from it. Same-unit variants keep a free `baseQty` (a 2 kg
 * bag is unit `kg`, `baseQty: '2.000'`), as do `pack` and `bunch`,
 * which have no fixed ratio.
 */
const EXACT_BASE_QTY_MILLI: Partial<Record<string, bigint>> = {
  'kg:g': 1n, // variant unit g, product base kg
  'g:kg': 1_000_000n, // variant unit kg, product base g
  'piece:dozen': 12_000n, // variant unit dozen, product base piece
};

/** Every rule the merged state breaks, as `{ field, rule }` pairs. Empty means coherent. */
export function variantRuleViolations(
  state: VariantRuleState,
  baseUnit: ProductUnit,
): ValidationFieldError[] {
  const errors: ValidationFieldError[] = [];
  const price = moneyToPaisa(state.price);
  const baseQty = quantityToMilli(state.baseQty);
  const min = quantityToMilli(state.minOrderQty);
  const step = quantityToMilli(state.qtyStep);
  const max = state.maxOrderQty === null ? null : quantityToMilli(state.maxOrderQty);

  if (price <= 0n) errors.push({ field: 'price', rule: 'must_be_positive' });
  if (state.mrp !== null && moneyToPaisa(state.mrp) < price) {
    errors.push({ field: 'mrp', rule: 'mrp_below_price' });
  }
  if (baseQty <= 0n) errors.push({ field: 'baseQty', rule: 'must_be_positive' });
  if (min <= 0n) errors.push({ field: 'minOrderQty', rule: 'must_be_positive' });
  if (step <= 0n) errors.push({ field: 'qtyStep', rule: 'must_be_positive' });
  if (max !== null && max < min) {
    errors.push({ field: 'maxOrderQty', rule: 'max_below_min' });
  }
  if (!state.allowFractional) {
    if (!isWholeQuantity(state.minOrderQty)) {
      errors.push({ field: 'minOrderQty', rule: 'whole_only' });
    }
    if (!isWholeQuantity(state.qtyStep)) {
      errors.push({ field: 'qtyStep', rule: 'whole_only' });
    }
    if (state.maxOrderQty !== null && !isWholeQuantity(state.maxOrderQty)) {
      errors.push({ field: 'maxOrderQty', rule: 'whole_only' });
    }
  }
  if (step > 0n && min % step !== 0n) {
    errors.push({ field: 'minOrderQty', rule: 'min_not_multiple_of_step' });
  }

  if (!COMPATIBLE[baseUnit].has(state.unit)) {
    errors.push({ field: 'unit', rule: 'unit_incompatible_with_base_unit' });
  } else if (state.unit !== baseUnit) {
    const exact = EXACT_BASE_QTY_MILLI[`${baseUnit}:${state.unit}`];
    if (baseUnit === 'dozen' && state.unit === 'piece') {
      errors.push({ field: 'unit', rule: 'unit_incompatible_with_base_unit' });
    } else if (exact !== undefined && baseQty !== exact) {
      errors.push({ field: 'baseQty', rule: 'base_qty_must_match_unit_conversion' });
    }
  }

  return errors;
}
