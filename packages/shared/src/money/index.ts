import { localizeDigits } from '../i18n/digits';

/**
 * Money handling rules (Golden Rule R2 + Playbook 0.3):
 *  - stored/transmitted as NUMERIC(12,2) in NPR or as integer paisa; NEVER floats in code
 *  - this module FORMATS only. It never computes prices, fees, discounts or totals.
 *    Those come from the database (`delivery_quote`, `recalc_order_subtotals`).
 */

export const CURRENCY_CODE = 'NPR';
export const PAISA_PER_RUPEE = 100;

/** Nepali grouping is lakh/crore: 1,23,45,678 — not 12,345,678. */
function groupNepali(intPart: string): string {
  const digits = intPart.replace(/^0+(?=\d)/, '');
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}`;
}

export interface FormatMoneyOptions {
  /** Render with the Nepali/Devanagari digit set (display option, not data). */
  devanagariDigits?: boolean;
  /** 'symbol' -> Rs, 'code' -> NPR, 'none' -> bare number. */
  unit?: 'symbol' | 'code' | 'none';
  /** Show paisa (default true). */
  showPaisa?: boolean;
}

/**
 * Formats an amount for display. Accepts a numeric string (preferred — exactly what
 * the API sent) or a number of rupees.
 */
export function formatMoney(amount: string | number, options: FormatMoneyOptions = {}): string {
  const { devanagariDigits = false, unit = 'symbol', showPaisa = true } = options;

  const raw = typeof amount === 'number' ? amount.toFixed(2) : amount.trim();
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;

  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const intGrouped = groupNepali(intPart.replace(/\D/g, '') || '0');
  const frac = (fracPart + '00').slice(0, 2);
  const number = showPaisa ? `${intGrouped}.${frac}` : intGrouped;

  const localized = localizeDigits(number, devanagariDigits);
  const prefix = unit === 'none' ? '' : unit === 'code' ? `${CURRENCY_CODE} ` : 'Rs ';
  return `${negative ? '-' : ''}${prefix}${localized}`;
}

/** Parses user input ("1,234.5", "Rs 99") into a canonical '1234.50' string. Null when invalid. */
export function parseMoneyInput(input: string): string | null {
  const cleaned = input.replace(/[^0-9.-]/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return value.toFixed(2);
}

/** Formats integer paisa (what gateways such as eSewa/Khalti often use) as NPR. */
export function formatPaisa(paisa: number, options: FormatMoneyOptions = {}): string {
  return formatMoney((paisa / PAISA_PER_RUPEE).toFixed(2), options);
}

/** '1234.50' -> 123450, for gateway APIs. Throws on malformed input. */
export function toPaisa(amount: string): number {
  if (!/^-?\d+(\.\d{1,2})?$/.test(amount.trim())) {
    throw new Error(`Invalid money string: ${amount}`);
  }
  return Math.round(Number(amount) * PAISA_PER_RUPEE);
}
