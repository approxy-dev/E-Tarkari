import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NotFoundContent } from '../../../components/not-found-content';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Middleware's rewrite target for unsupported locales (`/fr` → here with a
 * 404 status). Rendering the 404 UI as a real page — instead of throwing
 * `notFound()` — keeps the body server-rendered: with the root layout in
 * the `[locale]` segment, a thrown `notFound()` arrives as an empty
 * `__next_error__` shell that only fills in after JS (verified by curl).
 * Direct visits to this obscure path render the same UI with 200; the
 * canonical 404 behaviour is the middleware rewrite.
 */
export default async function NotFoundPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return <NotFoundContent locale={locale} />;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return pageMetadata({
    locale,
    route: '/404',
    title: t('web.notFound.title'),
    description: t('web.notFound.description'),
    noIndex: true,
  });
}
