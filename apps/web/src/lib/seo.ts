import type { Metadata, MetadataRoute } from 'next';
import { LOCALES, localePath, translatorFor, type Locale } from './i18n';

/**
 * SEO / sharing metadata (T8.08): one builder every route goes through, so
 * canonical + hreflang alternates, Open Graph and Twitter cards can never
 * drift per page the way hand-rolled `{ title }` objects did.
 *
 * Decisions:
 *   - The public origin is `NEXT_PUBLIC_SITE_URL` (already in
 *     `.env.example`, previously read by nothing). It becomes Next's
 *     `metadataBase`, so canonical/OG URLs are absolute in the served
 *     HTML — crawlers and chat unfurlers do not resolve relative OG
 *     images reliably. A malformed value falls back to the local origin
 *     rather than minting `undefined/…` URLs.
 *   - Every public route declares its own canonical (itself, in its own
 *     locale) plus `en`/`ne`/`x-default` alternates for the same route.
 *     Query strings never enter a canonical: `?q=`, `?category=` (except
 *     the sitemap's category entries, which are routes in their own
 *     right), `?store=` and tracking params all canonicalise to the bare
 *     route.
 *   - Private routes (login, register, cart, checkout, orders, account) are
 *     `noindex` — they are also `Disallow`ed in robots.txt. Both, not
 *     either: robots keeps crawlers out, noindex covers a URL that was
 *     shared/linked anyway. Their canonical/alternates still point at
 *     themselves so nothing inherits the home page's canonical.
 *   - Titles go through the dictionary template (`web.meta.titleTemplate`)
 *     so the app-name suffix is localised (`ई-तरकारी` in Nepali); the
 *     home title is already the full brand line and opts out.
 *   - The OG image defaults to the brand lockup card (§5.6); store and
 *     product pages pass their own photo when the API has one.
 */

export const DEFAULT_SITE_URL = 'http://localhost:3000';
export const OG_IMAGE_PATH = '/brand/og-image.png';

/** Routes a crawler must never index, as unprefixed app routes. */
export const PRIVATE_ROUTES = [
  '/login',
  '/register',
  '/cart',
  '/checkout',
  '/orders',
  '/account',
] as const;

/** Public static routes in the sitemap, with their crawl hints. */
export const SITEMAP_STATIC_ROUTES: ReadonlyArray<{
  route: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}> = [
  { route: '/', changeFrequency: 'daily', priority: 1 },
  { route: '/stores', changeFrequency: 'daily', priority: 0.9 },
  { route: '/categories', changeFrequency: 'daily', priority: 0.9 },
  { route: '/help', changeFrequency: 'monthly', priority: 0.5 },
  // T11.08 legal pages: public, indexable (store listings link the
  // privacy policy URL directly), low change frequency.
  { route: '/terms', changeFrequency: 'monthly', priority: 0.4 },
  { route: '/privacy', changeFrequency: 'monthly', priority: 0.4 },
  { route: '/refund', changeFrequency: 'monthly', priority: 0.4 },
];

/** Normalises the configured site origin; anything unusable → local default. */
export function normalizeSiteUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_SITE_URL;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_SITE_URL;
    // Origin only: a path prefix would double-prefix every canonical.
    return url.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function siteUrl(): string {
  return normalizeSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
}

