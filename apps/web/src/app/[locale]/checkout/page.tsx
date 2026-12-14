import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RequireAuth } from '../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';

/**
 * Checkout route stub (guard T8.02, flow T8.05). The guard is the point
 * of landing the route now: anonymous visitors go to login with `next`
 * back here, and T8.05 replaces the placeholder inside the same guard.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  return { title: translatorFor(locale)('web.checkout.title') };
}

export default async function CheckoutPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  return (
    <RequireAuth>
      <div className="mx-auto max-w-6xl px-4 py-12">
        <h1 className="text-3xl font-bold tracking-tight text-brand-900">
          {t('web.checkout.title')}
        </h1>
        <p className="mt-3 text-neutral-500">{t('web.checkout.comingSoon')}</p>
      </div>
    </RequireAuth>
  );
}
