import type { Language } from '@etarkari/shared/i18n';

/**
 * Every SMS body the API can send, in both languages.
 *
 * ## Why a template map and not `t()` from the shared dictionary
 *
 * `t()` renders UI strings for the app and the admin console, where the client
 * holds the dictionary and the API only sends a key. An SMS has no client: the
 * text itself is the whole message, on a screen that cannot scroll and costs the
 * recipient money. So the bodies live here, where they are reviewed as
 * sentences, and the *codes* the API returns stay in the shared dictionary.
 *
 * ## The constraints that make these short
 *
 * A Nepali SMS is billed per 70 Devanagari characters (UCS-2), not per 160. An
 * OTP message that crosses that boundary doubles the cost of every login. Each
 * body below is under 70 characters in its own script, and `sms.test.ts` asserts
 * that so a future edit cannot quietly double the bill.
 *
 * Devanagari digits are used in the Nepali body because that is how the number
 * reads to the recipient; the *code* is digits and is transliterated, since the
 * user types it into a numeric keypad. `localizeDigits` is applied by the
 * caller (`renderSms`), not stored here, so the template can hold `{code}`.
 */

/** A parameter substituted into a template. */
export type SmsTemplateParams = {
  code: string;
  minutes: number;
};

export interface SmsTemplate {
  /** Text with `{code}` and `{minutes}` placeholders. */
  body: string;
}

/**
 * Templates keyed by purpose and language.
 *
 * Only OTP purposes have a template today. `order` and `delivery` are in the
 * `SmsPurpose` type because the check `sms.test.ts` performs — every purpose has
 * a template in both languages — is what stops a purpose being added to the type
 * and then failing at send time.
 */
export const SMS_TEMPLATES: Record<'otp', Record<Language, SmsTemplate>> = {
  otp: {
    en: {
      body: 'Your E-Tarkari code is {code}. Valid for {minutes} minutes. Do not share it.',
    },
    ne: {
      // 66–68 code points for a 6-digit code and 1–2 digit minutes, so one SMS
      // credit with a little headroom. The first draft was exactly 70 — one
      // more digit in `minutes` would have doubled the bill for every login.
      body: 'तपाईंको E-Tarkari कोड {code} हो। {minutes} मिनेट मान्य। कसैलाई नभन्नुहोस्।',
    },
  },
};

/** The template names that exist. `otp` today; a `order` template would join it. */
export type SmsTemplateName = keyof typeof SMS_TEMPLATES;

export interface RenderedSms {
  body: string;
  language: Language;
}

/**
 * Renders an OTP message.
 *
 * `localize` is passed in rather than imported so the template layer does not
 * depend on the shared digit helper and can be tested with a plain identity
 * function. The default the caller uses is `localizeDigits`.
 *
 * The code is *not* localized: a Devanagari code cannot be typed on a phone's
 * numeric keypad in one step, and the login form accepts ASCII digits. The
 * minutes are, because they are read, not typed.
 */
export function renderOtpSms(
  params: SmsTemplateParams,
  language: Language,
  localize: (value: string) => string = (value) => value,
): RenderedSms {
  const template = SMS_TEMPLATES.otp[language];
  const body = template.body
    .replace('{code}', params.code)
    .replace('{minutes}', localize(String(params.minutes)));
  return { body, language };
}

/**
 * The length limit for one SMS segment.
 *
 * A single segment is 160 characters in GSM-7 and **70 in UCS-2**, which is the
 * encoding any Devanagari body is sent in. The limit differs per language, so it
 * is a function rather than a constant.
 */
export function smsSegmentLength(language: Language): number {
  return language === 'ne' ? 70 : 160;
}

/**
 * The billed length of a body.
 *
 * This is `length`, not `[...body].length`, and the difference is the whole
 * point: an SMS in UCS-2 is billed per **UTF-16 code unit**, which is exactly
 * what `String.length` counts. Spreading the string counts code points instead,
 * so an emoji — two UTF-16 units, one code point — would be billed as one
 * character. A body of 69 ASCII characters plus one emoji is 71 units and two
 * segments, while `[...body].length` reports a comfortable 70.
 *
 * Devanagari is entirely inside the BMP, so for these templates the two counts
 * agree. The check is still written in the unit the operator bills in, because
 * the next template may not be.
 */
export function billedLength(body: string): number {
  return body.length;
}

/** Throws when a rendered body would cost more than one SMS segment. */
export function assertTemplateFits(body: string, language: Language): void {
  const limit = smsSegmentLength(language);
  const length = billedLength(body);
  if (length > limit) {
    throw new Error(
      `SMS body is ${length} UTF-16 code units, over the ${limit}-character single-segment ` +
        `limit for ${language}. It would be billed as two messages.`,
    );
  }
}
