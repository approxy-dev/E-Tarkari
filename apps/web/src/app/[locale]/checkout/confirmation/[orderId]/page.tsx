import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderConfirmation } from '../../../../../components/order-confirmation';
import { RequireAuth } from '../../../../../components/require-auth';
import { isUuidSegment } from '../../../../../lib/catalog';
import { parseLocale, translatorFor } from '../../../../../lib/i18n';
import { pageMetadata } from '../../../../../lib/seo';

/**
 * Order confirmation route (T8.05). The order id is in the URL;
 * the delivery code never is — it arrives in memory from the
 * placement response and is shown once (see
 * `components/order-confirmation`).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; orderId: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, orderId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return pageMetadata({
    locale,
    route: `/checkout/confirmation/${orderId}`,
    title: t('web.checkout.confirmationTitle'),
    description: t('web.meta.confirmationDescription'),
    noIndex: true,
  });
}

export default async function ConfirmationPage({
  params,
}: {
  params: Promise<{ locale: string; orderId: string }>;
}) {
  const { locale: rawLocale, orderId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(orderId)) notFound();
  return (
    <RequireAuth>
      <OrderConfirmation orderId={orderId} />
    </RequireAuth>
  );
}
