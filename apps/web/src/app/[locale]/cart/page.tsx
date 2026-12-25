import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CartPage } from '../../../components/cart-page';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Cart route (T8.05 + guest browsing). Open to guests: anonymous
 * shoppers see their device-local guest cart here and are asked
 * to log in only at checkout, where the guest cart merges into
 * their account cart.
 */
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
    route: '/cart',
    title: t('web.cart.title'),
    description: t('web.meta.cartDescription'),
    noIndex: true,
  });
}

export default async function CartRoute({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return <CartPage />;
}
