import {
  createTranslator,
  DEFAULT_LANGUAGE,
  isLanguage,
  LANGUAGES,
  LANGUAGE_STORAGE_KEY,
  type Language,
  type MessageKey,
  type MessageParams,
} from '@etarkari/shared/i18n';

/**
 * Console locale handling (T9.01).
 *
 * Unlike the customer web store there is no locale URL segment: the
 * roadmap puts the console locale in the profile preference with a header
 * switcher (§11), and console URLs are shared between staff, not indexed.
 * The active locale therefore lives in the i18n provider state, seeded
 * from the stored preference after mount and overridden by the signed-in
 * profile's `preferredLanguage` once the session bootstrap lands; the
 * switcher writes both back. SSR always renders the default language, so
 * the first paint of a Nepali-preferring user can flash English — accepted
 * for an authenticated tool, and the reason the provider applies the
 * stored preference in the first effect, before the session resolves.
 */
export const LOCALES = LANGUAGES;
export type Locale = Language;
export const DEFAULT_LOCALE: Locale = DEFAULT_LANGUAGE;

/** localStorage key for the locale preference (shared key; per-origin storage). */
export const LOCALE_STORAGE_KEY = LANGUAGE_STORAGE_KEY;

export function isLocale(value: unknown): value is Locale {
  return isLanguage(value);
}

export type Translator = (key: MessageKey | (string & {}), params?: MessageParams) => string;

export function translatorFor(locale: Locale): Translator {
  return createTranslator(locale);
}
