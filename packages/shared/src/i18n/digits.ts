/**
 * Devanagari digit map + conversion helpers.
 * Nepali digits are a DISPLAY option (Playbook 0.3): the API and DB always speak ASCII.
 */
const DEVANAGARI_DIGITS = [
  '\u0966',
  '\u0967',
  '\u0968',
  '\u0969',
  '\u096A',
  '\u096B',
  '\u096C',
  '\u096D',
  '\u096E',
  '\u096F',
] as const;

export function toDevanagariDigits(input: string): string {
  return input.replace(/\d/g, (d) => DEVANAGARI_DIGITS[Number(d)] ?? d);
}

export function toAsciiDigits(input: string): string {
  return input.replace(/[\u0966-\u096F]/g, (d) => String(d.codePointAt(0)! - 0x0966));
}

/**
 * Renders a number string/amount with Nepali digits when asked.
 * Never use this for money arithmetic — display only.
 */
export function localizeDigits(value: string, useDevanagari: boolean): string {
  return useDevanagari ? toDevanagariDigits(value) : value;
}
