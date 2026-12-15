'use client';

import { useState, type FormEvent } from 'react';
import { apiBaseUrl, fetchWithSessionRefresh, getApiClient } from '../lib/api';
import { readCsrfToken } from '../lib/auth';
import { resolveImageUrl } from '../lib/default-images';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  CITY_PRESETS,
  isAcceptableStoreImage,
  slugPreview,
  uploadPutTarget,
  validateStoreDraft,
  type Store,
  type StoreDraft,
} from '../lib/store';
import {
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { DefaultImagePicker } from './default-image-picker';
import { useI18n } from './i18n-provider';

/**
 * The store profile form (T9.02), shared by onboarding (create) and
 * the settings profile editor so the two can never drift: bilingual
 * names/descriptions/address, contact, map pin (city presets + manual
 * coordinates + geolocation — no map library, phase9-notes §2), slug
 * preview, logo/banner through the upload-grant flow, delivery knobs
 * as decimal strings, and commission shown read-only (admin-only in
 * the API; on create it is the platform default, copied server-side).
 *
 * Validation mirrors the API schemas in `lib/store.ts`; a server 422
 * still maps its per-field rules back onto the fields, and a 409
 * `SLUG_TAKEN` lands on the slug field, not just the banner.
 */

type ImagePurpose = 'store_logo' | 'store_banner';

/** One image through grant → PUT bytes → confirm; returns the fileKey. */
async function uploadStoreImage(file: File, purpose: ImagePurpose): Promise<string> {
  const api = getApiClient();
  const grant = await api.operations.createUpload({
    body: {
      purpose,
      contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      sizeBytes: file.size,
    },
  });
  const target = uploadPutTarget(grant, apiBaseUrl());
  const headers: Record<string, string> = { ...grant.headers };
  if (target.withSession) {
    const csrf = readCsrfToken();
    if (csrf !== null) headers['X-CSRF-Token'] = csrf;
  }
  const put = await fetchWithSessionRefresh(target.url, {
    method: 'PUT',
    headers,
    body: file,
    credentials: target.withSession ? 'include' : 'omit',
  });
  if (!put.ok) {
    const body: unknown = await put.json().catch(() => null);
    throw body ?? new Error(`upload PUT ${put.status}`);
  }
  const confirmed = await api.operations.confirmUpload({ path: { id: grant.uploadId } });
  return confirmed.fileKey;
}

const SERVER_RULE_KEYS: Record<string, string> = {
  slug_format: 'slugFormat',
  money_format: 'moneyInvalid',
  coordinates_pair: 'coordinateInvalid',
  required: 'required',
};

export function StoreForm({
  mode,
  initial,
  store,
  readOnly,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  initial: StoreDraft;
  /** The existing store in edit mode (commission, slug lock, image URLs). */
  store: Store | null;
  readOnly: boolean;
  onSubmit: (draft: StoreDraft) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<StoreDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof StoreDraft, string>>>({});
  const [saved, setSaved] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<ImagePurpose | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<{ logo: string | null; banner: string | null }>({
    logo: store?.logoUrl ?? null,
    banner: store?.bannerUrl ?? null,
  });

  const set = <K extends keyof StoreDraft>(field: K, value: StoreDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setSaved(false);
  };

  const fieldError = (field: keyof StoreDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.store.validation.${key}`);
  };

  const useMyLocation = () => {
    setLocationError(null);
    if (!('geolocation' in navigator)) {
      setLocationError(t('console.store.fields.locationUnsupported'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        set('latitude', position.coords.latitude.toFixed(6));
        set('longitude', position.coords.longitude.toFixed(6));
      },
      () => {
        setLocating(false);
        setLocationError(t('console.store.fields.locationDenied'));
      },
      { timeout: 10_000 },
    );
  };

  const pickImage = async (purpose: ImagePurpose, file: File | undefined) => {
    if (file === undefined) return;
    setImageError(null);
    if (!isAcceptableStoreImage(file)) {
      setImageError(t('console.store.fields.imageInvalid'));
      return;
    }
    setUploading(purpose);
    try {
      const fileKey = await uploadStoreImage(file, purpose);
      const preview = URL.createObjectURL(file);
      if (purpose === 'store_logo') {
        set('logoFileKey', fileKey);
        set('logoDefaultImage', null);
        setPreviews((current) => ({ ...current, logo: preview }));
      } else {
        set('bannerFileKey', fileKey);
        set('bannerDefaultImage', null);
        setPreviews((current) => ({ ...current, banner: preview }));
      }
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setUploading(null);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateStoreDraft(draft);
    setFieldErrors(errors);
    setSaved(false);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
      if (mode === 'edit') setSaved(true);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped: Partial<Record<keyof StoreDraft, string>> = {};
      for (const field of rendered.fields) {
        const key = SERVER_RULE_KEYS[field.rule];
        if (key !== undefined && field.field in draft) {
          mapped[field.field as keyof StoreDraft] = key;
        }
      }
      if (rendered.code === 'SLUG_TAKEN') mapped.slug = 'slugFormat';
      setFieldErrors(mapped);
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  const slugLocked = mode === 'edit' && store !== null && store.status !== 'pending';
  const textField = (
    field: keyof StoreDraft & string,
    options: {
      type?: string;
      inputMode?: 'tel' | 'email' | 'decimal' | 'numeric' | 'text';
      autoComplete?: string;
      hint?: string;
      maxLength?: number;
    } = {},
  ) => (
    <Field
      id={`store-${field}`}
      label={t(`console.store.fields.${field}`)}
      hint={options.hint}
      error={fieldError(field)}
    >
      <input
        id={`store-${field}`}
        type={options.type ?? 'text'}
        inputMode={options.inputMode}
        autoComplete={options.autoComplete}
        maxLength={options.maxLength}
        aria-invalid={fieldErrors[field] !== undefined}
        value={String(draft[field] ?? '')}
        onChange={(event) => set(field, event.target.value as never)}
        className={inputClassName}
      />
    </Field>
  );

  const imageField = (
    purpose: ImagePurpose,
    field: 'logoFileKey' | 'bannerFileKey',
    preview: string | null,
  ) => {
    const labelKey = purpose === 'store_logo' ? 'logo' : 'banner';
    return (
      <Field
        id={`store-${field}`}
        label={t(`console.store.fields.${labelKey}`)}
        hint={t('console.store.fields.imageHint')}
      >
        <div className="flex flex-wrap items-center gap-3">
          {preview !== null ? (
            // Plain img: uploaded image on an unknown host (local preview or API URL).
            <img
              src={resolveImageUrl(preview) ?? undefined}
              alt={t(`console.store.fields.${labelKey}Alt`)}
              className="h-14 w-14 rounded-lg border border-line bg-white object-contain"
            />
          ) : null}
          <label className={`${secondaryButtonClassName} cursor-pointer`}>
            {t(
              uploading === purpose
                ? 'console.store.fields.uploading'
                : 'console.store.fields.uploadImage',
            )}
            <input
              id={`store-${field}`}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={uploading !== null}
              onChange={(event) => void pickImage(purpose, event.target.files?.[0])}
            />
          </label>
          <label className={`${secondaryButtonClassName} cursor-pointer`}>
            {t('console.defaultImages.takePhoto')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={uploading !== null}
              onChange={(event) => void pickImage(purpose, event.target.files?.[0])}
            />
          </label>
          {draft[field] !== null ||
          draft[purpose === 'store_logo' ? 'logoDefaultImage' : 'bannerDefaultImage'] !== null ? (
            <button
              type="button"
              className="inline-flex min-h-10 items-center px-1 text-sm font-medium text-danger-700 underline"
              onClick={() => {
                set(field, null);
                set(purpose === 'store_logo' ? 'logoDefaultImage' : 'bannerDefaultImage', null);
                setPreviews((current) => ({
                  ...current,
                  [purpose === 'store_logo' ? 'logo' : 'banner']: null,
                }));
              }}
            >
              {t('console.store.fields.removeImage')}
            </button>
          ) : null}
        </div>
        <DefaultImagePicker
          kind="store"
          selectedSlug={draft[purpose === 'store_logo' ? 'logoDefaultImage' : 'bannerDefaultImage']}
          onSelect={(image) => {
            set(field, null);
            set(purpose === 'store_logo' ? 'logoDefaultImage' : 'bannerDefaultImage', image.slug);
            setPreviews((current) => ({
              ...current,
              [purpose === 'store_logo' ? 'logo' : 'banner']: image.url,
            }));
          }}
        />
      </Field>
    );
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-6">
      <ErrorBanner error={error} />
      {saved ? (
        <p
          role="status"
          className="rounded-lg border border-brand-600/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"
        >
          {t('console.store.saved')}
        </p>
      ) : null}
      <fieldset disabled={readOnly || busy} className="space-y-6">
        <section className="space-y-4">
          <h3 className="text-base font-bold">{t('console.store.sections.basics')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('nameEn', { maxLength: 255 })}
            {textField('nameNe', { maxLength: 255 })}
          </div>
          <Field
            id="store-slug"
            label={t('console.store.fields.slug')}
            hint={
              slugLocked
                ? t('console.store.fields.slugLockedHint')
                : draft.slug.trim() === ''
                  ? `${t('console.store.fields.slugHint')} ${t('console.store.fields.slugPreview', { slug: slugPreview(draft.nameEn) })}`
                  : t('console.store.fields.slugPreview', { slug: draft.slug.trim() })
            }
            error={fieldError('slug')}
          >
            <input
              id="store-slug"
              disabled={slugLocked}
              aria-invalid={fieldErrors.slug !== undefined}
              value={draft.slug}
              onChange={(event) => set('slug', event.target.value)}
              className={inputClassName}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="store-descriptionEn"
              label={t('console.store.fields.descriptionEn')}
              error={fieldError('descriptionEn')}
            >
              <textarea
                id="store-descriptionEn"
                rows={3}
                maxLength={2000}
                value={draft.descriptionEn}
                onChange={(event) => set('descriptionEn', event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field
              id="store-descriptionNe"
              label={t('console.store.fields.descriptionNe')}
              error={fieldError('descriptionNe')}
            >
              <textarea
                id="store-descriptionNe"
                rows={3}
                maxLength={2000}
                value={draft.descriptionNe}
                onChange={(event) => set('descriptionNe', event.target.value)}
                className={inputClassName}
              />
            </Field>
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-base font-bold">{t('console.store.sections.contact')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('phone', { type: 'tel', inputMode: 'tel', autoComplete: 'tel' })}
            {textField('email', { type: 'email', inputMode: 'email', autoComplete: 'email' })}
            {textField('addressText', { maxLength: 500 })}
            {textField('addressTextNe', { maxLength: 500 })}
            {textField('district', { maxLength: 100 })}
            {textField('municipality', { maxLength: 150 })}
            {textField('wardNo', { inputMode: 'numeric' })}
            {textField('registrationNumber', { maxLength: 50 })}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-base font-bold">{t('console.store.sections.location')}</h3>
          <div className="flex flex-wrap items-end gap-3">
            <Field id="store-city" label={t('console.store.fields.cityPreset')}>
              <select
                id="store-city"
                defaultValue=""
                onChange={(event) => {
                  const preset = CITY_PRESETS.find((city) => city.id === event.target.value);
                  if (preset !== undefined) {
                    set('latitude', String(preset.latitude));
                    set('longitude', String(preset.longitude));
                  }
                }}
                className={inputClassName}
              >
                <option value="">{t('console.store.fields.cityPresetPlaceholder')}</option>
                {CITY_PRESETS.map((city) => (
                  <option key={city.id} value={city.id}>
                    {t(`console.store.cities.${city.id}`)}
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              disabled={locating}
              onClick={useMyLocation}
              className={secondaryButtonClassName}
            >
              {t(locating ? 'console.store.fields.locating' : 'console.store.fields.useMyLocation')}
            </button>
          </div>
          {locationError !== null ? (
            <p role="alert" className="text-sm font-medium text-danger-700">
              {locationError}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('latitude', {
              inputMode: 'decimal',
              hint: t('console.store.fields.pinHint'),
            })}
            {textField('longitude', { inputMode: 'decimal' })}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-base font-bold">{t('console.store.sections.delivery')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('minOrderAmount', { inputMode: 'decimal' })}
            {textField('freeDeliveryAbove', { inputMode: 'decimal' })}
            {textField('maxDeliveryDistanceM', { inputMode: 'numeric' })}
            {textField('avgPrepMinutes', { inputMode: 'numeric' })}
          </div>
          <div className="rounded-lg border border-line bg-surface-muted px-4 py-3">
            <p className="text-sm font-medium">
              {t('console.store.fields.commission')}
              {store !== null
                ? `: ${t('console.store.fields.commissionValue', { rate: store.commissionRate })}`
                : null}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {t(
                mode === 'create'
                  ? 'console.store.fields.commissionCreateHelp'
                  : 'console.store.fields.commissionHelp',
              )}
            </p>
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-base font-bold">{t('console.store.sections.images')}</h3>
          {imageError !== null ? (
            <p role="alert" className="text-sm font-medium text-danger-700">
              {imageError}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {imageField('store_logo', 'logoFileKey', previews.logo)}
            {imageField('store_banner', 'bannerFileKey', previews.banner)}
          </div>
        </section>
      </fieldset>
      {!readOnly ? (
        <button type="submit" disabled={busy} className={primaryButtonClassName}>
          {t(
            busy
              ? mode === 'create'
                ? 'console.store.actions.creating'
                : 'console.store.actions.saving'
              : mode === 'create'
                ? 'console.store.actions.create'
                : 'console.store.actions.saveProfile',
          )}
        </button>
      ) : null}
    </form>
  );
}
