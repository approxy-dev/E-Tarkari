import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderDetailPage } from '../../../../components/order-detail';
import { RequireAuth } from '../../../../components/require-auth';
import { isUuidSegment } from '../../../../lib/catalog';
import { parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';

/**
 * Order detail route (T8.06). Guarded like the list; a malformed
 * id is the page 404 (the API answers the same 404 for another
 * customer's order, so existence is never revealed).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return pageMetadata({
    locale,
    route: `/orders/${id}`,
    title: t('web.orders.title'),
    description: t('web.meta.ordersDescription'),
    noIndex: true,
  });
}

export default async function OrderDetailRoute({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(id)) notFound();
  return (
    <RequireAuth>
      <OrderDetailPage orderId={id} />
    </RequireAuth>
  );
}
