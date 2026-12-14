import { headers } from 'next/headers';
import { NotFoundContent } from '../../components/not-found-content';
import { DEFAULT_LOCALE, isLocale } from '../../lib/i18n';

/**
 * Localised 404 boundary for unmatched paths under a valid locale
 * (via the `[...rest]` catch-all). Boundaries receive no params, so the
 * locale comes from the `x-etarkari-locale` header middleware stamps.
 * Note: with the root layout in this segment, Next serves this boundary
 * as a client-rendered shell (status 404, body from the RSC payload);
 * unsupported locales take middleware's rewrite to `404`, which
 * server-renders. See docs/phase8-notes.md.
 */
export default async function NotFound() {
  const headerLocale = (await headers()).get('x-etarkari-locale');
  const locale = isLocale(headerLocale) ? headerLocale : DEFAULT_LOCALE;
  return <NotFoundContent locale={locale} />;
}
