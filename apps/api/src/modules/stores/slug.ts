/**
 * Slug derivation for stores (T3.03).
 *
 * Slugs are ASCII (`^[a-z0-9]+(-[a-z0-9]+)*$`): they end up in URLs, and
 * a Devanagari slug would be percent-encoded noise in every link a shop
 * shares. Derivation therefore folds `nameEn` to ASCII — NFKD
 * decomposition plus combining-mark stripping turns `Café` into `cafe` —
 * and collapses every run of other characters to one hyphen.
 *
 * Honest limits, documented rather than papered over: there is no
 * transliteration table, so a `nameEn` written in Devanagari (or any
 * non-Latin script) folds to nothing and falls back to `store`, with the
 * uniqueness suffix making it `store-2`, `store-3`, … The owner can
 * always supply an explicit slug, and may rename the slug while the
 * store is still `pending` — which is exactly when they will notice.
 * Adding a real transliterator is a dependency decision for a human,
 * not something to smuggle in here.
 */

/** Longest derived slug; explicit slugs share the cap (schema). */
export const MAX_SLUG_LENGTH = 80;

/** Shortest slug the API accepts, derived or explicit. */
export const MIN_SLUG_LENGTH = 3;

/**
 * Slugs that would collide with route segments (`GET /stores/mine`
 * today, a public `/stores/:slug` space tomorrow) or read as platform
 * pages. Refused for explicit slugs and skipped when deriving.
 */
export const RESERVED_SLUGS = new Set([
  'mine',
  'admin',
  'api',
  'new',
  'create',
  'edit',
  'settings',
  'staff',
  'open',
  'close',
  'login',
  'register',
  'support',
  'help',
  'etarkari',
]);

/**
 * Derives the base slug from an English store name. Always returns a
 * schema-valid slug: a name with no ASCII letters/digits, or one that
 * folds to fewer than {@link MIN_SLUG_LENGTH} characters, becomes
 * `store` (the caller suffixes for uniqueness). A reserved word gets
 * `-store` appended rather than being handed out.
 */
export function slugifyStoreName(nameEn: string): string {
  const folded = nameEn
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const truncated = truncateSlug(folded, MAX_SLUG_LENGTH);
  if (truncated.length < MIN_SLUG_LENGTH) return 'store';
  if (RESERVED_SLUGS.has(truncated)) return `${truncated}-store`;
  return truncated;
}

/** Truncates to `max` without leaving a trailing hyphen. */
export function truncateSlug(slug: string, max: number): string {
  if (slug.length <= max) return slug;
  return slug.slice(0, max).replace(/-+$/, '');
}

/**
 * The `n`-th uniqueness candidate for a base slug: `base`, `base-2`,
 * `base-3`, … The base is shortened so the suffixed slug still fits
 * {@link MAX_SLUG_LENGTH}.
 */
export function slugCandidate(base: string, n: number): string {
  if (n <= 1) return base;
  const suffix = `-${n}`;
  return `${truncateSlug(base, MAX_SLUG_LENGTH - suffix.length)}${suffix}`;
}
