import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHome } from '../../../components/account-home';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Account hub (content T8.07). Anonymous visitors see the guest
 * card; account sub-pages remain guarded.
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
    route: '/account',
    title: t('web.account.title'),
    description: t('web.account.hubDescription'),
    noIndex: true,
  });
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  // Guests get the guest account card (Expo parity), not a redirect;
  // sub-pages stay guarded.
  return <AccountHome />;
}
