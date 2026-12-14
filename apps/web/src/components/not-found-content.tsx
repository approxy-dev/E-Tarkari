import Link from 'next/link';
import { localePath, translatorFor, type Locale } from '../lib/i18n';

/** Localised 404 body, shared by the not-found boundary and middleware's rewrite target. */
export function NotFoundContent({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <h1 className="text-3xl font-bold tracking-tight">{t('web.notFound.title')}</h1>
      <p className="mt-3 text-neutral-600">{t('web.notFound.description')}</p>
      <p className="mt-6">
        <Link
          href={localePath(locale, '/')}
          className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.notFound.home')}
        </Link>
      </p>
    </div>
  );
}
