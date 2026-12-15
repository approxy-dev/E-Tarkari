import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LoginForm } from '../../../components/login-form';
import { sanitizeNext } from '../../../lib/auth';
import { parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';

/**
 * Login page (T8.02): phone + OTP, explicit login/signup mode. The
 * `next` return target is sanitised server-side to a same-site path in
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
    title: t('web.auth.title'),
    description: t('web.auth.subtitle'),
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
  const t = translatorFor(locale);
  const rawNext = (await searchParams).next;
  const next = sanitizeNext(typeof rawNext === 'string' ? rawNext : null, locale);

  return (
    <div className="mx-auto max-w-md px-3 py-8 sm:px-4 sm:py-14">
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-7">
        <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
          {t('web.auth.title')}
        </h1>
        <p className="mt-2 text-ink-muted">{t('web.auth.subtitle')}</p>
        <LoginForm next={next} />
      </div>
    </div>
  );
}
