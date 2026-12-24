import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';
import { LEGAL_ROUTES } from '../lib/legal';
import { FooterSupportPhone } from './footer-support';

const linkClass =
  'inline-flex min-h-11 items-center py-1.5 text-brand-100 hover:text-white hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime';

/**
 * Site footer (design sheets 2026-12-23): deep-green columns — brand +
 * Kathmandu coverage, Shop, Customer Care (help/legal/support),
 * Payment. Bottom padding clears the mobile tab bar.
 */
export function Footer({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const year = new Date().getFullYear();

  return (
    <footer className="bg-brand-deep pb-20 text-sm text-brand-100 md:pb-0">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface p-1">
              <Image
                src="/brand/logo-mark.png"
                alt={t('web.brand.logoAlt')}
                width={256}
                height={256}
                className="h-full w-full object-contain"
              />
            </span>
            <span className="font-display text-xl font-extrabold tracking-tight text-white">
              {t('common.appName')}
            </span>
          </div>
          <p className="mt-3 max-w-sm leading-relaxed">{t('web.footer.aboutBody')}</p>
          <p className="mt-2">{t('web.footer.tagline')}</p>
        </div>

        <nav aria-label={t('web.footer.shopTitle')}>
          <h2 className="text-base font-bold text-white">{t('web.footer.shopTitle')}</h2>
          <ul className="mt-2 flex flex-col items-start">
            <li>
              <Link href={localePath(locale, '/catalog')} className={linkClass}>
                {t('web.nav.categories')}
              </Link>
            </li>
            <li>
              <Link href={`${localePath(locale, '/catalog')}?flash=1`} className={linkClass}>
                {t('web.nav.flashDeals')}
              </Link>
            </li>
            <li>
              <Link href={localePath(locale, '/stores')} className={linkClass}>
                {t('web.nav.stores')}
              </Link>
            </li>
            <li>
              <Link href={`${localePath(locale, '/catalog')}?offer=1`} className={linkClass}>
                {t('web.nav.offers')}
              </Link>
            </li>
          </ul>
        </nav>

        <nav aria-label={t('web.footer.careTitle')}>
          <h2 className="text-base font-bold text-white">{t('web.footer.careTitle')}</h2>
          <ul className="mt-2 flex flex-col items-start">
            <li>
              <Link href={localePath(locale, '/orders')} className={linkClass}>
                {t('web.nav.trackOrder')}
              </Link>
            </li>
            <li>
              <Link href={localePath(locale, '/help')} className={linkClass}>
                {t('web.nav.help')}
              </Link>
            </li>
            {LEGAL_ROUTES.map((entry) => (
              <li key={entry.document}>
                <Link href={localePath(locale, entry.route)} className={linkClass}>
                  {t(`web.legal.${entry.document}.title`)}
                </Link>
              </li>
            ))}
            <li>
              <FooterSupportPhone locale={locale} />
            </li>
          </ul>
        </nav>

        <div>
          <h2 className="text-base font-bold text-white">{t('web.footer.paymentTitle')}</h2>
          <ul className="mt-2 space-y-1">
            <li className="flex min-h-11 items-center">{t('order.cod')}</li>
            <li className="flex min-h-11 items-center">{t('order.wallet')}</li>
            {(['order.esewa', 'order.khalti'] as const).map((key) => (
              <li key={key} className="flex min-h-11 items-center gap-2 opacity-60">
                {t(key)}
                <span className="rounded-full border border-white/30 px-2 py-0.5 text-xs font-semibold">
                  {t('web.checkout.comingSoon')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="border-t border-white/15">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[13px]">
          <p>{t('web.footer.rights', { year, appName: t('common.appName') })}</p>
          <p>{t('web.footer.locationLine')}</p>
        </div>
      </div>
    </footer>
  );
}
