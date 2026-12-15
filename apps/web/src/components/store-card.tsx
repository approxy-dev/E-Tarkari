import Image from 'next/image';
import Link from 'next/link';
import { apiBaseUrl } from '../lib/api';
import { resolveImageUrl, storeCardMeta, type PublicStore } from '../lib/discovery';
import { localePath, translatorFor, type Locale } from '../lib/i18n';

/**
 * One store in a discovery grid (redesign Phase C, w7): cover band
 * with the free-delivery offer badge, logo tile, bilingual name,
 * address, rating · distance · fee · minimum, Visit Store affordance.
 * Wording/formatting stays in `storeCardMeta` (unit-tested); this is
 * layout only, hook-free so SSR and client lists share it. The whole
 * card is one stretched link — exactly one tab stop per store.
 * Closed/unserviceable stores are muted but never hidden.
 */
export function StoreCard({
  store,
  locale,
  hasPin,
}: {
  store: PublicStore;
  locale: Locale;
  hasPin: boolean;
}) {
  const t = translatorFor(locale);
  const meta = storeCardMeta(store, locale, t, hasPin);
  const logoUrl = resolveImageUrl(store.logoUrl, apiBaseUrl());
  const bannerUrl = resolveImageUrl(store.bannerUrl, apiBaseUrl());
  const muted = !meta.open || store.serviceable === false;
  const place = [store.addressText, store.municipality, store.district]
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(', ');

  return (
    <article
      className={`relative flex w-full min-w-0 max-w-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition hover:shadow-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
        muted ? 'opacity-90' : ''
      }`}
    >
      <div
        aria-hidden="true"
        className={`relative h-24 bg-gradient-to-r from-brand-deep via-brand-600 to-brand-500 sm:h-28 ${
          muted ? 'grayscale' : ''
        }`}
      >
        {bannerUrl !== null ? (
          <Image
            src={bannerUrl}
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, 600px"
            className="object-cover"
          />
        ) : null}
        {meta.freeAboveLabel !== null ? (
          <span className="absolute bottom-2.5 left-3 rounded-full bg-accent-700 px-2.5 py-1 text-xs font-bold text-white">
            {meta.freeAboveLabel}
          </span>
        ) : null}
        <span
          className={`absolute right-3 top-2.5 rounded-full px-2.5 py-1 text-xs font-bold ${
            meta.open ? 'bg-brand-50 text-brand-900' : 'bg-neutral-200 text-neutral-800'
          }`}
        >
          {meta.statusLabel}
        </span>
      </div>

      <div className="flex flex-1 items-start gap-3 p-4">
        <span
          aria-hidden="true"
          className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-brand-50"
        >
          {logoUrl !== null ? (
            <Image src={logoUrl} alt="" fill sizes="48px" className="object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-lg font-extrabold text-brand-800">
              {meta.name.charAt(0)}
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-extrabold text-ink">
            <Link
              href={localePath(locale, `/stores/${store.slug}`)}
              className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-700 focus-visible:after:ring-offset-2"
            >
              {meta.name}
            </Link>
          </h3>
          {place !== '' ? (
            <p className="truncate text-sm text-ink-muted" title={place}>
              {place}
            </p>
          ) : null}
          <p className="mt-1 text-sm text-ink-muted">
            <span aria-hidden="true" className="font-bold text-accent-700">
              ★{' '}
            </span>
            {meta.ratingShort !== null ? (
              <>
                <span aria-hidden="true">{meta.ratingShort}</span>
                <span className="sr-only">{meta.ratingLabel}</span>
              </>
            ) : (
              meta.ratingLabel
            )}
            {meta.distanceLabel !== null ? (
              <>
                <span aria-hidden="true"> · </span>
                {meta.distanceLabel}
              </>
            ) : null}
            {meta.minOrderLabel !== null ? (
              <>
                <span aria-hidden="true"> · </span>
                {meta.minOrderLabel}
              </>
            ) : null}
          </p>
          {meta.feeLabel !== null ? (
            <p className="mt-0.5 text-sm font-semibold text-ink">{meta.feeLabel}</p>
          ) : null}
          {meta.verdict !== null ? (
            <p
              className={`mt-1 text-sm font-medium ${
                store.serviceable === true ? 'text-brand-800' : 'text-danger-700'
              }`}
            >
              {meta.verdict}
            </p>
          ) : null}
        </div>
        <span
          aria-hidden="true"
          className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-brand-200 bg-brand-50 px-3.5 text-sm font-bold text-brand-800"
        >
          {t('web.home.visitStore')}
        </span>
      </div>
    </article>
  );
}

/** Loading placeholder with the card's footprint, so the grid does not jump. */
export function StoreCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="w-full max-w-full animate-pulse overflow-hidden rounded-2xl border border-line bg-surface motion-reduce:animate-none"
    >
      <div className="h-24 bg-neutral-200 sm:h-28" />
      <div className="flex gap-3 p-4">
        <div className="h-12 w-12 shrink-0 rounded-xl bg-neutral-200" />
        <div className="flex-1 space-y-2 py-1">
          <div className="h-4 w-2/3 rounded bg-neutral-200" />
          <div className="h-3 w-1/3 rounded bg-neutral-200" />
          <div className="h-3 w-1/2 rounded bg-neutral-200" />
        </div>
      </div>
    </div>
  );
}

export function StoreGridSkeleton({ count }: { count: number }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Array.from({ length: count }, (_, index) => (
        <StoreCardSkeleton key={index} />
      ))}
    </div>
  );
}
