import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AuthPage } from '../../../components/auth-page';
import { sanitizeNext } from '../../../lib/auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Register page: mandatory email (receives the code) + mandatory
 * mobile number (stored unverified, no code sent to it), purpose fixed
 * to `signup`. Logging in is the separate `/[locale]/login` page,
 * linked below the form — never a toggle on this page.
 * The `next` return target is sanitised server-side to a same-site path in
 * this locale before it reaches the client form, so an off-site value
 * never becomes a redirect.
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
    route: '/register',
    title: t('web.auth.registerTitle'),
    noIndex: true,
  });
}

export default async function RegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const rawNext = (await searchParams).next;
  const next = sanitizeNext(typeof rawNext === 'string' ? rawNext : null, locale);
  return <AuthPage locale={locale} mode="signup" next={next} />;
}
