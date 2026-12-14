import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CartPage } from '../../../components/cart-page';
import { RequireAuth } from '../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Cart route (T8.05). Guarded: the API cart is customer-only, so
 * anonymous visitors go to login with `next` back here — there is
 * no guest cart to show them.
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
  return (
    <RequireAuth>
      <CartPage />
    </RequireAuth>
  );
}
