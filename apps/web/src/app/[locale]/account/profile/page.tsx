import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountProfile } from '../../../../components/account-profile';
import { RequireAuth } from '../../../../components/require-auth';
import { parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';

/**
 * Account profile route (T8.07). Guarded: anonymous visitors go to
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
    route: '/account/profile',
    title: t('web.account.profile.title'),
    description: t('web.account.profile.description'),
    noIndex: true,
  });
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  return (
    <RequireAuth>
      <AccountProfile />
    </RequireAuth>
  );
}
