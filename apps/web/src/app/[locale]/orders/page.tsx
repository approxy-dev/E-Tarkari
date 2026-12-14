import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrdersList } from '../../../components/orders-list';
import { RequireAuth } from '../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Orders route (T8.06). Guarded: orders are the signed-in
 * customer's own, so anonymous visitors go to login with `next`
 * back here (the guard is a UX gate; the API enforces ownership).
 * `?status=` preselects a filter chip (read client-side; the
 * route prerenders as a static shell).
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
    route: '/orders',
    title: t('web.orders.title'),
    description: t('web.meta.ordersDescription'),
    noIndex: true,
  });
}

export default async function OrdersRoute({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return (
    <RequireAuth>
      <OrdersList />
    </RequireAuth>
  );
}
