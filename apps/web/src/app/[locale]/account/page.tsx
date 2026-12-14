import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHome } from '../../../components/account-home';
import { RequireAuth } from '../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';

/**
 * Account page (guard T8.02, content T8.07). Anonymous visitors are
 * redirected to login with `next` back here.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  return { title: translatorFor(locale)('web.account.title') };
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return (
    <RequireAuth>
      <AccountHome />
    </RequireAuth>
  );
}
