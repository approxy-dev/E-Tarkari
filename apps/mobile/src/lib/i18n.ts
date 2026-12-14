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
import { Platform } from 'react-native';

/**
 * Mobile locale handling (T10.01). Strings live in the shared
 * dictionaries (`mobile.*` plus reused `common.*`/`auth.*`/`web.*`);
 * this module is only the language state plumbing.
 *
 * Persistence: the language preference is not a secret, so plain
 * storage is fine — but AsyncStorage is not installed (same gap as
 * secure store, docs/phase10-notes.md §1). On web the preference
 * persists in localStorage; on native it is process-lifetime until
 * the storage package lands, seeded from `GET /app/config`'s
 * `defaultLanguage` and overridden by the signed-in profile's
 * `preferredLanguage`. First run shows the language pick (the
 * shared inventory's language-pick screen) until a choice is made
 * in this process or found in storage.
 */

export const LOCALES = LANGUAGES;
export type Locale = Language;
export const DEFAULT_LOCALE: Locale = DEFAULT_LANGUAGE;
export const LOCALE_STORAGE_KEY = LANGUAGE_STORAGE_KEY;

export function isLocale(value: unknown): value is Locale {
  return isLanguage(value);
}

export type Translator = (key: MessageKey | (string & {}), params?: MessageParams) => string;

export function translatorFor(locale: Locale): Translator {
  return createTranslator(locale);
}

interface WebStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function webStorage(): WebStorage | null {
  if (Platform.OS !== 'web') return null;
  try {
    const storage = (globalThis as { localStorage?: WebStorage }).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/** Stored preference, or null when none was ever chosen on this device. */
export function loadStoredLocale(): Locale | null {
  const value = webStorage()?.getItem(LOCALE_STORAGE_KEY);
  return isLocale(value) ? value : null;
}

export function storeLocale(locale: Locale): void {
  try {
    webStorage()?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // A failed preference write must never break the language switch.
  }
}
