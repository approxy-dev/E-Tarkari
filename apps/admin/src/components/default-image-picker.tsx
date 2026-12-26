'use client';

import { useEffect, useId, useState } from 'react';
import { getApiClient } from '../lib/api';
import {
  filterDefaultImages,
  resolveImageUrl,
  type DefaultImage,
  type DefaultImageKind,
} from '../lib/default-images';
import { inputClassName, secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * "System images" picker: a searchable grid of the shipped default
 * library for one kind. The owner searches by item name (English,
 * Nepali or romanized — golbheda finds Tomato) and clicks to select;
 * uploading/capturing their own photo remains beside it in each form.
 */
export function DefaultImagePicker({
  kind,
  selectedSlug,
  onSelect,
}: {
  kind: DefaultImageKind;
  selectedSlug: string | null;
  onSelect: (image: DefaultImage) => void;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<DefaultImage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  // Bumped by the retry button to re-run the load effect after a
  // failure (images stays null, so nothing else would retrigger it).
  const [attempt, setAttempt] = useState(0);
  const panelId = useId();

  useEffect(() => {
    if (!open || images !== null) return;
    let cancelled = false;
    // A fresh attempt (first open, reopen, retry) starts un-failed so
    // the loading state shows instead of a stale error.
    setFailed(false);
    getApiClient()
      .operations.listDefaultImages({ query: { kind } })
      .then((result) => {
        if (!cancelled) {
          setImages(result.items);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, images, kind, attempt]);

  const visible = images === null ? [] : filterDefaultImages(images, query);
  const selectedImage = images?.find((image) => image.slug === selectedSlug) ?? null;
  const selectedName =
    selectedImage === null ? null : locale === 'ne' ? selectedImage.nameNe : selectedImage.nameEn;

  return (
    <div className="mt-2">
      <button
        type="button"
        className={secondaryButtonClassName}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        {t('console.defaultImages.title')}
      </button>
      {open ? (
        <div id={panelId} className="console-card mt-3 bg-brand-cream p-3 sm:p-4">
          <label className="block">
            <span className="sr-only">{t('console.defaultImages.searchLabel')}</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('console.defaultImages.searchPlaceholder')}
              className={inputClassName}
            />
          </label>
          {failed ? (
            <div className="mt-3">
              <p role="alert" className="text-sm text-danger-700">
                {t('console.defaultImages.loadError')}
              </p>
              <button
                type="button"
                className={`${secondaryButtonClassName} mt-2`}
                onClick={() => {
                  setFailed(false);
                  setAttempt((current) => current + 1);
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : images === null ? (
            <p role="status" className="mt-3 text-sm text-ink-muted">
              {t('console.defaultImages.loading')}
            </p>
          ) : visible.length === 0 ? (
            <p className="mt-3 rounded-[18px] border border-dashed border-line bg-white p-6 text-center text-sm text-ink-muted">
              {t('console.defaultImages.noResults')}
            </p>
          ) : (
            <ul className="mt-3 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4 lg:max-h-[28rem] lg:grid-cols-6 xl:grid-cols-8">
              {visible.map((image) => {
                const selected = image.slug === selectedSlug;
                const name = locale === 'ne' ? image.nameNe : image.nameEn;
                return (
                  <li key={image.slug}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelect(image)}
                      className={`relative block min-h-11 w-full overflow-hidden rounded-[14px] border bg-white text-left transition ${
                        selected
                          ? 'border-brand-600 ring-2 ring-brand-600'
                          : 'border-line hover:border-brand-600/60'
                      }`}
                    >
                      {/* Plain img: API-hosted system image. Decorative:
                          the button's visible name labels it. */}
                      <img
                        src={resolveImageUrl(image.url) ?? undefined}
                        alt=""
                        loading="lazy"
                        className="aspect-square w-full object-cover"
                      />
                      {selected ? (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white"
                        >
                          ✓
                        </span>
                      ) : null}
                      <span className="block truncate px-2 py-1.5 text-xs font-semibold text-ink">
                        {name}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {selectedName !== null ? (
            <p role="status" className="mt-3">
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                {t('console.defaultImages.selected')}: {selectedName}
              </span>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
