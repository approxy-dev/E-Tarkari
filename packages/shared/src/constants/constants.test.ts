import { describe, expect, it } from 'vitest';
import en from '../i18n/locales/en.json';
import ne from '../i18n/locales/ne.json';
import {
  API_ERROR_STATUS,
  ERROR_CODES,
  DEFAULT_TIMEZONE,
  formatNepaliPhone,
  isErrorCode,
  isInsideNepal,
  normalizeNepaliPhone,
} from './index';

describe('error codes', () => {
  it('all have an HTTP status', () => {
    for (const code of ERROR_CODES) {
      expect(API_ERROR_STATUS[code], code).toBeTypeOf('number');
    }
  });

  it('are unique', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it('guard unknown codes', () => {
    expect(isErrorCode('OUT_OF_STOCK')).toBe(true);
    expect(isErrorCode('MADE_UP')).toBe(false);
  });

  /**
   * The three lists below must stay in step. A code with no string renders as a
   * raw uppercase token in the customer's UI; a string with no code is dead
   * weight that hides a rename; a code with no status cannot be returned at all.
   * They are checked together because they are always edited together.
   */
  it('every code has an English and a Nepali message', () => {
    const enKeys = Object.keys(en.errors);
    const neKeys = Object.keys(ne.errors);
    for (const code of ERROR_CODES) {
      expect(enKeys, `errors.${code} missing from en.json`).toContain(code);
      expect(neKeys, `errors.${code} missing from ne.json`).toContain(code);
    }
  });

  it('has no error strings for codes that do not exist', () => {
    const known = new Set<string>(ERROR_CODES);
    for (const [file, keys] of [
      ['en.json', Object.keys(en.errors)],
      ['ne.json', Object.keys(ne.errors)],
    ] as const) {
      const orphans = keys.filter((key) => !known.has(key));
      expect(orphans, `${file} defines errors.* keys with no matching code`).toEqual([]);
    }
  });

  it('uses statuses a client can act on', () => {
    // Every status must be a real 4xx/5xx. A 200 here would make an error look
    // like a success to any client that checks the status before the body.
    for (const code of ERROR_CODES) {
      const status = API_ERROR_STATUS[code];
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
    }
  });

  it('keeps VALIDATION_ERROR at 422, not 400', () => {
    // The shared map is the contract clients already read, and 400 is reserved
    // for a body that cannot be parsed at all. Changing this in one place only
    // is the exact drift this assertion exists to prevent.
    expect(API_ERROR_STATUS.VALIDATION_ERROR).toBe(422);
  });
});

describe('Nepali phone numbers', () => {
  it('normalizes the accepted local forms', () => {
    expect(normalizeNepaliPhone('9812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('981-234-5678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('+977 9812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('9779812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('9712345678')).toBe('+9779712345678');
  });

  it('accepts the trunk-prefixed form, which is how Nepal actually writes a number', () => {
    // `098…` is the domestic dialing form. The first implementation rejected it,
    // which would have failed signup for every user who typed their number the
    // way it appears on their own phone.
    expect(normalizeNepaliPhone('09812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('09712345678')).toBe('+9779712345678');
    expect(normalizeNepaliPhone('09612345678')).toBe('+9779612345678');
    expect(normalizeNepaliPhone('+97709812345678')).toBe('+9779812345678');
  });

  it('normalizes every form of one number to the same E.164 string', () => {
    const forms = [
      '9812345678',
      '09812345678',
      '+9779812345678',
      '9779812345678',
      '981-234-5678',
      '(098) 1234-5678',
      '+977 98 1234 5678',
      '  981 234 5678  ',
      '9812345678\n',
    ];
    for (const form of forms) {
      expect(normalizeNepaliPhone(form), JSON.stringify(form)).toBe('+9779812345678');
    }
  });

  it('produces a value the database CHECK accepts', () => {
    // users.phone has CHECK (phone ~ '^\+?[0-9]{7,15}$').
    const dbPhoneFormat = /^\+?[0-9]{7,15}$/;
    for (const input of ['9812345678', '09812345678', '981-234-5678']) {
      const normalized = normalizeNepaliPhone(input);
      expect(normalized, input).not.toBeNull();
      expect(dbPhoneFormat.test(normalized!), input).toBe(true);
    }
  });

  it('rejects landlines, wrong lengths and foreign numbers', () => {
    expect(normalizeNepaliPhone('014123456')).toBeNull();
    expect(normalizeNepaliPhone('981234567')).toBeNull();
    expect(normalizeNepaliPhone('98123456789')).toBeNull();
    expect(normalizeNepaliPhone('+15551234567')).toBeNull();
    expect(normalizeNepaliPhone('')).toBeNull();
  });

  it('does not treat a double zero as a trunk prefix', () => {
    // `0098…` is an international prefix followed by a national number, not a
    // Nepali domestic form. Guessing otherwise would accept numbers from
    // nowhere.
    expect(normalizeNepaliPhone('009812345678')).toBeNull();
    expect(normalizeNepaliPhone('0981234567890')).toBeNull();
  });

  it('rejects a landline even with the trunk prefix', () => {
    // 01 is Kathmandu; only 96/97/98 are mobile.
    expect(normalizeNepaliPhone('0141234567')).toBeNull();
    expect(normalizeNepaliPhone('01412345678')).toBeNull();
  });

  it('is idempotent, so normalizing twice changes nothing', () => {
    const once = normalizeNepaliPhone('09812345678');
    expect(normalizeNepaliPhone(once!)).toBe(once);
    expect(normalizeNepaliPhone('+9779812345678')).toBe('+9779812345678');
  });

  it('rejects non-numeric noise instead of guessing', () => {
    for (const input of ['abc', '98123456ab', '+977 98 1234 567x', '++9779812345678']) {
      expect(normalizeNepaliPhone(input), input).toBeNull();
    }
  });

  it('formats for display', () => {
    expect(formatNepaliPhone('+9779812345678')).toBe('981-234-5678');
  });
});

describe('Nepal geo bounds', () => {
  it('accepts Kathmandu', () => {
    expect(isInsideNepal(27.7172, 85.324)).toBe(true);
  });

  it('rejects Delhi and the ocean', () => {
    expect(isInsideNepal(28.6139, 77.209)).toBe(false);
    expect(isInsideNepal(0, 0)).toBe(false);
  });

  it('uses the Kathmandu timezone', () => {
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kathmandu');
  });
});
