import { COMMON_PASSWORDS } from './common-passwords.js';

/**
 * What a console password must be.
 *
 * Applies to admin and store accounts only. Customers and riders sign in with
 * an OTP and have no password at all, so a policy check on that flow would be
 * dead code that reads as if it protected something.
 *
 * ## Why these rules
 *
 * - **Length 10–128.** Length is the only rule that reliably raises the cost of
 *   an offline search, so the floor is set where it matters and the ceiling
 *   exists only because Argon2 has a cost proportional to input and an
 *   unbounded field is a cheap way to make the server do work. 128 is far
 *   beyond any passphrase a person types.
 * - **No composition rules** ("one upper, one digit, one symbol"). They are
 *   what produce `Password1!`: satisfied by a password that is one of the first
 *   thousand guesses. NIST SP 800-63B dropped them for this reason and this
 *   policy follows it.
 * - **A bundled common-password list.** The rule composition cannot express.
 *   See `common-passwords.ts`.
 * - **No phone number, no repeated or sequential runs.** A password containing
 *   the account's own phone number is guessable by anyone who knows the
 *   account, and `aaaaaaaaaa` is guessable by anyone.
 *
 * ## What is NOT here
 *
 * Nothing is stored or logged. The functions take a candidate and return a
 * finding, and the finding names a **rule**, never the password: it travels to
 * the client as `{ field: 'password', rule: 'password_too_common' }` and the
 * client renders its own sentence.
 */

/** Longest password accepted. See the note above on why a ceiling exists at all. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Rule identifiers, matching the `validation.password.*` translation keys. */
export type PasswordRule =
  | 'password_too_short'
  | 'password_too_long'
  | 'password_too_common'
  | 'password_contains_phone'
  | 'password_repeated'
  | 'password_sequential';

export interface PasswordPolicyContext {
  /**
   * The account's phone number, in any format. Digits are extracted, so
   * `+977-9812345678` and `9812345678` both match a password containing them.
   */
  phone?: string;
}

/**
 * Returns every rule the password breaks, or an empty array when it passes.
 *
 * Every rule rather than the first: a form that reports one problem at a time
 * makes the user fix it, resubmit, and learn about the next one. All of these
 * are checkable from the candidate alone, so there is no reason to serialize
 * them.
 */
export function checkPasswordPolicy(
  password: string,
  context: PasswordPolicyContext = {},
): PasswordRule[] {
  const failures: PasswordRule[] = [];

  // Length is counted in grapheme clusters, not UTF-16 units: a Devanagari
  // password must be measured in characters a person typed. `length` would
  // count 'क' plus its vowel sign 'ा' as two, and `[...password]` still counts
  // code points — 'काठमाडौं' is 6 characters and 11 UTF-16 units.
  const length = graphemeCount(password);
  if (length < PASSWORD_MIN_LENGTH) failures.push('password_too_short');
  if (length > PASSWORD_MAX_LENGTH) failures.push('password_too_long');

  // A password over the maximum is not also checked for commonness: the check
  // would scan 128+ characters for no benefit, and the length failure alone
  // already rejects it.
  if (length <= PASSWORD_MAX_LENGTH) {
    if (isCommonPassword(password)) failures.push('password_too_common');

    const phoneDigits = (context.phone ?? '').replace(/\D/g, '');
    if (phoneDigits.length >= 7) {
      const passwordDigits = password.replace(/\D/g, '');
      // The last 7 digits, not the whole number: the country code and the
      // leading 9 are the same for every Nepali mobile, so matching the full
      // string would miss a password that contains only the subscriber part.
      const subscriber = phoneDigits.slice(-7);
      if (passwordDigits.includes(subscriber)) failures.push('password_contains_phone');
    }

    if (hasLongRun(password)) failures.push('password_repeated');
    // On the raw value, not the leet-normalized one: normalization turns digits
    // into letters, so '0123456789' becomes 'oI2se5t89o' and the digit run
    // disappears — the check would report nothing for the most obvious
    // sequential password there is.
    if (hasSequentialRun(password.toLowerCase())) failures.push('password_sequential');
  }

  // Deduplicate: several reductions below can report the same input, and a
  // client rendering one message per rule would show the same sentence twice.
  return [...new Set(failures)];
}

/**
 * True when the password is a common one, in any of the shapes people use.
 *
 * ## Why the reductions, and not an exact lookup
 *
 * The policy's minimum length is 10. Real passwords in a frequency-ordered
 * breach list are almost all *shorter* than that — people pick 6–8 characters —
 * so an exact match against the bundle would fire for barely one entry. A
 * literal lookup would look like a security control and behave like dead code.
 *
 * What actually needs catching is the mutation: the common word with a digit
 * or year on the end, the word typed twice, the word behind leetspeak. Those
 * are exactly the passwords that satisfy "at least 10 characters" while
 * remaining in the first thousand guesses, and they are what composition rules
 * produce.
 *
 * ## Order matters, and it is not obvious
 *
 * Leetspeak folding has to run *after* the trailing-digits are removed, not
 * before: `0` folds to `o` and `1` to `i`, so folding first turns
 * `password2024` into `password2o2a` and the year can no longer be recognised
 * as a suffix. The first version of this function did it the other way round
 * and let every `word + year` password through.
 */
