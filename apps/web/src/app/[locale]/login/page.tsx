import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoginForm } from '../../../components/login-form';
import { sanitizeNext } from '../../../lib/auth';
import { LeafIcon, ShieldIcon, TruckIcon } from '../../../components/icons';
import { localePath, parseLocale, translatorFor } from '../../../lib/i18n';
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

  const trust = [
    { Icon: TruckIcon, label: t('web.home.trustSameDay') },
    { Icon: LeafIcon, label: t('web.home.trustFresh') },
    { Icon: ShieldIcon, label: t('web.home.trustCod') },
  ];

  return (
    <div className="mx-auto max-w-5xl px-3 py-6 sm:px-4 sm:py-12">
      <div className="grid overflow-hidden rounded-2xl border border-line bg-surface shadow-card lg:grid-cols-2">
        {/* Brand panel (design split hero; no stock photo ships with
            the web app, so the panel carries Boss's mark + trust
            lines instead of a borrowed image). */}
        <div className="relative flex flex-col justify-between gap-8 bg-brand-deep p-6 text-white sm:p-9">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-surface p-1.5">
            <Image
              src="/brand/logo-mark.png"
              alt={t('web.brand.logoAlt')}
              width={256}
              height={256}
              priority
              className="h-full w-full object-contain"
            />
          </span>
          <div>
            <p className="max-w-sm text-[26px] font-extrabold leading-tight tracking-tight sm:text-[32px]">
              {t('web.home.heroHeadline')}
            </p>
            <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-brand-50">
              {t('web.home.heroBody')}
            </p>
          </div>
          <ul className="space-y-1">
            {trust.map(({ Icon, label }) => (
              <li key={label} className="flex min-h-11 items-center gap-2.5 text-sm font-semibold">
                <Icon className="h-5 w-5 shrink-0 text-brand-lime" />
                {label}
              </li>
            ))}
          </ul>
        </div>

        <div className="p-5 sm:p-8">
          <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
            {t('web.auth.title')}
          </h1>
          <p className="mt-2 text-ink-muted">{t('web.auth.subtitle')}</p>
          <LoginForm next={next} />
          <p className="mt-6 flex flex-wrap gap-x-4 border-t border-line pt-4 text-sm">
            <Link
              href={localePath(locale, '/terms')}
              className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.legal.terms.title')}
            </Link>
            <Link
              href={localePath(locale, '/privacy')}
              className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.legal.privacy.title')}
            </Link>
            <Link
              href={localePath(locale, '/help')}
              className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.nav.help')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
