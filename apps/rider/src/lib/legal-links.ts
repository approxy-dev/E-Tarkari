/**
 * Legal page links for the mobile account screens (T11.08).
 *
 * The terms / privacy / refund pages live on the web store
 * (`/{locale}/terms` etc.); the app opens them in the browser. The
 * web origin is build-time config (`EXPO_PUBLIC_WEB_URL`, set per
 * EAS environment beside `EXPO_PUBLIC_API_URL`) — never invented
 * here. Unset or malformed means no legal rows render, exactly like
 * the support phone hides until one is published: a dead legal link
 * is worse than none, and the store listing cannot be submitted
 * until the owner sets the real origin anyway
 * (docs/store-listing.md, docs/policy-signoff.md).
 */

export type LegalDocument = 'terms' | 'privacy' | 'refund';

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = ['terms', 'privacy', 'refund'];

/** Normalises the configured web origin; anything unusable → null. */
export function normalizeWebUrl(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function webUrl(): string | null {
  return normalizeWebUrl(process.env.EXPO_PUBLIC_WEB_URL);
}

/** Absolute legal-page URL in the app's locale, or null when unconfigured. */
export function legalUrl(
  document: LegalDocument,
  locale: 'en' | 'ne',
  origin: string | null = webUrl(),
): string | null {
  if (origin === null) return null;
  return `${origin}/${locale}/${document}`;
}
