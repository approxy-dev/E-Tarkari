import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SectionError } from '../../../../components/discovery-states';
import { OfferBadge, offerTerms } from '../../../../components/offer-badge';
import { isUuidSegment, localizedName, localizedNullable } from '../../../../lib/catalog';
import { localePath, parseLocale, translatorFor } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';
import { fetchOffer } from '../../../../lib/server-catalog';

/**
 * Public offer page (T8.04): the landing for banner `offer`
 * targets, resolved through `GET /offers/{id}`. A store offer
 * sends the shopper to that store with the offer highlighted
 * (`?offer=`); a platform offer sends them to the store list,
 * since it applies everywhere. The code (or auto-applied note)
 * and terms are spelled out; eligibility remains a checkout
 * quote verdict, so nothing here promises the discount.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; offerId: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, offerId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(offerId)) return {};
  const t = translatorFor(locale);
  const offer = await fetchOffer(locale, offerId);
  if (!offer.ok) {
    return pageMetadata({ locale, route: `/offers/${offerId}`, title: t('web.offer.title') });
  }
  const title = localizedName(offer.data.titleEn, offer.data.titleNe, locale);
  const description = localizedNullable(offer.data.descriptionEn, offer.data.descriptionNe, locale);
  return pageMetadata({
    locale,
    route: `/offers/${offerId}`,
    title,
    description:
      description === ''
        ? t('web.meta.offerDescription', { offer: title, app: t('common.appName') })
        : description,
  });
}

export default async function OfferPage({
  params,
}: {
  params: Promise<{ locale: string; offerId: string }>;
}) {
  const { locale: rawLocale, offerId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(offerId)) notFound();
  const t = translatorFor(locale);

  const result = await fetchOffer(locale, offerId);
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <SectionError title={t('web.offer.errorTitle')} error={result.error} />
      </div>
    );
  }
  const offer = result.data;
  const title = localizedName(offer.titleEn, offer.titleNe, locale);
  const description = localizedNullable(offer.descriptionEn, offer.descriptionNe, locale);
  const shopHref =
    offer.store !== null
      ? `${localePath(locale, `/stores/${offer.store.slug}`)}?offer=${offer.id}`
      : localePath(locale, '/stores');

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm font-medium uppercase tracking-wide text-ink-muted">
        {t('web.offer.title')}
      </p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-brand-900">{title}</h1>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-ink-muted">
        <span>
          {offer.store !== null
            ? t('web.offer.atStore', {
                store: localizedName(offer.store.nameEn, offer.store.nameNe, locale),
              })
            : t('web.offer.platform')}
        </span>
        <OfferBadge offer={offer} locale={locale} />
      </p>
      {description !== '' ? (
        <p className="mt-4 whitespace-pre-line text-ink-muted">{description}</p>
      ) : null}

      <section
        aria-labelledby="offer-terms"
        className="mt-8 rounded-xl border border-accent-200 bg-accent-50 p-5 shadow-card"
      >
        <h2 id="offer-terms" className="font-semibold text-ink">
          {t('web.offer.termsTitle')}
        </h2>
        {offer.code !== null ? (
          <p className="mt-3">
            <span className="text-sm text-ink-muted">{t('web.offer.codeLabel')}</span>{' '}
            <code className="rounded bg-surface px-2 py-1 font-mono font-bold text-ink">
              {offer.code}
            </code>
          </p>
        ) : null}
        <p className="mt-2 text-sm text-ink-muted">
          {offer.code !== null ? t('web.offer.copyHint') : t('web.offer.autoHint')}
        </p>
        <p className="mt-2 text-sm text-ink-muted">{offerTerms(offer, locale, t).join(' · ')}</p>
      </section>

      <p className="mt-8">
        <Link
          href={shopHref}
          className="inline-block rounded-lg bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {offer.store !== null ? t('web.offer.shopNow') : t('web.offer.browseStores')}
        </Link>
      </p>
    </div>
  );
}
