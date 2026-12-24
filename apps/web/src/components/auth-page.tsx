import Image from 'next/image';
import Link from 'next/link';
import type { AuthMode } from '../lib/auth';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AuthForm } from './auth-form';
import { LeafIcon, ShieldIcon, TruckIcon } from './icons';

/**
 * The split-card shell shared by the separate login and register pages:
 * brand panel on one side, the fixed-mode {@link AuthForm} on the other.
 * Only the heading and the form's purpose differ between the two routes —
 * the design is the login page's, reused as-is for register.
 */
export function AuthPage({
  locale,
  mode,
  next,
}: {
  locale: Locale;
  mode: AuthMode;
  /** Sanitised same-site return target (see `sanitizeNext`). */
  next: string;
}) {
  const t = translatorFor(locale);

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
            {mode === 'login' ? t('web.auth.loginTitle') : t('web.auth.registerTitle')}
          </h1>
          <AuthForm mode={mode} next={next} />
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
