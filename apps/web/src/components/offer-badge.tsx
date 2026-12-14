import { localizeDigits } from '@etarkari/shared/i18n';
import {
  localizedName,
  localizedNullable,
  offerDiscountLabel,
  type OfferSummary,
  type PublicOffer,
} from '../lib/catalog';
import { formatCardMoney } from '../lib/discovery';
import { translatorFor, type Locale } from '../lib/i18n';

/**
 * Offer presentation (T8.04): the badge on a product card and the
 * fuller card in the store offers strip / product offers list.
 * Offers are summarized by the API, never applied client-side —
 * the badge says the discount and how it is claimed (code vs
 * auto-applied), and eligibility stays a checkout-quote verdict.
 * Hook-free so SSR and client islands share it.
 */

export function OfferBadge({ offer, locale }: { offer: OfferSummary; locale: Locale }) {
  const t = translatorFor(locale);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 rounded-full bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-700">
      <span>{offerDiscountLabel(offer, locale, t)}</span>
      {offer.code !== null ? (
        <span className="font-medium">{t('web.catalog.offerCode', { code: offer.code })}</span>
      ) : null}
    </span>
  );
}

export function offerTerms(
  offer: OfferSummary,
  locale: Locale,
  t: ReturnType<typeof translatorFor>,
): string[] {
  const terms: string[] = [];
  terms.push(
    offer.code !== null
      ? t('web.catalog.offerCode', { code: offer.code })
      : t('web.catalog.offerAuto'),
  );
  if (offer.minOrderAmount !== '0.00' && Number(offer.minOrderAmount) > 0) {
    terms.push(
      t('web.catalog.offerMinOrder', { amount: formatCardMoney(offer.minOrderAmount, locale) }),
    );
  }
  if (offer.firstOrderOnly) terms.push(t('web.catalog.offerFirstOrder'));
  if (offer.maxDiscountAmount !== null) {
    terms.push(
      t('web.offer.maxDiscount', { amount: formatCardMoney(offer.maxDiscountAmount, locale) }),
    );
  }
  const ends = new Date(offer.endsAt);
  if (!Number.isNaN(ends.getTime())) {
    const formatted = new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(ends);
    terms.push(t('web.catalog.offerEnds', { date: localizeDigits(formatted, locale === 'ne') }));
  }
  return terms;
}

export function OfferCard({ offer, locale }: { offer: PublicOffer; locale: Locale }) {
  const t = translatorFor(locale);
  const description = localizedNullable(offer.descriptionEn, offer.descriptionNe, locale);
  return (
    <article className="rounded-xl border border-accent-200 bg-accent-50 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-ink">
          {localizedName(offer.titleEn, offer.titleNe, locale)}
        </h3>
        <OfferBadge offer={offer} locale={locale} />
      </div>
      {description !== '' ? <p className="mt-1 text-sm text-ink-muted">{description}</p> : null}
      <p className="mt-2 text-sm text-ink-muted">{offerTerms(offer, locale, t).join(' · ')}</p>
    </article>
  );
}
