import Image from 'next/image';
import Link from 'next/link';
import { apiBaseUrl } from '../lib/api';
import { resolveImageUrl, storeCardMeta, type PublicStore } from '../lib/discovery';
import { localePath, translatorFor, type Locale } from '../lib/i18n';

/**
 * One store in a discovery grid (T8.03): logo, bilingual name, open/closed
 * badge, the serviceability verdict in words, fee / min-order / distance /
 * rating. All wording and formatting decisions live in `storeCardMeta`
 * (unit-tested); this component is layout only, and hook-free so the
 * server-rendered first page and the client-refetched list share it.
 *
 * The whole card is one link (stretched over the card from the heading),
 * so there is exactly one tab stop per store and its accessible name is
 * the store name; the meta text remains readable in the accessibility
 * tree. Closed/unserviceable stores are muted but never hidden — the API
 * already sorted them after serviceable ones, and seeing why a store
 * cannot deliver beats wondering where it went.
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
  const muted = !meta.open || store.serviceable === false;
  const place = [store.municipality, store.district].filter(Boolean).join(', ');

  return (
    <article
      className={`relative flex w-full min-w-0 max-w-full gap-4 rounded-xl border border-line bg-surface p-4 shadow-card transition hover:shadow-card focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
        muted ? 'opacity-90' : ''
      }`}
    >
      <div
        aria-hidden="true"
        className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-brand-50"
      >
        {logoUrl !== null ? (
          <Image
            src={logoUrl}
            alt=""
            fill
            sizes="64px"
            className={`object-cover ${muted ? 'grayscale' : ''}`}
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-2xl font-bold text-brand-800">
            {meta.name.charAt(0)}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="text-base font-semibold leading-snug text-ink">
            <Link
              href={localePath(locale, `/stores/${store.slug}`)}
              className="inline-flex min-h-10 items-center after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
            >
              {meta.name}
            </Link>
          </h3>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
              meta.open ? 'bg-brand-100 text-brand-900' : 'bg-neutral-200 text-neutral-800'
            }`}
          >
            {meta.statusLabel}
          </span>
        </div>
        {place !== '' ? <p className="mt-0.5 truncate text-sm text-ink-muted">{place}</p> : null}
        <p className="mt-1 text-sm text-ink-muted">
          <span aria-hidden="true" className="text-accent-700">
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
        </p>
        <p className="mt-1 flex flex-wrap gap-x-2 text-sm font-medium text-ink">
          {meta.feeLabel !== null ? <span>{meta.feeLabel}</span> : null}
          {meta.feeLabel !== null ? <span aria-hidden="true">·</span> : null}
          <span>{meta.minOrderLabel}</span>
        </p>
        {meta.freeAboveLabel !== null ? (
          <p className="mt-0.5 text-sm text-brand-800">{meta.freeAboveLabel}</p>
        ) : null}
        {meta.verdict !== null ? (
          <p
            className={`mt-1 text-sm ${
              store.serviceable === true ? 'text-brand-800' : 'text-danger-700'
            }`}
          >
            {meta.verdict}
          </p>
        ) : null}
      </div>
    </article>
  );
}

/** Loading placeholder with the card's footprint, so the grid does not jump. */
export function StoreCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex w-full min-w-0 max-w-full animate-pulse gap-4 rounded-xl border border-line bg-surface p-4 motion-reduce:animate-none"
    >
      <div className="h-16 w-16 shrink-0 rounded-lg bg-neutral-200" />
      <div className="flex-1 space-y-2 py-1">
        <div className="h-4 w-2/3 rounded bg-neutral-200" />
        <div className="h-3 w-1/3 rounded bg-neutral-200" />
        <div className="h-3 w-1/2 rounded bg-neutral-200" />
      </div>
    </div>
  );
}

export function StoreGridSkeleton({ count }: { count: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <StoreCardSkeleton key={index} />
      ))}
    </div>
  );
}
