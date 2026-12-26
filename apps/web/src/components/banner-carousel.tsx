'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiBaseUrl } from '../lib/api';
import {
  BANNER_AUTO_ADVANCE_MS,
  bannerHref,
  bannerIsExternal,
  localizedName,
  nextBannerIndex,
  previousBannerIndex,
  resolveImageUrl,
  shouldAutoAdvance,
  type PublicBanner,
} from '../lib/discovery';
import { useI18n } from './i18n-provider';

/**
 * Banner carousel (T8.03). Banners arrive server-rendered in API order;
 * this island only owns which slide is showing.
 *
 * Accessibility contract:
 *   - a labelled `region` with `aria-roledescription={t('web.a11y.carousel')}`, each
 *     slide a `group` labelled "Banner n of m: title";
 *   - prev/next and per-slide dot buttons with dictionary labels — the
 *     carousel is fully operable without auto-advance ever firing;
 *   - auto-advance pauses on hover, on focus-within and while the tab
 *     is hidden, and never runs under `prefers-reduced-motion`
 *     (`shouldAutoAdvance`, unit-tested);
 *   - Left/Right/Home/End move between slides from anywhere inside the
 *     carousel (T8.08), announced by a screen-reader-only hint;
 *   - inactive slides are `aria-hidden` and their links leave the tab
 *     order, so keyboard/screen-reader users meet one banner at a time;
 *   - external (`url`) banners open in a new tab and say so in their
 *     accessible name; internal targets follow `bannerHref`.
 *
 * With one banner there are no controls and no timer; with none the home
 * page does not render this component at all.
 */
export function BannerCarousel({ banners }: { banners: PublicBanner[] }) {
  const { locale, t } = useI18n();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [documentHidden, setDocumentHidden] = useState(false);
  const count = banners.length;
  const indexRef = useRef(index);
  indexRef.current = index;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(media.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onVisibility = () => setDocumentHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!shouldAutoAdvance({ count, paused, reducedMotion, documentHidden })) return;
    const timer = window.setInterval(
      () => setIndex((current) => nextBannerIndex(current, count)),
      BANNER_AUTO_ADVANCE_MS,
    );
    return () => window.clearInterval(timer);
  }, [count, paused, reducedMotion, documentHidden, index]);

  if (count === 0) return null;
  const active = Math.min(index, count - 1);

  return (
    <section
      aria-roledescription={t('web.a11y.carousel')}
      aria-label={t('web.home.bannersLabel')}
      className="relative overflow-hidden rounded-[18px] bg-brand-900"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
      onKeyDown={(event) => {
        if (count < 2) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          setIndex((current) => nextBannerIndex(current, count));
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setIndex((current) => previousBannerIndex(current, count));
        } else if (event.key === 'Home') {
          event.preventDefault();
          setIndex(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          setIndex(count - 1);
        }
      }}
    >
      <p className="sr-only">{t('web.a11y.carouselKeyboard')}</p>
      <div
        className="flex transition-transform duration-500 motion-reduce:transition-none"
        style={{ transform: `translateX(-${active * 100}%)` }}
      >
        {banners.map((banner, slideIndex) => {
          const title = localizedName(banner.titleEn, banner.titleNe, locale);
          const href = bannerHref(banner, locale);
          const external = bannerIsExternal(banner);
          const imageUrl = resolveImageUrl(banner.imageUrl, apiBaseUrl());
          const isActive = slideIndex === active;
          const slide = (
            <>
              {imageUrl !== null ? (
                <Image
                  src={imageUrl}
                  alt=""
                  fill
                  sizes="(max-width: 1152px) 100vw, 1152px"
                  priority={slideIndex === 0}
                  className="object-cover"
                />
              ) : null}
              <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
              <span className="absolute inset-x-0 bottom-0 p-5 pr-24 text-left text-xl font-bold text-white sm:p-8 sm:text-3xl">
                {title}
              </span>
            </>
          );
          const slideClass = 'relative block aspect-[16/7] w-full shrink-0 sm:aspect-[21/7]';
          return (
            <div
              key={banner.id}
              role="group"
              aria-roledescription={t('web.a11y.slide')}
              aria-label={t('web.home.bannerSlide', {
                index: slideIndex + 1,
                total: count,
                title,
              })}
              aria-hidden={!isActive}
              className="w-full shrink-0"
            >
              {href === null ? (
                <div className={slideClass}>{slide}</div>
              ) : external ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={isActive ? 0 : -1}
                  aria-label={t('web.home.opensNewTab', { title })}
                  className={`${slideClass} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white`}
                >
                  {slide}
                </a>
              ) : (
                <Link
                  href={href}
                  tabIndex={isActive ? 0 : -1}
                  className={`${slideClass} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white`}
                >
                  {slide}
                </Link>
              )}
            </div>
          );
        })}
      </div>
      {count > 1 ? (
        <>
          <button
            type="button"
            aria-label={t('web.home.previousBanner')}
            onClick={() => setIndex((current) => previousBannerIndex(current, count))}
            className="absolute left-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-xl text-white hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button
            type="button"
            aria-label={t('web.home.nextBanner')}
            onClick={() => setIndex((current) => nextBannerIndex(current, count))}
            className="absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-xl text-white hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span aria-hidden="true">›</span>
          </button>
          <div className="absolute bottom-4 right-5 flex justify-end gap-2">
            {banners.map((banner, slideIndex) => (
              <button
                key={banner.id}
                type="button"
                aria-label={t('web.home.goToBanner', { index: slideIndex + 1, total: count })}
                aria-current={slideIndex === active ? 'true' : undefined}
                onClick={() => setIndex(slideIndex)}
                className="flex h-11 min-w-11 items-center justify-center rounded-full px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <span
                  aria-hidden="true"
                  className={`h-2.5 rounded-full ${
                    slideIndex === active ? 'w-6 bg-white' : 'w-2.5 bg-white/60 hover:bg-white/90'
                  }`}
                />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
