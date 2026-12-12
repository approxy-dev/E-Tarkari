/** Languages the product ships in. English and Nepali, switchable (Project_Core). */
export const LANGUAGES = ['en', 'ne'] as const;
export type Language = (typeof LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = 'en';
export const LANGUAGE_STORAGE_KEY = 'etarkari.language';

/** BCP-47 tags used for `Intl` formatting. */
export const LOCALES: Record<Language, string> = {
  en: 'en-NP',
  ne: 'ne-NP',
};

export function isLanguage(value: unknown): value is Language {
  return value === 'en' || value === 'ne';
}

/** Picks a value for the active language, falling back to the other one. */
export function pickLocalized(
  language: Language,
  en: string | null | undefined,
  ne: string | null | undefined,
): string {
  const primary = language === 'ne' ? ne : en;
  const fallback = language === 'ne' ? en : ne;
  return primary?.trim() || fallback?.trim() || '';
}
