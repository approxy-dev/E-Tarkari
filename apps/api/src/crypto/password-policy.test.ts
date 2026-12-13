import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPasswordPolicy,
  describePasswordRule,
} from './password-policy.js';
import { COMMON_PASSWORDS } from './common-passwords.js';

/**
 * The policy's job is to reject the passwords an attacker tries first, and to
 * say *which* rule failed without ever repeating the password.
 *
 * Each case below is a password a real product has accepted.
 */

/** A password that passes every rule, used as the control. */
const GOOD = 'thunder-lantern-orbit-72';

/**
 * A 121-character passphrase of distinct words, also a control.
 *
 * Built by hand rather than by padding, because padding with one character
 * creates a repeated run and the case would fail for an unrelated reason.
 */
const LONG_GOOD =
  'thunder-lantern-orbit-harbour-mustard-velvet-cobalt-nectar-pepper-grove-pillar-timber-' +
  'quartz-meadow-saffron-puzzle-walnut';

function rules(password: string, phone?: string): string[] {
  return checkPasswordPolicy(password, phone === undefined ? {} : { phone });
}

/** Character count the way the policy counts it. */
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
function graphemes(value: string): number {
  let count = 0;
  for (const _ of segmenter.segment(value)) count += 1;
  return count;
}

describe('checkPasswordPolicy', () => {
  it('accepts a long passphrase with no other findings', () => {
    expect(rules(GOOD)).toEqual([]);
  });

  it('accepts a long password containing the account phone (not the number)', () => {
    expect(rules('correct-horse-9812-battery', '+9779812345678')).toEqual([]);
  });

  it('rejects a password shorter than the minimum', () => {
    // 11 characters is above the floor; the policy accepts it.
    expect(rules('kestrel-oak')).toEqual([]);
    expect(rules('short')).toContain('password_too_short');
    // 9 characters, one below the floor.
    expect(rules('a'.repeat(PASSWORD_MIN_LENGTH - 1))).toContain('password_too_short');
  });

  it('counts grapheme clusters, so a Devanagari password is measured in characters typed', () => {
    // 'काठमाडौं' is four characters to the reader, eight UTF-16 units and eight
    // code points; every vowel sign is a separate code point. A rule that
    // counted either would accept a four-character password.
    expect(graphemes('काठमाडौं')).toBe(4);
    expect(rules('काठमाडौं')).toContain('password_too_short');

    // Six characters is still short of ten, and the eleven code points would
    // have wrongly passed it.
    expect(graphemes('काठमाडौंकाठ')).toBe(6);
    expect([...'काठमाडौंकाठ']).toHaveLength(11);
    expect(rules('काठमाडौंकाठ')).toContain('password_too_short');

    // Ten characters passes the length rule.
    const ten = 'काठमाडौंकाठमाडौंकाठ';
    expect(graphemes(ten)).toBe(10);
    expect(rules(ten)).not.toContain('password_too_short');
  });

  it('rejects a password longer than the maximum', () => {
    expect(rules('a'.repeat(PASSWORD_MAX_LENGTH + 1))).toContain('password_too_long');
    // A long, legitimate passphrase is accepted: the boundary must not fail for
    // a reason that has nothing to do with length.
    expect(LONG_GOOD).toHaveLength(121);
    expect(rules(LONG_GOOD)).toEqual([]);
    // Over the ceiling by eight characters, using distinct words rather than a
    // padded run so the only finding can be the length.
    expect(rules(`${LONG_GOOD}-quarter`)).toEqual(['password_too_long']);
  });

  it('rejects the most common passwords behind their usual mutations', () => {
    // Each of these is a real, accepted password somewhere. The bare words are
    // all shorter than the 10-character minimum, so what has to be caught is
    // the mutation people use to reach the length: a trailing digit or year,
    // the word twice, or leetspeak.
    for (const common of [
      'passwordpassword',
      'password1',
      'password123',
      'password2024',
      'iloveyouiloveyou',
      'football2024',
      'princess123',
      'monkeymonkey',
    ]) {
      expect(rules(common), common).toContain('password_too_common');
    }
  });

  it('rejects a common password behind casing and leetspeak', () => {
    // "Password1!" style obfuscation is what composition rules produce.
    expect(rules('PaSsWoRdPaSsWoRd')).toContain('password_too_common');
    expect(rules('p@ssw0rdp@ssw0rd')).toContain('password_too_common');
    expect(rules('p@ssw0rd2024')).toContain('password_too_common');
  });

  it('rejects a common password split by separators', () => {
    expect(rules('pass-word-pass-word')).toContain('password_too_common');
    expect(rules('ilove-you-2024')).toContain('password_too_common');
  });

  it('reports the commonness rule once', () => {
    const findings = rules('password-password');
    expect(findings.filter((rule) => rule === 'password_too_common')).toHaveLength(1);
  });

  it('does not reject a long passphrase that merely contains a common word', () => {
    // The check is about a password *being* a common one, not containing one.
    // 'password' inside a seven-word passphrase adds nothing to an attacker's
    // guess list, and rejecting it would teach users to avoid useful words.
    expect(rules('my-password-is-a-thunder-lantern')).not.toContain('password_too_common');
  });

  it('rejects a password containing the account phone number', () => {
    expect(rules('etarkari-9812345678', '9812345678')).toContain('password_contains_phone');
    // With punctuation and a country code, the digits still match.
    expect(rules('nepal-981-234-5678-x', '+977-981-234-5678')).toContain('password_contains_phone');
  });

  it('matches the subscriber part even when the phone is given with a country code', () => {
    // Every Nepali mobile starts 98/97/96; matching the full 13-digit string
    // would miss a password that contains only the last 10.
    expect(rules('mypassword-812345678', '+9779812345678')).toContain('password_contains_phone');
  });

  it('does not check for a phone when none is supplied', () => {
    expect(rules('etarkari-9812345678')).not.toContain('password_contains_phone');
  });

  it('ignores a phone fragment too short to be an identifier', () => {
    // A 4-digit "phone" would match most passwords for no security benefit.
    expect(rules('abc-1234-xyz-longer', '1234')).not.toContain('password_contains_phone');
  });

  it('rejects long runs of one character', () => {
    expect(rules('aaaaaaaaaaaa')).toContain('password_repeated');
    expect(rules(`${GOOD}-1111`)).toContain('password_repeated');
    // Three is not a run.
    expect(rules(`${GOOD}-111`)).not.toContain('password_repeated');
  });

  it('rejects sequential runs on the keyboard and in the alphabet', () => {
    for (const sequence of ['abcdefghij', '0123456789', 'qwertyuiop', 'asdfghjkl']) {
      expect(rules(sequence), sequence).toContain('password_sequential');
      expect(rules([...sequence].reverse().join('')), sequence).toContain('password_sequential');
    }
  });

  it('rejects a sequential run even where leetspeak normalization would erase it', () => {
    // '0123456789' normalized as leetspeak is 'oi2eas6t89', in which no digit
    // run survives. The sequence check therefore runs on the raw value; this
    // test exists because the first implementation did not, and reported
    // nothing for the most obvious sequential password there is.
    const findings = rules('0123456789');
    expect(findings).toContain('password_sequential');
    expect(findings).not.toContain('password_too_common');
  });

  it('rejects a reversed sequential run hidden inside a longer password', () => {
    expect(rules('prefix-98765-suffix')).toContain('password_sequential');
  });

  it('reports every broken rule at once', () => {
    // A form that reports one problem per submit makes the user fix it, resubmit
    // and learn about the next one.
    const findings = rules('abcd', '9812345678');
    expect(findings).toContain('password_too_short');
    expect(findings.length).toBeGreaterThan(1);
  });

  it('does not check commonness for an over-length password', () => {
    // The scan is bounded; the length failure already rejects the input.
    const findings = rules('password'.repeat(20));
    expect(findings).toContain('password_too_long');
    expect(findings).not.toContain('password_too_common');
  });

  it('never includes the password in a finding', () => {
    // Findings travel to the client and into logs. A rule name is all that may
    // be in them.
    const password = 'mysecretpassword123';
    for (const rule of rules(password, '9812345678')) {
      expect(rule).toMatch(/^password_[a-z_]+$/);
      expect(rule).not.toContain(password);
    }
  });
});