function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();

  // The value with no trailing digits: the base word of 'password2024',
  // 'princess123', 'football99'. Only stripped when something is left, so a
  // numeric password is not reduced to an empty string.
  const stem = lower.replace(/[0-9]+$/, '');

  // Each reduction is a guess at what the user typed before they obfuscated
  // it. Checking them all costs a few set lookups.
  const bases = new Set<string>([lower]);
  if (stem.length >= 4) bases.add(stem);

  for (const base of bases) {
    // Fold leetspeak, then remove separators: 'p@ss-w0rd' → 'password'.
    const folded = foldLeetspeak(base);
    const collapsed = base.replace(/[^a-z0-9]/g, '');
    const foldedCollapsed = folded.replace(/[^a-z0-9]/g, '');

    for (const candidate of [folded, collapsed, foldedCollapsed]) {
      if (COMMON_PASSWORDS.has(candidate)) return true;

      // A common word typed twice: 'passwordpassword' has double the length and
      // none of the entropy.
      const unit = repeatedUnit(candidate);
      if (unit !== undefined && COMMON_PASSWORDS.has(unit)) return true;

      // A common word followed by a separator and digits, where the digits are
      // part of the word's shape rather than a suffix: 'ilove-you-2024'.
      const withoutDigits = candidate.replace(/[0-9]+$/, '');
      if (withoutDigits.length >= 4 && COMMON_PASSWORDS.has(withoutDigits)) return true;
    }
  }

  return false;
}

/** Undoes the usual leetspeak substitutions: 'p@ssw0rd' → 'password'. */
function foldLeetspeak(value: string): string {
  return value
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't');
}

/**
 * The smallest block that the whole string repeats, if any.
 *
 * 'abcabc' → 'abc'; 'aaaa' → 'a'; 'abcd' → undefined. Used to recognise a
 * common password typed twice, which has double the length and none of the
 * entropy.
 */
function repeatedUnit(value: string): string | undefined {
  for (let size = 1; size * 2 <= value.length; size += 1) {
    if (value.length % size !== 0) continue;
    const unit = value.slice(0, size);
    if (unit.repeat(value.length / size) === value) return unit;
  }
  return undefined;
}

/**
 * The number of characters a person sees, not UTF-16 units.
 *
 * `Intl.Segmenter` with grapheme granularity is the only correct answer for
 * scripts where one visible character is several code points: 'क' + 'ा' is one
 * glyph, and '🥕' with a skin-tone modifier is one emoji. Counting UTF-16 units
 * would let a 6-character Nepali password pass a 10-character minimum.
 *
 * A locale is not passed because grapheme segmentation is locale-independent;
 * 'en' is the neutral default.
 */
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

function graphemeCount(value: string): number {
  let count = 0;
  for (const _ of segmenter.segment(value)) count += 1;
  return count;
}

/** A run of the same character, 4 or more long: `aaaa`, `1111`. */
function hasLongRun(value: string): boolean {
  return /(.)\1{3,}/su.test(value);
}

/** A run of 5 or more consecutive characters on a keyboard or in the alphabet. */
function hasSequentialRun(value: string): boolean {
  const sequences = [
    'abcdefghijklmnopqrstuvwxyz',
    '0123456789',
    'qwertyuiop',
    'asdfghjkl',
    'zxcvbnm',
  ];
  for (const sequence of sequences) {
    const reversed = [...sequence].reverse().join('');
    for (let i = 0; i + 5 <= sequence.length; i += 1) {
      const window = sequence.slice(i, i + 5);
      if (value.includes(window)) return true;
      if (value.includes(reversed.slice(i, i + 5))) return true;
    }
  }
  return false;
}

/**
 * A sentence for the client, in English.
 *
 * The API itself returns the rule identifier and the client renders its own
 * translation (bilingual EN/NE, golden rule R1). This exists for the CLI that
 * creates an admin account, where there is no client and an English sentence
 * in a terminal beats a rule name.
 */
export function describePasswordRule(rule: PasswordRule): string {
  switch (rule) {
    case 'password_too_short':
      return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
    case 'password_too_long':
      return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
    case 'password_too_common':
      return 'That password appears in lists of the most commonly used passwords. Choose another.';
    case 'password_contains_phone':
      return 'The password must not contain your phone number.';
    case 'password_repeated':
      return 'Avoid repeating the same character four or more times.';
    case 'password_sequential':
      return 'Avoid runs like "12345", "qwerty" or "abcde".';
  }
}
