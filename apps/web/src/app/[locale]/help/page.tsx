import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localizeDigits } from '@etarkari/shared/i18n';
import { localePath, parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';
import { fetchAppConfig } from '../../../lib/server-discovery';

/**
 * Help (roadmap §10 page inventory; built in T8.08 — the footer linked
 * here since T8.01 and the route 404'd until now). Static copy from the
 * dictionaries plus the published support number from `GET /app/config`
 * when one is configured; an API failure hides the number, never the
 * page.
 */
export const dynamic = 'force-dynamic';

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
    route: '/help',
    title: t('web.help.title'),
    description: t('web.help.description'),
  });
}

export default async function HelpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const config = await fetchAppConfig(locale);
  const supportPhone = config.ok ? config.data.supportPhone : '';
  const sections = [
    { title: t('web.help.orderingTitle'), body: t('web.help.orderingBody') },
    { title: t('web.help.paymentTitle'), body: t('web.help.paymentBody') },
    { title: t('web.help.returnsTitle'), body: t('web.help.returnsBody') },
    { title: t('web.help.supportTitle'), body: t('web.help.supportBody') },
  ];

  return (
    <div className="mx-auto max-w-3xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t('web.help.title')}
      </h1>
      <p className="mt-2 text-ink-muted">{t('web.help.description')}</p>
      {sections.map((section) => (
        <section key={section.title} className="mt-8">
          <h2 className="text-xl font-semibold tracking-tight">{section.title}</h2>
          <p className="mt-2 text-ink-muted">{section.body}</p>
        </section>
      ))}
      {supportPhone !== '' ? (
        <p className="mt-8">
          <a
            href={`tel:${supportPhone}`}
            className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.help.supportPhone', {
              phone: localizeDigits(supportPhone, locale === 'ne'),
            })}
          </a>
        </p>
      ) : null}
      <p className="mt-8">
        <Link
          href={localePath(locale, '/stores')}
          className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.stores.browseAllStores')}
        </Link>
      </p>
    </div>
  );
}
