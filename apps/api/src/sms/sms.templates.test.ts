import { describe, expect, it } from 'vitest';
import { localizeDigits } from '@etarkari/shared/i18n';
import {
  SMS_TEMPLATES,
  assertTemplateFits,
  billedLength,
  renderOtpSms,
  smsSegmentLength,
} from './sms.templates.js';

describe('renderOtpSms', () => {
  it('fills the code and the minutes into the English body', () => {
    const { body, language } = renderOtpSms({ code: '123456', minutes: 5 }, 'en');
    expect(language).toBe('en');
    expect(body).toBe('Your E-Tarkari code is 123456. Valid for 5 minutes. Do not share it.');
  });

  it('localizes the minutes when a localizer is supplied, and never the code', () => {
    const { body, language } = renderOtpSms({ code: '123456', minutes: 5 }, 'ne', (value) =>
      localizeDigits(value, true),
    );
    expect(language).toBe('ne');
    // The code stays ASCII because it is typed on a numeric keypad; the minutes
    // are read, so they are Devanagari. `SmsService` wires the real localizer in.
    expect(body).toContain('123456');
    expect(body).toContain('५');
    expect(body).not.toContain('{code}');
    expect(body).not.toContain('{minutes}');
  });

  it('leaves the digits ASCII when no localizer is supplied', () => {
    // The template layer has no dependency on the shared digit helper, so the
    // default is the identity function.
    const { body } = renderOtpSms({ code: '123456', minutes: 5 }, 'ne');
    expect(body).toContain('5 मिनेट');
    expect(body).not.toContain('५');
  });

  it('uses the injected localizer, so the template layer has no digit dependency', () => {
    const { body } = renderOtpSms({ code: '111111', minutes: 10 }, 'en', (v) =>
      v.replace('0', 'ZERO'),
    );
    expect(body).toContain('1ZERO');
  });

  it('leaves no placeholder when the minutes are multi-digit', () => {
    // A template that only handled single digits would ship a literal
    // `{minutes}` for a 15-minute TTL.
    const { body } = renderOtpSms({ code: '999999', minutes: 15 }, 'en');
    expect(body).toContain('15 minutes');
    expect(body).not.toMatch(/\{\w+\}/);
  });

  it('renders every template in both languages without a placeholder left over', () => {
    for (const [name, byLanguage] of Object.entries(SMS_TEMPLATES)) {
      for (const [language, template] of Object.entries(byLanguage)) {
        const body = template.body.replace('{code}', '123456').replace('{minutes}', '5');
        expect(body, `${name}/${language}`).not.toMatch(/\{\w+\}/);
        // Nothing may interpolate to the string "undefined".
        expect(body, `${name}/${language}`).not.toContain('undefined');
      }
    }
  });
});

describe('template length', () => {
  /**
   * A Nepali SMS is billed per 70 Devanagari characters. A body that crosses
   * that line costs two credits for every login, which is the kind of defect
   * that shows up on an invoice a month later.
   */
  it('keeps every rendered body within one SMS segment', () => {
    for (const language of ['en', 'ne'] as const) {
      for (const minutes of [1, 5, 10, 15, 30]) {
        const { body } = renderOtpSms({ code: '123456', minutes }, language, (value) =>
          localizeDigits(value, language === 'ne'),
        );
        expect(billedLength(body), `${language} with ${minutes} minutes`).toBeLessThanOrEqual(
          smsSegmentLength(language),
        );
      }
    }
  });

  it('assertTemplateFits accepts a body at the limit and rejects one over it', () => {
    expect(() => assertTemplateFits('x'.repeat(70), 'ne')).not.toThrow();
    expect(() => assertTemplateFits('x'.repeat(71), 'ne')).toThrow(/two messages/);
    expect(() => assertTemplateFits('x'.repeat(160), 'en')).not.toThrow();
    expect(() => assertTemplateFits('x'.repeat(161), 'en')).toThrow(/two messages/);
  });

  it('measures the unit the operator bills in, which is UTF-16 code units', () => {
    // A UCS-2 SMS is billed per 2-byte unit, so an astral character costs two
    // and `[...body].length` would under-count it by half.
    expect(billedLength('abc')).toBe(3);
    expect('😀'.length).toBe(2);
    expect([...'😀'].length).toBe(1);
    expect(billedLength('😀')).toBe(2);

    // 69 ASCII + one emoji is 71 units: two segments, even though a code-point
    // count reports a comfortable 70.
    const body = `${'x'.repeat(69)}😀`;
    expect([...body].length).toBe(70);
    expect(billedLength(body)).toBe(71);
    expect(() => assertTemplateFits(body, 'ne')).toThrow(/two messages/);
  });

  it('keeps the Devanagari template within one segment by that same measure', () => {
    // Devanagari is entirely BMP, so one code point is one UTF-16 unit here and
    // the two counts agree. Asserted rather than assumed: a template that
    // started using an astral character would change the bill.
    const { body } = renderOtpSms({ code: '123456', minutes: 15 }, 'ne', (value) =>
      localizeDigits(value, true),
    );
    expect(billedLength(body)).toBe([...body].length);
    expect(billedLength(body)).toBeLessThanOrEqual(smsSegmentLength('ne'));
  });
});
