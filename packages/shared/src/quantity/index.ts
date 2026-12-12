import type { ProductUnit } from '../enums';

/**
 * Quantity display helpers. Quantities are NUMERIC(10,3) in the DB (0.250 kg = 250 g).
 * The variant rules (allow_fractional, min_order_qty, qty_step, max_order_qty) live in
 * the DB — these helpers exist so the UI can render steppers and readable labels.
 * They never decide whether an order is valid; `fill_order_item()` does.
 */

export interface QuantityRule {
  unit: ProductUnit;
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty?: string | null;
}

const UNIT_LABELS: Record<ProductUnit, { en: string; ne: string; short: string }> = {
  kg: { en: 'kg', ne: 'के.जी.', short: 'kg' },
  g: { en: 'g', ne: 'ग्राम', short: 'g' },
  piece: { en: 'piece', ne: 'पिस', short: 'pc' },
  dozen: { en: 'dozen', ne: 'दर्जन', short: 'dz' },
  bunch: { en: 'bunch', ne: 'गुच्छा', short: 'bunch' },
  litre: { en: 'litre', ne: 'लिटर', short: 'L' },
  pack: { en: 'pack', ne: 'प्याक', short: 'pack' },
};

export function unitLabel(unit: ProductUnit, language: 'en' | 'ne' = 'en'): string {
  return UNIT_LABELS[unit][language];
}

export function unitShortLabel(unit: ProductUnit): string {
  return UNIT_LABELS[unit].short;
}

/** Trims trailing zeros: '1.000' -> '1', '0.250' -> '0.25'. Display only. */
export function formatQuantity(qty: string | number): string {
  const raw = typeof qty === 'number' ? qty.toFixed(3) : qty.trim();
  if (!raw.includes('.')) return raw;
  return raw.replace(/\.?0+$/, '') || '0';
}

/** '2' + 'kg' -> '2 kg'; '0.5' + 'kg' -> '0.5 kg'. */
export function formatQuantityWithUnit(
  qty: string | number,
  rule: Pick<QuantityRule, 'unit'>,
  language: 'en' | 'ne' = 'en',
): string {
  return `${formatQuantity(qty)} ${unitLabel(rule.unit, language)}`;
}

/**
 * Converts a sold quantity into base stock units (eggs: 1 tray = 30 pieces).
 * Mirrors `order_items.base_qty` usage; the DB is still the authority.
 */
export function stockUsed(soldQty: string, baseQty: string): string {
  const result = Number(soldQty) * Number(baseQty);
  return result.toFixed(3);
}

/**
 * Suggested next/previous values for a stepper. Returns null when no further step
 * is allowed by the variant rule.
 */
export function nextStep(current: string, rule: QuantityRule, direction: 1 | -1): string | null {
  const step = Number(rule.qtyStep);
  const min = Number(rule.minOrderQty);
  const max = rule.maxOrderQty == null ? Number.POSITIVE_INFINITY : Number(rule.maxOrderQty);
  const next = Number((Number(current) + direction * step).toFixed(3));
  if (next < min || next > max) return null;
  if (!rule.allowFractional && !Number.isInteger(next)) return null;
  return next.toFixed(3);
}

/** '0.25' + 'kg' -> '250 g' when the amount is below 1 kg — friendlier labels. */
export function humanizedQuantity(
  qty: string,
  rule: QuantityRule,
  language: 'en' | 'ne' = 'en',
): string {
  const value = Number(qty);
  if (rule.unit === 'kg' && value > 0 && value < 1) {
    return `${formatQuantity(value * 1000)} ${unitLabel('g', language)}`;
  }
  if (rule.unit === 'litre' && value > 0 && value < 1) {
    return `${formatQuantity(value * 1000)} ml`;
  }
  return formatQuantityWithUnit(qty, rule, language);
}
