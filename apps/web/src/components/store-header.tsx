import Image from 'next/image';
import { localizeDigits } from '@etarkari/shared/i18n';
import { apiBaseUrl } from '../lib/api';
import {
  dayName,
  formatDayHours,
  localizedName,
  localizedNullable,
  todayIntervals,
  type PublicStoreDetail,
} from '../lib/catalog';
import { formatCardMoney, formatDistanceValue, resolveImageUrl } from '../lib/discovery';
import { translatorFor, type Locale } from '../lib/i18n';
import { StoreDeliveryQuote } from './store-delivery-quote';

/**
 * Store page header (T8.04), server-rendered from the public slug
 * profile: bilingual name (active locale first, the other beneath),
 * open/closed verdict, rating, address, prep time, phone, hours
 * (today inline, the week in a disclosure), and the delivery
 * summary — fee tiers, zones, radius, minimum, free-above — with
 * the pin-priced quote island for the exact fee/distance. A closed
 * store says browsing/cart still work and checkout waits, matching
 * the API's cart rules.
 */
export function StoreHeader({ store, locale }: { store: PublicStoreDetail; locale: Locale }) {
  const t = translatorFor(locale);
  const name = localizedName(store.nameEn, store.nameNe, locale);
  const otherName = locale === 'ne' ? store.nameEn : store.nameNe;
  const description = localizedNullable(store.descriptionEn, store.descriptionNe, locale);
  const address = localizedNullable(store.addressText, store.addressTextNe, locale);
  const place = [address, store.municipality, store.district].filter(Boolean).join(', ');
  const logoUrl = resolveImageUrl(store.logoUrl, apiBaseUrl());
  const bannerUrl = resolveImageUrl(store.bannerUrl, apiBaseUrl());
  const today = todayIntervals(store, new Date());

  return (
    <header>
      {bannerUrl !== null ? (
        <div className="relative mb-6 aspect-[21/9] overflow-hidden rounded-2xl border border-line bg-brand-50 shadow-card">
          <Image src={bannerUrl} alt="" fill sizes="100vw" className="object-cover" priority />
        </div>
      ) : null}
      <div className="flex flex-wrap items-start gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6">
        <div
          aria-hidden="true"
          className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-line bg-brand-50"
        >
          {logoUrl !== null ? (
            <Image src={logoUrl} alt="" fill sizes="80px" className="object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-3xl font-bold text-brand-800">
              {name.charAt(0)}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
              {name}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${
                store.openNow
                  ? 'bg-brand-100 text-brand-900'
                  : 'bg-surface-muted text-ink-muted ring-1 ring-line'
              }`}
            >
              {store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
            </span>
          </div>
          {otherName !== name ? <p className="mt-0.5 text-ink-muted">{otherName}</p> : null}
          {description !== '' ? (
            <p className="mt-2 max-w-2xl text-ink-muted">{description}</p>
          ) : null}
          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-muted">
            <span>
              <span aria-hidden="true" className="text-accent-700">
                ★{' '}
              </span>
              {store.ratingCount > 0
                ? t('web.stores.rating', {
                    rating: localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne'),
                    count: localizeDigits(String(store.ratingCount), locale === 'ne'),
                  })
                : t('web.stores.noRatings')}
            </span>
            <span>
              {t('web.store.prepTime', {
                minutes: localizeDigits(String(store.avgPrepMinutes), locale === 'ne'),
              })}
            </span>
            <span>
              {t('web.stores.minOrder', {
                amount: formatCardMoney(store.minOrderAmount, locale),
              })}
            </span>
            {store.freeDeliveryAbove !== null ? (
              <span className="text-brand-800">
                {t('web.stores.freeAbove', {
                  amount: formatCardMoney(store.freeDeliveryAbove, locale),
                })}
              </span>
            ) : null}
          </p>
          {place !== '' ? <p className="mt-1 text-sm text-ink-muted">{place}</p> : null}
          <p className="mt-1 text-sm">
            <a
              href={`tel:${store.phone}`}
              className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.store.callStore', {
                phone: localizeDigits(store.phone, locale === 'ne'),
              })}
            </a>
          </p>
        </div>
      </div>

      {!store.openNow ? (
        <p
          role="status"
          className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-card text-sm text-ink"
        >
          {t('web.store.closedNotice')}
        </p>
      ) : null}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <section
          aria-labelledby="store-hours"
          className="rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 id="store-hours" className="text-lg font-extrabold tracking-tight text-ink">
            {t('web.store.hoursTitle')}
          </h2>
          {store.hours.configured ? (
            <>
              <p className="mt-1 text-sm text-ink-muted">
                {today.length > 0
                  ? t('web.store.todayHours', { hours: formatDayHours(today, locale, t) })
                  : t('web.store.closedToday')}
              </p>
              <details className="mt-2">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
                  {t('web.store.allWeekHours')}
                </summary>
                <ul className="mt-2 space-y-1 text-sm text-ink-muted">
                  {store.hours.days.map((day) => (
                    <li key={day.dayOfWeek} className="flex justify-between gap-4">
                      <span>{dayName(day.dayOfWeek, t)}</span>
                      <span>{formatDayHours(day.intervals, locale, t)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink-muted">{t('web.store.hoursNotConfigured')}</p>
          )}
        </section>

        <section
          aria-labelledby="store-delivery"
          className="rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 id="store-delivery" className="text-lg font-extrabold tracking-tight text-ink">
            {t('web.store.deliveryTitle')}
          </h2>
          <div className="mt-2">
            <StoreDeliveryQuote storeId={store.id} />
          </div>
          <p className="mt-2 text-sm text-ink-muted">
            {t('web.store.maxDistance', {
              distance: formatDistanceValue(store.maxDeliveryDistanceM, locale, t),
            })}
          </p>
          {store.deliveryTiers.length > 0 ? (
            <>
              <h3 className="mt-3 text-sm font-medium text-ink">{t('web.store.deliveryTiers')}</h3>
              <ul className="mt-1 space-y-1 text-sm text-ink-muted">
                {store.deliveryTiers.map((tier) => (
                  <li key={tier.upToDistanceM}>
                    {t('web.store.tierUpTo', {
                      distance: formatDistanceValue(tier.upToDistanceM, locale, t),
                      fee:
                        Number(tier.fee) === 0
                          ? t('web.stores.freeDelivery')
                          : formatCardMoney(tier.fee, locale),
                    })}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {store.deliveryZones.length > 0 ? (
            <>
              <h3 className="mt-3 text-sm font-medium text-ink">{t('web.store.zonesTitle')}</h3>
              <ul className="mt-1 space-y-1 text-sm text-ink-muted">
                {store.deliveryZones.map((zone) => (
                  <li key={zone.id}>
                    {t('web.store.zoneLine', {
                      name: zone.name,
                      fee:
                        Number(zone.fee) === 0
                          ? t('web.stores.freeDelivery')
                          : formatCardMoney(zone.fee, locale),
                      minOrder: formatCardMoney(zone.minOrderAmount, locale),
                    })}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      </div>
    </header>
  );
}
