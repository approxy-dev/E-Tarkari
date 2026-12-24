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

const sectionTitleClass = 'text-[22px] font-bold tracking-tight text-ink';
const seeAllClass =
  'inline-flex min-h-11 shrink-0 items-center py-2 text-sm font-bold text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const feed = await fetchHomeFeed(locale);

  if (!feed.ok) {
    return (
      <div className="mx-auto max-w-[1240px] px-4 py-10">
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
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface px-4 shadow-card">
        {nearbyStores.slice(0, 3).map((store) => {
          const name = locale === 'ne' ? store.nameNe : store.nameEn;
          const address =
            locale === 'ne' && store.addressTextNe !== null
              ? store.addressTextNe
              : store.addressText;
          const logoUrl = resolveImageUrl(store.bannerUrl ?? store.logoUrl, apiBaseUrl());
          return (
            <li key={store.id}>
              <Link
                href={localePath(locale, `/stores/${store.slug}`)}
                aria-label={`${t('web.home.visitStore')}: ${name}`}
                className="flex min-w-0 items-center gap-3.5 rounded-lg py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-brand-50">
                  {logoUrl !== null ? (
                    <Image src={logoUrl} alt="" fill sizes="56px" className="object-cover" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex h-full w-full items-center justify-center text-xl font-bold text-brand-800"
                    >
                      {name.charAt(0)}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{name}</span>
                  <span className="block truncate text-sm text-ink-muted">
                    {address}
                    {store.distanceM !== null
                      ? ` · ${formatDistanceValue(store.distanceM, locale, t)}`
                      : ''}
                    {store.ratingCount > 0 ? (
                      <span aria-hidden="true">
                        {' · '}
                        {localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne')}
                        <span className="text-[#f59e0b]">{' ★'}</span>
                      </span>
                    ) : null}
                  </span>
                  <span className="block text-sm text-ink-muted">
                    {store.isOpen ? t('web.stores.openNow') : t('web.stores.closedNow')}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-12 sm:px-5">
      <h1 className="sr-only">{t('web.meta.title')}</h1>

      {/* Hero split + flash-deal card rail */}
      <section className="grid gap-4 pt-6 lg:grid-cols-[2.2fr_1fr]">
        <div className="relative grid overflow-hidden rounded-2xl bg-brand-deep text-white sm:grid-cols-[1.05fr_1fr]">
          <div className="relative z-10 flex min-h-56 flex-col justify-center p-6 sm:min-h-[300px] sm:p-9">
            <p className="max-w-md text-[30px] font-bold leading-[1.15] tracking-tight sm:text-[38px]">
              {heroBanner !== undefined
                ? locale === 'ne'
                  ? heroBanner.titleNe
                  : heroBanner.titleEn
                : t('web.home.heroHeadline')}
            </p>
            <p className="mt-3 max-w-md text-[15px] leading-relaxed text-white/85">
              {t('web.home.heroBody')}
            </p>
            <Link
              href={localePath(locale, '/catalog')}
              className="mt-6 inline-flex h-11 w-fit items-center rounded-lg bg-surface px-5 font-semibold text-brand-deep hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
            >
              {t('web.home.shopFreshDeals')}
              {' →'}
            </Link>
          </div>
          <div className="relative hidden min-h-[300px] sm:block" aria-hidden="true">
            <Image
              src={heroImage ?? '/brand/hero-produce.webp'}
              alt=""
              fill
              priority
              sizes="(max-width: 1024px) 50vw, 480px"
              className="object-cover"
            />
            <span className="absolute inset-0 bg-gradient-to-r from-brand-deep via-brand-deep/20 to-transparent" />
          </div>
          <div className="relative h-40 sm:hidden" aria-hidden="true">
            <Image
              src={heroImage ?? '/brand/hero-produce.webp'}
              alt=""
              fill
              sizes="100vw"
              className="object-cover"
            />
          </div>
        </div>

        {maxDiscount !== null ? (
          <Link
            href={`${localePath(locale, '/catalog')}?flash=1`}
            aria-label={t('web.home.shopAllDeals')}
            className="group relative flex min-h-[220px] flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#f6c453] via-[#f9d976] to-[#fceabb] p-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 lg:min-h-0"
          >
            <Image
              src="/brand/flash-cauliflower.webp"
              alt=""
              width={800}
              height={800}
              className="pointer-events-none absolute -right-14 bottom-0 h-[72%] w-auto object-contain mix-blend-multiply"
            />
            <p className="relative text-xs font-semibold uppercase tracking-[0.14em] text-ink/70">
              {t('web.home.flashDealsTitle')}
            </p>
            <p className="relative mt-2 max-w-[62%] text-[28px] font-bold leading-[1.15] tracking-tight text-ink">
              {t('web.catalog.offerPercent', {
                percent: localizeDigits(String(maxDiscount), locale === 'ne'),
              })}
              <span className="block">{t('web.catalog.pageTitle')}</span>
            </p>
            {dealEnd !== null ? (
              <p className="relative mt-3">
                <FlashCountdown endsAt={dealEnd} pill />
              </p>
            ) : null}
            <p className="relative mt-auto max-w-[54%] pt-6 text-sm text-ink/75">
              {t('web.home.promoTileBody')}
            </p>
          </Link>
        ) : (
          <div className="relative flex min-h-[220px] flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#f6c453] via-[#f9d976] to-[#fceabb] p-6 lg:min-h-0">
            <Image
              src="/brand/flash-cauliflower.webp"
              alt=""
              width={800}
              height={800}
              className="pointer-events-none absolute -right-10 bottom-0 h-[78%] w-auto object-contain mix-blend-multiply"
            />
            <p className="relative text-xs font-semibold uppercase tracking-[0.14em] text-ink/70">
              {t('web.home.storesNearYou')}
            </p>
            <p className="relative mt-2 max-w-[62%] text-[28px] font-bold leading-[1.15] tracking-tight text-ink">
              {t('web.home.freeDeliveryTile')}
            </p>
            <p className="relative mt-2 max-w-[62%] text-sm leading-relaxed text-ink/75">
              {t('web.home.freeDeliveryTileBody')}
            </p>
            <Link
              href={localePath(locale, '/stores')}
              className="relative mt-auto inline-flex h-11 w-fit items-center rounded-lg bg-brand-deep px-5 font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.home.shopNow')}
              {' →'}
            </Link>
          </div>
        )}
      </section>

      {/* Categories: horizontal tiles (image, name, other-language name) */}
      {categories.length > 0 ? (
        <section aria-labelledby="home-categories" className="mt-8">
          <div className="flex items-end justify-between gap-3">
            <h2 id="home-categories" className={sectionTitleClass}>
              {t('web.home.shopByCategory')}
            </h2>
            <Link href={localePath(locale, '/catalog')} className={seeAllClass}>
              {t('web.home.seeAll')}
              {' →'}
            </Link>
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {categories.slice(0, 6).map((category) => {
              const name = locale === 'ne' ? category.nameNe : category.nameEn;
              const other = locale === 'ne' ? category.nameEn : category.nameNe;
              const imageUrl = resolveImageUrl(category.imageUrl, apiBaseUrl());
              return (
                <li key={category.id}>
                  <Link
                    href={`${localePath(locale, '/catalog')}?category=${category.id}`}
                    className="flex h-[76px] items-center gap-2.5 rounded-xl border border-line bg-surface px-3 shadow-card transition hover:border-brand-200 hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >
                    <span className="relative block h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-brand-50">
                      {imageUrl !== null ? (
                        <Image src={imageUrl} alt="" fill sizes="56px" className="object-cover" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-full w-full items-center justify-center text-2xl font-bold text-brand-800"
                        >
                          {name.charAt(0)}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold leading-tight text-ink">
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
          className={`mt-8 grid items-start gap-6 ${flashDeals.length > 0 && nearbyStores.length > 0 ? 'xl:grid-cols-[minmax(0,1fr)_380px]' : ''}`}
        >
          {flashDeals.length > 0 ? (
            <section aria-labelledby="home-flash" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <h2 id="home-flash" className={sectionTitleClass}>
                  {t('web.home.flashDealsTitle')}
                </h2>
                <Link href={`${localePath(locale, '/catalog')}?flash=1`} className={seeAllClass}>
                  {t('web.home.shopAllDeals')}
                  {' →'}
                </Link>
              </div>
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {flashDeals.slice(0, 5).map((deal) => (
                  <li key={deal.dealId} className="flex">
                    <FeedProductCard product={deal} deal={deal} />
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
        className="-mx-4 mt-8 border-y border-line bg-[#eef3e6] px-4 py-1.5 sm:-mx-5 sm:px-5"
      >
        <ul className="grid grid-cols-1 gap-x-4 min-[480px]:grid-cols-2 lg:grid-cols-4">
          {trust.map(({ Icon, label }, index) => (
            <li
              key={label}
              className={`flex min-h-11 items-center justify-center gap-2.5 py-1.5 text-sm font-medium text-ink ${index > 0 ? 'lg:border-l lg:border-line' : ''}`}
            >
              <Icon className="h-5 w-5 shrink-0 text-brand-600" />
              <span className="leading-snug">{label}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Just for you */}
      {justForYou.length > 0 ? (
        <section aria-labelledby="home-just-for-you" className="mt-8">
          <div className="flex items-end justify-between gap-3">
            <h2 id="home-just-for-you" className={sectionTitleClass}>
              {t('web.home.justForYou')}
            </h2>
            <Link href={localePath(locale, '/catalog')} className={seeAllClass}>
              {t('web.home.seeAll')}
              {' →'}
            </Link>
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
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
