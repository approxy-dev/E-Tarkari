import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { SectionError } from '../../../../components/discovery-states';
import { isUuidSegment, productPath } from '../../../../lib/catalog';
import { parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';
import { fetchProduct } from '../../../../lib/server-catalog';

/**
 * Product deep-link resolver (T8.04): banner `product` targets and
 * shared links carry only the product UUID, so this route resolves
 * the selling store and redirects to the canonical nested product
 * page. It renders nothing of its own except the error state when
 * the API cannot answer (a 404 product is the page 404).
 */
export const dynamic = 'force-dynamic';

/** Redirect-only route: the canonical product page is the nested URL. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; productId: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, productId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return pageMetadata({
    locale,
    route: `/products/${productId}`,
    title: t('web.catalog.title'),
    noIndex: true,
  });
}

export default async function ProductRedirectPage({
  params,
}: {
  params: Promise<{ locale: string; productId: string }>;
}) {
  const { locale: rawLocale, productId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(productId)) notFound();
  const result = await fetchProduct(locale, productId);
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    const t = translatorFor(locale);
    return (
      <div className="mx-auto max-w-6xl px-4 py-10">
        <SectionError title={t('web.product.errorTitle')} error={result.error} />
      </div>
    );
  }
  redirect(productPath(locale, result.data.store.slug, result.data.id));
}
