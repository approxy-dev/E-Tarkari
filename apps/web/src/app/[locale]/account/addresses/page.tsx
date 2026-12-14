import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountAddresses } from '../../../../components/account-addresses';
import { RequireAuth } from '../../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';

/**
 * Account addresses route (T8.07). Guarded: anonymous visitors go to
 * login with `next` back here (the guard is a UX gate; the API
 * enforces ownership on every read/write behind it).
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
    route: '/account/addresses',
    title: t('web.account.addresses.title'),
    description: t('web.account.addresses.description'),
    noIndex: true,
  });
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return (
    <RequireAuth>
      <AccountAddresses />
    </RequireAuth>
  );
}