/** Absolute URL for an app path (already locale-prefixed or a public file). */
export function absoluteUrl(path: string, origin: string = siteUrl()): string {
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Canonical + hreflang alternates for one unprefixed route (`/stores/x`,
 * `/` for home). `x-default` is English, the default locale.
 */
export function alternatesFor(locale: Locale, route: string): NonNullable<Metadata['alternates']> {
  const languages: Record<string, string> = {};
  for (const candidate of LOCALES) {
    languages[candidate] = localePath(candidate, route);
  }
  languages['x-default'] = localePath('en', route);
  return { canonical: localePath(locale, route), languages };
}

/** Meta descriptions are clamped at a word boundary; search UIs truncate anyway. */
export function clampDescription(description: string, maxLength = 160): string {
  const collapsed = description.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;
  const cut = collapsed.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export interface PageMetadataInput {
  locale: Locale;
  /** Unprefixed app route, e.g. `/stores` or `/stores/<slug>`; `/` is home. */
  route: string;
  /** Page title without the app suffix; omit for the home brand title. */
  title?: string;
  /** Already-localised description; omit for the site description. */
  description?: string;
  /** Absolute image URL (store/product photo); omit for the brand OG card. */
  image?: string | null;
  imageAlt?: string;
  /** Private/auth surface: noindex + nofollow. */
  noIndex?: boolean;
  /** Open Graph type; product pages pass `website` too (no price meta). */
  type?: 'website' | 'article';
}

/** The one metadata builder (see header). */
export function pageMetadata(input: PageMetadataInput): Metadata {
  const { locale, route } = input;
  const t = translatorFor(locale);
  const appName = t('common.appName');
  const title =
    input.title === undefined
      ? t('web.meta.title')
      : t('web.meta.titleTemplate', { page: input.title, app: appName });
  const description = clampDescription(input.description ?? t('web.meta.description'));
  const image = input.image ?? OG_IMAGE_PATH;
  const imageAlt = input.imageAlt ?? t('web.brand.logoAlt');
  const canonical = localePath(locale, route);
  return {
    metadataBase: new URL(siteUrl()),
    title,
    description,
    alternates: alternatesFor(locale, route),
    ...(input.noIndex ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: appName,
      locale: locale === 'ne' ? 'ne_NP' : 'en_US',
      alternateLocale: [locale === 'ne' ? 'en_US' : 'ne_NP'],
      type: input.type ?? 'website',
      images: [
        input.image
          ? { url: image, alt: imageAlt }
          : { url: image, width: 1200, height: 630, alt: imageAlt },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [{ url: image, alt: imageAlt }],
    },
  };
}

/**
 * Sitemap entries (T8.08): static routes, one entry per category
 * (`/stores?category=<id>` — there is no category page; the filtered
 * store list is the category landing, exactly where tiles/banners link)
 * and one per store slug, each in both locales with hreflang alternates
 * pointing at each other. No `lastModified`: the API publishes no
 * updated-at for stores/categories, and stamping "now" on every
 * regeneration would be a lie crawlers learn to ignore.
 *
 * Pure: `app/sitemap.ts` supplies slugs/ids from the API and falls back
 * to static-only when the API is down — a sitemap must never 500.
 */
export function buildSitemapEntries(input: {
  storeSlugs: readonly string[];
  categoryIds: readonly string[];
  origin?: string;
}): MetadataRoute.Sitemap {
  const origin = input.origin ?? siteUrl();
  const routes: Array<{
    route: string;
    changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
    priority: number;
  }> = [
    ...SITEMAP_STATIC_ROUTES,
    ...[...new Set(input.categoryIds)]
      .filter((id) => id !== '')
      .map((id) => ({
        route: `/stores?category=${encodeURIComponent(id)}`,
        changeFrequency: 'weekly' as const,
        priority: 0.7,
      })),
    ...[...new Set(input.storeSlugs)]
      .filter((slug) => slug !== '')
      .map((slug) => ({
        route: `/stores/${encodeURIComponent(slug)}`,
        changeFrequency: 'daily' as const,
        priority: 0.8,
      })),
  ];
  const entries: MetadataRoute.Sitemap = [];
  for (const { route, changeFrequency, priority } of routes) {
    const languages: Record<string, string> = {};
    for (const locale of LOCALES) {
      languages[locale] = absoluteUrl(localePath(locale, route), origin);
    }
    languages['x-default'] = languages['en'] ?? absoluteUrl(route, origin);
    for (const locale of LOCALES) {
      entries.push({
        url: absoluteUrl(localePath(locale, route), origin),
        changeFrequency,
        priority,
        alternates: { languages },
      });
    }
  }
  return entries;
}

/**
 * robots.txt content (T8.08): everything public is crawlable; the
 * private surfaces are disallowed in both locales, plus `/api/` (the
 * API is a different origin in production, but if it is ever proxied
 * under the web origin it must not be crawled) and the 404 rewrite
 * target. The sitemap is advertised absolute.
 */
export function buildRobots(origin: string = siteUrl()): MetadataRoute.Robots {
  const disallow: string[] = ['/api/'];
  for (const locale of LOCALES) {
    for (const route of PRIVATE_ROUTES) {
      disallow.push(`/${locale}${route}`);
    }
    disallow.push(`/${locale}/404`);
  }
  return {
    rules: [{ userAgent: '*', allow: '/', disallow }],
    sitemap: absoluteUrl('/sitemap.xml', origin),
  };
}
