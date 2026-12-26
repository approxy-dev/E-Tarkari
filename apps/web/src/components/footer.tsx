import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { LEGAL_ROUTES } from '../lib/legal';
import { FooterSupportPhone } from './footer-support';

const linkClass =
  'inline-flex min-h-11 items-center text-white/85 hover:text-white hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime';

/**
 * Site footer (design sheets, exact pass): one slim deep-green bar —
 * "E-Tarkari — From Farm to Your Door" left, shop/help/legal links
 * right — over a quiet second line with coverage, payment honesty
 * (COD live; eSewa/Khalti marked coming soon, never implied live),
 * support phone when published, and rights. Bottom padding clears
 * the mobile tab bar.
 */
export function Footer({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const year = new Date().getFullYear();

  return (
    <footer className="bg-brand-deep pb-20 text-sm text-white/85 md:pb-0">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-8 gap-y-1 px-4 py-3 sm:px-5">
        <p className="flex items-center gap-2.5">
          <Image
            src="/brand/logo-pin.svg"
            alt={t('web.brand.logoAlt')}
            width={183}
            height={233}
            className="h-8 w-8 rounded-lg bg-white object-contain p-0.5"
          />
          <span className="font-semibold text-white">
            {t('common.appName')}
            {' — '}
            {t('web.brand.tagline')}
          </span>
        </p>
        <nav aria-label={t('web.footer.shopTitle')} className="flex flex-wrap items-center gap-x-6">
          <Link href={localePath(locale, '/catalog')} className={linkClass}>
            {t('web.nav.categories')}
          </Link>
          <Link href={`${localePath(locale, '/catalog')}?flash=1`} className={linkClass}>
            {t('web.nav.flashDeals')}
          </Link>
          <Link href={localePath(locale, '/stores')} className={linkClass}>
            {t('web.nav.stores')}
          </Link>
          <Link href={localePath(locale, '/orders')} className={linkClass}>
            {t('web.nav.trackOrder')}
          </Link>
          <Link href={localePath(locale, '/help')} className={linkClass}>
            {t('web.nav.help')}
          </Link>
          {LEGAL_ROUTES.map((entry) => (
            <Link key={entry.document} href={localePath(locale, entry.route)} className={linkClass}>
              {t(`web.legal.${entry.document}.title`)}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 text-[13px] text-white/70 sm:px-5">
          <p>
            {t('web.footer.aboutBody')} {t('web.footer.tagline')}
          </p>
          <p className="flex flex-wrap items-center gap-x-4">
            <span>
              {t('order.cod')}
              {' · '}
              <span className="opacity-70">
                {t('order.esewa')} / {t('order.khalti')} — {t('web.checkout.comingSoon')}
              </span>
            </span>
            <FooterSupportPhone locale={locale} />
            <span>{t('web.footer.locationLine')}</span>
            <span>{t('web.footer.rights', { year, appName: t('common.appName') })}</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
