'use client';

import { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!open || images !== null) return;
    let cancelled = false;
    getApiClient()
      .operations.listDefaultImages({ query: { kind } })
      .then((result) => {
        if (!cancelled) setImages(result.items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, images, kind]);

  const visible = images === null ? [] : filterDefaultImages(images, query);

  return (
    <div className="mt-2">
      <button
        type="button"
        className={secondaryButtonClassName}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {t('console.defaultImages.title')}
      </button>
      {open ? (
        <div className="mt-3 rounded-xl border border-line bg-white p-3">
          <p className="text-sm text-ink-muted">{t('console.defaultImages.hint')}</p>
          <label className="mt-3 block">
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
            <p role="alert" className="mt-3 text-sm text-red-700">
              {t('console.defaultImages.loadError')}
            </p>
          ) : images === null ? (
            <p role="status" className="mt-3 text-sm text-ink-muted">
              {t('console.defaultImages.loading')}
            </p>
          ) : visible.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">{t('console.defaultImages.noResults')}</p>
          ) : (
            <ul className="mt-3 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
              {visible.map((image) => {
                const selected = image.slug === selectedSlug;
                const name = locale === 'ne' ? image.nameNe : image.nameEn;
                return (
                  <li key={image.slug}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelect(image)}
                      className={`block w-full overflow-hidden rounded-lg border text-left ${
                        selected
                          ? 'border-brand-600 ring-2 ring-brand-600'
                          : 'border-line hover:border-brand-600'
                      }`}
                    >
                      {/* Plain img: API-hosted system image. */}
                      <img
                        src={resolveImageUrl(image.url) ?? undefined}
                        alt={name}
                        loading="lazy"
                        className="aspect-square w-full object-cover"
                      />
                      <span className="block truncate px-2 py-1 text-xs font-medium text-ink">
                        {name}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {selectedSlug !== null ? (
            <p role="status" className="mt-2 text-xs text-ink-muted">
              {t('console.defaultImages.selected')}: {selectedSlug}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
