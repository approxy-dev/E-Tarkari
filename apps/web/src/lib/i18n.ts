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
 * Locale routing for the customer web store (T8.01).
 *
 * The URL is the source of truth: every page lives under `/en/…` or `/ne/…`
 * (ROADMAP §10 page inventory). The cookie/localStorage value is only a
 * *preference* used to pick the redirect target for unprefixed paths — it
 * never overrides an explicit locale in the URL, so shared links render in
 * the language they were shared in.
 *
 * Server components translate with {@link translatorFor} (no client JS, the
 * dictionary lookup happens during SSR); client components use the
 * `useI18n()` hook from `components/i18n-provider`, which binds the same
 * shared dictionaries. Both go through `packages/shared` `t()`, whose
 * missing-key behaviour is: fall back to the default language, then return
 * the key itself — visible in QA, never a crash or a blank screen.
 */
export const LOCALES = LANGUAGES;
export type Locale = Language;
export const DEFAULT_LOCALE: Locale = DEFAULT_LANGUAGE;

/** Cookie mirroring the preference so middleware can read it server-side. */
export const LOCALE_COOKIE = LANGUAGE_STORAGE_KEY;

export function isLocale(value: unknown): value is Locale {
  return isLanguage(value);
}

/** Narrows a route param; `null` means the caller should `notFound()`. */
export function parseLocale(value: string | undefined): Locale | null {
  return isLocale(value) ? value : null;
}

export type Translator = (key: MessageKey | (string & {}), params?: MessageParams) => string;

/** Server-component translator bound to one locale. */
export function translatorFor(locale: Locale): Translator {
  return createTranslator(locale);
}

/** First path segment, or `''` for `/`. */
export function firstSegment(pathname: string): string {
  return pathname.split('/').filter(Boolean)[0] ?? '';
}

/**
 * True when a first segment looks like an attempted locale (`/fr`, `/de-AT`)
 * rather than a page name (`/stores`). Attempted-but-unsupported locales are
 * a 404, not a redirect into the default language: silently serving English
 * at `/fr/…` would mint duplicate URLs for every language code anyone types.
 */
export function looksLikeLocale(segment: string): boolean {
  return /^[a-z]{2}(-[a-z]{2})?$/i.test(segment);
}

/**
 * Maps regional spellings of a supported language to the canonical segment
 * (`en-US` → `en`, `ne-NP` → `ne`); `null` for anything unsupported.
 */
export function canonicalLocale(segment: string): Locale | null {
  const base = segment.toLowerCase().split('-')[0];
  return isLocale(base) ? base : null;
}

/**
 * Picks the redirect locale for an unprefixed path: explicit cookie
 * preference first, then `Accept-Language` (first supported language in
 * quality order as sent), then the default. Pure so middleware and tests
 * share it.
 */
export function preferredLocale(
  cookieValue: string | undefined | null,
  acceptLanguage: string | undefined | null,
): Locale {
  if (isLocale(cookieValue)) return cookieValue;
  for (const part of (acceptLanguage ?? '').split(',')) {
    const tag = part.split(';')[0]?.trim().toLowerCase() ?? '';
    const base = tag.split('-')[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/**
 * Rewrites a path to another locale, preserving the rest of the route and
 * the query string — the language switcher's whole contract. Paths without
 * a locale prefix gain one; the root becomes `/{locale}`.
 */
export function switchLocalePath(pathname: string, search: string, target: Locale): string {
  const segments = pathname.split('/').filter(Boolean);
  // Replace an existing (or attempted/regional) locale segment; prefix
  // anything else. `en-US` must become `en`, not gain a second prefix.
  if (segments.length > 0 && segments[0] !== undefined && looksLikeLocale(segments[0])) {
    segments[0] = target;
  } else {
    segments.unshift(target);
  }
  const query = search === '' || search.startsWith('?') ? search : `?${search}`;
  return `/${segments.join('/')}${query}`;
}

/** Locale-prefixed href for an app route (`/stores` → `/ne/stores`). */
export function localePath(locale: Locale, route: string): string {
  return route === '/' ? `/${locale}` : `/${locale}${route.startsWith('/') ? route : `/${route}`}`;
}
