/**
 * Legal page links for the console auth screens (T11.08) — the
 * admin twin of apps/mobile/src/lib/legal-links.ts (duplicated-lib
 * pattern). The terms / privacy / refund pages live on the web
 * store (`/{locale}/terms` etc.); the console links out to them
 * only when the web origin is configured at build time
 * (`NEXT_PUBLIC_WEB_URL`). Unset or malformed renders no links:
 * no URL is invented here.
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
  return normalizeWebUrl(process.env.NEXT_PUBLIC_WEB_URL);
}

/** Absolute legal-page URL in the console locale, or null when unconfigured. */
export function legalUrl(
  document: LegalDocument,
  locale: 'en' | 'ne',
  origin: string | null = webUrl(),
): string | null {
  if (origin === null) return null;
  return `${origin}/${locale}/${document}`;
}
