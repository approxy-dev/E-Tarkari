import Image from 'next/image';
import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';

/** Site footer (T8.01, brand §5.6): logo lockup + tagline, help link, payment methods, rights line. */
export function Footer({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-line bg-surface">
      <div aria-hidden="true" className="h-1 bg-brand-gradient" />
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-ink-muted">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Image
            src="/brand/logo-primary.png"
            alt={t('web.brand.logoAlt')}
            width={720}
            height={230}
            className="h-12 w-auto"
          />
          <p>{t('web.footer.tagline')}</p>
          <Link
            href={localePath(locale, '/help')}
            className="font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.nav.help')}
          </Link>
        </div>
        <p>
          <span className="font-medium text-ink">{t('web.footer.paymentLabel')}</span>
          {': '}
          {t('order.cod')}
          {' · '}
          {t('order.esewa')}
          {' · '}
          {t('order.khalti')}
          {' · '}
          {t('order.wallet')}
        </p>
        <p>{t('web.footer.rights', { year, appName: t('common.appName') })}</p>
      </div>
    </footer>
  );
}
