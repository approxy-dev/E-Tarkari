/**
 * Masks a phone number for logging.
 *
 * Nepali mobiles are +977 9XXXXXXXXX. Keeping the country code and the last
 * three digits is enough for an operator to match a report ("the number ending
 * 678") without putting a customer's full number into a log that is retained
 * for months and is readable by more people than the database is.
 *
 * Unrecognized input is dropped entirely rather than echoed: a masking helper
 * that returns its input on an unexpected shape leaks exactly the values it was
 * introduced to protect.
 */
export function maskPhone(value: string | null | undefined): string {
  if (!value) return '[no-phone]';
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length < 4) return '[redacted]';

  const last3 = digits.slice(-3);
  if (digits.startsWith('977') && digits.length === 13) {
    return `+977********${last3}`;
  }
  // Any other country or unknown format: keep the shape hidden, keep the tail.
  return `***${last3}`;
}
