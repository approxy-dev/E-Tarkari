import Image from 'next/image';
import Link from 'next/link';
import type { AuthMode } from '../lib/auth';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { AuthForm } from './auth-form';
import { ShieldIcon } from './icons';

/**
 * The split-card shell shared by the separate login and register
 * pages (sheet exact pass): produce-photo panel with the headline
 * over it on the left, the fixed-mode {@link AuthForm} on the
 * right, secure-login strip along the form's foot. Only the
 * heading and the form's purpose differ between the two routes —
 * login is email + code, register is email + mobile + email code;
 * no toggles, no channel notices.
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

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-3 sm:px-5 sm:py-10">
      <div className="mx-auto grid max-w-6xl overflow-hidden rounded-[18px] border border-line bg-surface shadow-card lg:grid-cols-2">
        {/* Photo panel (sheet): headline over the produce photo. */}
        <div className="relative hidden min-h-64 sm:block lg:min-h-[640px]">
          <Image
            src="/brand/hero-produce.svg"
            alt=""
            fill
            priority
            sizes="(max-width: 1024px) 100vw, 560px"
            className="object-cover"
          />
          <span
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent"
          />
          <div className="absolute inset-x-0 bottom-0 p-6 text-white sm:p-9">
            <p className="max-w-md text-[28px] font-bold leading-[1.2] tracking-tight sm:text-[34px]">
              {t('web.home.heroHeadline')}
            </p>
            <p className="mt-2 max-w-md text-[15px] leading-relaxed text-white/90">
              {t('web.home.heroBody')}
            </p>
          </div>
        </div>

        <div className="flex flex-col">
          <div className="flex flex-1 flex-col p-5 sm:p-10">
            <h1 className="text-[28px] font-bold tracking-tight text-ink sm:text-[32px]">
              {mode === 'login' ? t('web.auth.loginTitle') : t('web.auth.registerTitle')}
            </h1>
            <p className="mt-2 text-[15px] text-ink-muted">{t('web.auth.subtitle')}</p>
            <AuthForm mode={mode} next={next} />
            <p className="mt-auto pt-10 text-sm text-ink-muted">
              <Link
                href={localePath(locale, '/terms')}
                className="font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t('web.legal.terms.title')}
              </Link>
              {' & '}
              <Link
                href={localePath(locale, '/privacy')}
                className="font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t('web.legal.privacy.title')}
              </Link>
              {' · '}
              <Link
                href={localePath(locale, '/help')}
                className="font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t('web.nav.help')}
              </Link>
            </p>
          </div>
          <p className="flex items-center justify-center gap-2 bg-brand-50 px-6 py-4 text-center text-sm font-medium text-ink">
            <ShieldIcon className="h-5 w-5 shrink-0 text-brand-600" />
            {t('web.home.trustCod')}
            {' · '}
            {t('web.home.trustSameDay')}
          </p>
        </div>
      </div>
    </div>
  );
}
