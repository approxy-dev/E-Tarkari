'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AREA_PRESETS, parseManualPin, requestCurrentPosition } from '../lib/geolocation';
import { localePath } from '../lib/i18n';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';

/**
 * Location picker (T8.03): the pin behind fees/distances/serviceability,
 * chosen three ways — browser geolocation (only from the button tap,
 * never an unsolicited prompt), popular-area presets, manual coordinates
 * — and clearable back to "browse everything". Writes go through the
 * T8.01 location state, so the header and every discovery section agree.
 *
 * `full` (store list page) shows the manual form; `compact` (home) links
 * to the store list for manual entry. A denied/unavailable fix surfaces
 * its explanation and reveals the fallbacks — it never blocks browsing,
 * which continues point-less underneath.
 */
export function LocationPicker({ variant }: { variant: 'full' | 'compact' }) {
  const { locale, t } = useI18n();
  const { location, hydrated, setLocation, clearLocation } = useLocation();
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [label, setLabel] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const useMyLocation = async () => {
    setLocating(true);
    setGeoError(null);
    const result = await requestCurrentPosition(
      typeof navigator !== 'undefined' ? navigator.geolocation : null,
    );
    setLocating(false);
    if (result.ok) {
      setLocation({ lat: result.lat, lng: result.lng, label: t('web.location.currentLocation') });
    } else {
      setGeoError(t(`web.location.${result.reason}`));
      setManualOpen(true);
    }
  };

  const submitManual = (event: FormEvent) => {
    event.preventDefault();
    const pin = parseManualPin(latitude, longitude, label || t('web.location.manualPin'));
    if (pin === null) {
      setManualError(t('web.location.invalidCoordinates'));
      return;
    }
    setManualError(null);
    setGeoError(null);
    setLocation(pin);
  };

  const inputClass =
    'w-full rounded-lg border border-line bg-surface px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

  return (
    <section
      aria-labelledby="location-picker-title"
      className="rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <h2 id="location-picker-title" className="text-lg font-semibold text-ink">
        {t('web.location.pickerTitle')}
      </h2>
      <p className="mt-1 text-sm text-ink-muted" aria-live="polite">
        {!hydrated
          ? t('common.loading')
          : location !== null
            ? t('web.location.currentPin', { label: location.label })
            : t('web.location.noPin')}
      </p>
      {variant === 'full' ? (
        <p className="mt-1 hidden text-sm text-ink-muted md:block">
          {t('web.location.pickerHint')}
        </p>
      ) : null}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:hidden"
      >
        {t('web.location.chooseLocation')}
        {expanded ? ' ▴' : ' ▾'}
      </button>

      <div className={`mt-4 flex-wrap items-center gap-2 ${expanded ? 'flex' : 'hidden md:flex'}`}>
        <button
          type="button"
          onClick={() => void useMyLocation()}
          disabled={locating}
          className={primaryButtonClass}
        >
          {locating ? t('web.location.locating') : t('web.location.useMyLocation')}
        </button>
        {variant === 'full' ? (
          <button
            type="button"
            aria-expanded={manualOpen}
            onClick={() => setManualOpen((open) => !open)}
            className={secondaryButtonClass}
          >
            {t('web.location.enterManually')}
          </button>
        ) : (
          <Link href={localePath(locale, '/stores')} className={secondaryButtonClass}>
            {t('web.location.enterManually')}
          </Link>
        )}
        {location !== null ? (
          <button type="button" onClick={clearLocation} className={secondaryButtonClass}>
            {t('web.location.clearLocation')}
          </button>
        ) : null}
      </div>

      {geoError !== null ? (
        <p role="alert" className="mt-3 text-sm text-danger-700">
          {geoError}
        </p>
      ) : null}

      <div className={`mt-4 ${expanded ? '' : 'hidden md:block'}`}>
        <p className="text-sm font-medium text-ink">{t('web.location.popularAreas')}</p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {AREA_PRESETS.map((preset) => {
            const name = t(`web.location.areas.${preset.key}`);
            const selected =
              location !== null && location.lat === preset.lat && location.lng === preset.lng;
            return (
              <li key={preset.key}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setGeoError(null);
                    setLocation({ lat: preset.lat, lng: preset.lng, label: name });
                  }}
                  className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                    selected
                      ? 'border-brand-700 bg-brand-700 text-white'
                      : 'border-line bg-surface text-ink hover:bg-brand-50'
                  }`}
                >
                  {name}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {variant === 'full' && manualOpen ? (
        <form onSubmit={submitManual} className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="manual-latitude" className="text-sm font-medium text-ink">
              {t('web.location.latitude')}
            </label>
            <input
              id="manual-latitude"
              inputMode="decimal"
              autoComplete="off"
              value={latitude}
              onChange={(event) => setLatitude(event.target.value)}
              placeholder={t('web.location.latitudePlaceholder')}
              aria-invalid={manualError !== null}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="manual-longitude" className="text-sm font-medium text-ink">
              {t('web.location.longitude')}
            </label>
            <input
              id="manual-longitude"
              inputMode="decimal"
              autoComplete="off"
              value={longitude}
              onChange={(event) => setLongitude(event.target.value)}
              placeholder={t('web.location.longitudePlaceholder')}
              aria-invalid={manualError !== null}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="manual-label" className="text-sm font-medium text-ink">
              {t('web.location.labelOptional')}
            </label>
            <input
              id="manual-label"
              autoComplete="off"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('web.location.labelPlaceholder')}
              className={inputClass}
            />
          </div>
          {manualError !== null ? (
            <p role="alert" className="text-sm text-danger-700 sm:col-span-3">
              {manualError}
            </p>
          ) : null}
          <div className="sm:col-span-3">
            <button type="submit" className={primaryButtonClass}>
              {t('web.location.setLocation')}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
