import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localizeDigits } from '@etarkari/shared/i18n';
import { apiBaseUrl } from '../../lib/api';
import { formatDistanceValue, resolveImageUrl } from '../../lib/discovery';
import { localePath, parseLocale, translatorFor } from '../../lib/i18n';
import { earliestDealEnd } from '../../lib/redesign';
import { pageMetadata } from '../../lib/seo';
import { fetchHomeFeed } from '../../lib/server-discovery';
import { SectionError } from '../../components/discovery-states';
import { FeedProductCard } from '../../components/feed-product-card';
import { FlashCountdown } from '../../components/flash-countdown';
import { LeafIcon, ShieldIcon, StoreIcon, TruckIcon } from '../../components/icons';

/**
 * Home (Boss design sheets 2026-12-23): hero split (dark-green copy
 * left, live banner photo right) with a flash-deal card rail,
 * horizontal category tiles, flash deals beside a stores-near rail,
 * trust strip, just-for-you grid. Every number is feed data: the
 * rail's discount is the largest live deal, the countdown the
 * earliest real end; no invented thresholds or counts.
 * Server-rendered (dynamic: deal windows/stock are minute-live);
 * failure renders an in-place error, never a 500.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  return pageMetadata({ locale, route: '/' });
}

const sectionTitleClass = 'text-[21px] font-extrabold tracking-tight text-ink sm:text-2xl';
const seeAllClass =
  'inline-flex min-h-11 shrink-0 items-center py-2 text-sm font-bold text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const feed = await fetchHomeFeed(locale);

  if (!feed.ok) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10">
        <h1 className="sr-only">{t('web.meta.title')}</h1>
        <SectionError title={t('web.home.feedError')} error={feed.error} />
      </div>
    );
  }

  const { banners, flashDeals, categories, justForYou, nearbyStores } = feed.data;
  const heroBanner = banners.find((banner) => banner.placement === 'home_top') ?? banners[0];
  const heroImage =
    heroBanner !== undefined ? resolveImageUrl(heroBanner.imageUrl, apiBaseUrl()) : null;
  const dealEnd = earliestDealEnd(flashDeals, Date.now());
  const maxDiscount =
    flashDeals.length > 0 ? Math.max(...flashDeals.map((deal) => deal.discountPct)) : null;
  const trust = [
    { Icon: TruckIcon, label: t('web.home.trustSameDay') },
    { Icon: LeafIcon, label: t('web.home.trustFresh') },
    { Icon: ShieldIcon, label: t('web.home.trustCod') },
    { Icon: StoreIcon, label: t('web.home.trustStores') },
  ];

  const storesRail = nearbyStores.length > 0 && (
    <section aria-labelledby="home-stores" className="min-w-0">
      <div className="flex items-end justify-between gap-3">
        <h2 id="home-stores" className={sectionTitleClass}>
          {t('web.home.storesNearYou')}
        </h2>
        <Link href={localePath(locale, '/stores')} className={seeAllClass}>
          {t('web.home.allStores')}
          {' →'}
        </Link>
      </div>
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface px-4 shadow-card">
        {nearbyStores.slice(0, 4).map((store) => {
          const name = locale === 'ne' ? store.nameNe : store.nameEn;
          const address =
            locale === 'ne' && store.addressTextNe !== null
              ? store.addressTextNe
              : store.addressText;
          const logoUrl = resolveImageUrl(store.logoUrl, apiBaseUrl());
          return (
            <li key={store.id} className="flex min-w-0 items-center gap-3.5 py-3.5">
              <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-brand-50">
                {logoUrl !== null ? (
                  <Image src={logoUrl} alt="" fill sizes="56px" className="object-cover" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center text-xl font-extrabold text-brand-800"
                  >
                    {name.charAt(0)}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold text-ink">{name}</span>
                <span className="block truncate text-sm text-ink-muted">{address}</span>
                <span className="mt-0.5 block text-sm text-ink-muted">
                  {store.ratingCount > 0 ? (
                    <span aria-hidden="true" className="font-bold text-accent-700">
                      {'★ '}
                      {localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne')}
                    </span>
                  ) : (
                    <span>{t('web.stores.noRatings')}</span>
                  )}
                  {store.distanceM !== null
                    ? ` · ${formatDistanceValue(store.distanceM, locale, t)}`
                    : ''}
                  {' · '}
                  {store.isOpen ? t('web.stores.openNow') : t('web.stores.closedNow')}
                </span>
              </span>
              <Link
                href={localePath(locale, `/stores/${store.slug}`)}
                aria-label={`${t('web.home.visitStore')}: ${name}`}
                className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-brand-200 bg-brand-50 px-3.5 text-sm font-bold text-brand-800 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t('web.home.visitStore')}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="mx-auto max-w-7xl px-3 pb-14 sm:px-4">
      <h1 className="sr-only">{t('web.meta.title')}</h1>

      {/* Hero split + flash-deal card rail */}
      <section className="grid gap-3 pt-3 sm:gap-4 sm:pt-5 lg:grid-cols-[2.1fr_1fr]">
        <div className="relative grid overflow-hidden rounded-2xl bg-brand-deep text-white shadow-card sm:grid-cols-[1.15fr_1fr]">
          <div className="relative z-10 flex min-h-56 flex-col justify-center p-5 sm:min-h-72 sm:p-8">
            <span className="w-fit rounded-full bg-accent-100 px-3 py-1 text-xs font-bold text-accent-800">
              {t('web.home.heroBadge')}
            </span>
            <p className="mt-3 max-w-md text-[26px] font-extrabold leading-tight tracking-tight sm:text-4xl">
              {heroBanner !== undefined
                ? locale === 'ne'
                  ? heroBanner.titleNe
                  : heroBanner.titleEn
                : t('web.home.heroHeadline')}
            </p>
            <p className="mt-2 max-w-md text-[15px] leading-relaxed text-brand-50">
              {t('web.home.heroBody')}
            </p>
            <Link
              href={localePath(locale, '/catalog')}
              className="mt-5 inline-flex min-h-11 w-fit items-center rounded-lg bg-surface px-5 font-bold text-brand-800 shadow-sm hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
            >
              {t('web.home.shopFreshDeals')}
              {' →'}
            </Link>
          </div>
          <div className="relative hidden min-h-72 sm:block" aria-hidden="true">
            {heroImage !== null ? (
              <>
                <Image
                  src={heroImage}
                  alt=""
                  fill
                  priority
                  sizes="(max-width: 1024px) 50vw, 480px"
                  className="object-cover"
                />
                <span className="absolute inset-0 bg-gradient-to-r from-brand-deep via-transparent to-transparent" />
              </>
            ) : (
              <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-brand-600 to-brand-deep">
                <Image
                  src="/brand/logo-mark.png"
                  alt=""
                  width={256}
                  height={256}
                  className="h-40 w-40 rounded-3xl bg-surface/95 object-contain p-4 opacity-95"
                />
              </span>
            )}
          </div>
          {heroImage !== null ? (
            <div className="relative h-40 sm:hidden" aria-hidden="true">
              <Image src={heroImage} alt="" fill sizes="100vw" className="object-cover" />
            </div>
          ) : null}
        </div>

        {maxDiscount !== null ? (
          <div className="flex flex-col rounded-2xl border border-accent-200 bg-accent-50 p-5 shadow-card sm:p-6">
            <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-accent-700">
              {t('web.home.flashDealsTitle')}
            </p>
            <p className="mt-2 text-[26px] font-extrabold leading-tight tracking-tight text-ink">
              {t('web.catalog.offerPercent', {
                percent: localizeDigits(String(maxDiscount), locale === 'ne'),
              })}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
              {t('web.home.promoTileBody')}
            </p>
            {dealEnd !== null ? (
              <p className="mt-3">
                <FlashCountdown endsAt={dealEnd} />
              </p>
            ) : null}
            <Link
              href={`${localePath(locale, '/catalog')}?flash=1`}
              className="mt-auto inline-flex min-h-11 w-fit items-center rounded-lg bg-brand-600 px-5 font-bold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 max-lg:mt-5"
            >
              {t('web.home.shopAllDeals')}
              {' →'}
            </Link>
          </div>
        ) : (
          <div className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
            <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-800">
              {t('web.home.storesNearYou')}
            </p>
            <p className="mt-2 text-[26px] font-extrabold leading-tight tracking-tight text-ink">
              {t('web.home.freeDeliveryTile')}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
              {t('web.home.freeDeliveryTileBody')}
            </p>
            <Link
              href={localePath(locale, '/stores')}
              className="mt-auto inline-flex min-h-11 w-fit items-center rounded-lg bg-brand-600 px-5 font-bold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 max-lg:mt-5"
            >
              {t('web.home.shopNow')}
              {' →'}
            </Link>
          </div>
        )}
      </section>

      {/* Categories: horizontal tiles (image, name, other-language name) */}
      {categories.length > 0 ? (
        <section aria-labelledby="home-categories" className="mt-10">
          <div className="flex items-end justify-between gap-3">
            <h2 id="home-categories" className={sectionTitleClass}>
              {t('web.home.shopByCategory')}
            </h2>
            <Link href={localePath(locale, '/catalog')} className={seeAllClass}>
              {t('web.home.seeAll')}
              {' →'}
            </Link>
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            {categories.slice(0, 8).map((category) => {
              const name = locale === 'ne' ? category.nameNe : category.nameEn;
              const other = locale === 'ne' ? category.nameEn : category.nameNe;
              const imageUrl = resolveImageUrl(category.imageUrl, apiBaseUrl());
              return (
                <li key={category.id}>
                  <Link
                    href={`${localePath(locale, '/catalog')}?category=${category.id}`}
                    className="flex min-h-11 items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card transition hover:border-brand-200 hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >
                    <span className="relative block h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-brand-50">
                      {imageUrl !== null ? (
                        <Image src={imageUrl} alt="" fill sizes="56px" className="object-cover" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-full w-full items-center justify-center text-2xl font-extrabold text-brand-800"
                        >
                          {name.charAt(0)}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-bold leading-tight text-ink">
                        {name}
                      </span>
                      {other !== name ? (
                        <span className="mt-0.5 block truncate text-[13px] leading-tight text-ink-muted">
                          {other}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Flash deals + stores-near rail */}
      {flashDeals.length > 0 || nearbyStores.length > 0 ? (
        <div
          className={`mt-10 grid items-start gap-8 ${flashDeals.length > 0 && nearbyStores.length > 0 ? 'xl:grid-cols-[minmax(0,1fr)_360px]' : ''}`}
        >
          {flashDeals.length > 0 ? (
            <section aria-labelledby="home-flash" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <h2 id="home-flash" className={sectionTitleClass}>
                    {t('web.home.flashDealsTitle')}
                  </h2>
                  {dealEnd !== null ? <FlashCountdown endsAt={dealEnd} /> : null}
                </div>
                <Link href={`${localePath(locale, '/catalog')}?flash=1`} className={seeAllClass}>
                  {t('web.home.shopAllDeals')}
                  {' →'}
                </Link>
              </div>
              <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3">
                {flashDeals.slice(0, 6).map((deal) => (
                  <li key={deal.dealId} className="flex">
                    <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card [&>article]:h-full [&>article]:w-full [&>article]:rounded-b-none [&>article]:border-0 [&>article]:shadow-none">
                      <FeedProductCard product={deal} deal={deal} />
                      {deal.stockRemaining !== null ? (
                        <p className="px-3 pb-3 pt-1 text-xs font-semibold text-accent-700">
                          {deal.stockRemaining <= 0
                            ? t('web.home.soldOut')
                            : t('web.home.stockLeft', {
                                count: localizeDigits(String(deal.stockRemaining), locale === 'ne'),
                              })}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {storesRail}
        </div>
      ) : null}

      {/* Trust strip */}
      <section
        aria-label={t('web.home.trustFresh')}
        className="mt-10 rounded-2xl border border-line bg-brand-50/60 px-4 py-2"
      >
        <ul className="grid grid-cols-1 gap-x-4 min-[480px]:grid-cols-2 lg:grid-cols-4">
          {trust.map(({ Icon, label }, index) => (
            <li
              key={label}
              className={`flex min-h-11 items-center gap-2.5 py-1.5 text-sm font-semibold text-ink ${index > 0 ? 'lg:border-l lg:border-line lg:pl-4' : ''}`}
            >
              <Icon className="h-5 w-5 shrink-0 text-brand-600" />
              <span className="leading-snug">{label}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Just for you */}
      {justForYou.length > 0 ? (
        <section aria-labelledby="home-just-for-you" className="mt-10">
          <div className="flex items-end justify-between gap-3">
            <h2 id="home-just-for-you" className={sectionTitleClass}>
              {t('web.home.justForYou')}
            </h2>
            <Link href={localePath(locale, '/catalog')} className={seeAllClass}>
              {t('web.home.seeAll')}
              {' →'}
            </Link>
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 xl:grid-cols-6">
            {justForYou.slice(0, 12).map((product) => (
              <li key={`${product.storeId}-${product.variantId}`} className="flex">
                <div className="w-full [&>article]:h-full [&>article]:w-full">
                  <FeedProductCard product={product} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