describe('COMMON_PASSWORDS', () => {
  it('is a substantial bundled list', () => {
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(1000);
  });

  it('holds only lowercase alphanumeric entries, which is what the policy compares', () => {
    // An entry with punctuation or uppercase could never match after
    // normalization, so it would be dead weight in the bundle.
    for (const entry of COMMON_PASSWORDS) {
      expect(entry, entry).toMatch(/^[a-z0-9]+$/);
    }
  });

  it('holds no empty or one-character entries', () => {
    for (const entry of COMMON_PASSWORDS) {
      expect(entry.length, entry).toBeGreaterThan(1);
    }
  });

  it('contains the first few entries of the source list', () => {
    for (const entry of ['password', '123456', 'qwerty', 'letmein']) {
      expect(COMMON_PASSWORDS.has(entry), entry).toBe(true);
    }
  });

  it('does not contain a strong random passphrase', () => {
    expect(COMMON_PASSWORDS.has(GOOD)).toBe(false);
  });
});

describe('describePasswordRule', () => {
  it('returns a sentence for every rule', () => {
    const rules = [
      'password_too_short',
      'password_too_long',
      'password_too_common',
      'password_contains_phone',
      'password_repeated',
      'password_sequential',
    ] as const;
    for (const rule of rules) {
      const sentence = describePasswordRule(rule);
      expect(sentence.length).toBeGreaterThan(10);
      expect(sentence.endsWith('.')).toBe(true);
      // The sentence is for the operator CLI; the password never appears in it.
      expect(sentence).not.toContain('{');
    }
  });
});
