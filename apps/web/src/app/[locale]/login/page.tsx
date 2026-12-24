import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AuthPage } from '../../../components/auth-page';
import { sanitizeNext } from '../../../lib/auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Login page: email field only + send code (code to the email),
 * purpose fixed to `login`. Registering is the separate
 * `/[locale]/register` page,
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
    route: '/login',
    title: t('web.auth.loginTitle'),
    noIndex: true,
  });
}

export default async function LoginPage({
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
  return <AuthPage locale={locale} mode="login" next={next} />;
}
