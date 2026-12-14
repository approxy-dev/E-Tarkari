import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PaymentReturn } from '../../../../components/payment-return';
import { RequireAuth } from '../../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';

/**
 * Payment return landing route (T11.06): the storefront page
 * `PAYMENT_RETURN_REDIRECT_URL` points at, e.g.
 * `https://<web-host>/en/payments/return`. The API return route
 * judges the provider callback first, then 302s here with only
 * `paymentId` + `outcome`; the page re-reads the payment for the
 * verdict (see `components/payment-return`). Guarded like the
 * wallet: the reads behind it are the customer's own.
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
    route: '/payments/return',
    title: t('web.payments.returnTitle'),
    description: t('web.meta.paymentReturnDescription'),
    noIndex: true,
  });
}

export default async function PaymentReturnPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ outcome?: string | string[]; paymentId?: string | string[] }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const query = await searchParams;
  const outcome = typeof query.outcome === 'string' ? query.outcome : null;
  const paymentId = typeof query.paymentId === 'string' ? query.paymentId : null;
  return (
    <RequireAuth>
      <PaymentReturn outcome={outcome} paymentId={paymentId} />
    </RequireAuth>
  );
}
