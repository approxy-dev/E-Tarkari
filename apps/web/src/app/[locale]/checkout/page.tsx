import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CheckoutForm } from '../../../components/checkout-form';
import { RequireAuth } from '../../../components/require-auth';
import { isUuidSegment } from '../../../lib/catalog';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Checkout route (T8.05, guard T8.02). `?store=<uuid>` preselects
 * which store cart checks out (drawer/cart-page links carry it);
 * a malformed value is ignored and the most recent cart wins.
 * Refresh mid-checkout recovers the cart from the API — nothing
 * checkout-shaped is stored in the browser except the idempotency
 * attempt in sessionStorage.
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
    route: '/checkout',
    title: t('web.checkout.title'),
    description: t('web.meta.checkoutDescription'),
    noIndex: true,
  });
}

export default async function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ store?: string | string[] }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const store = (await searchParams).store;
  const initialStoreId = typeof store === 'string' && isUuidSegment(store) ? store : null;
  return (
    <RequireAuth>
      <CheckoutForm initialStoreId={initialStoreId} />
    </RequireAuth>
  );
}
