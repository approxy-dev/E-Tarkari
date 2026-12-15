'use client';

import { useState, type FormEvent } from 'react';
import { addressFormValuesFrom } from '../lib/account';
import { getApiClient } from '../lib/api';
import {
  judgeAddressForm,
  type Address,
  type AddressFieldError,
  type AddressFormValues,
} from '../lib/checkout';
import { renderApiError } from '../lib/errors';
import { AREA_PRESETS, requestCurrentPosition } from '../lib/geolocation';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';
import { useToast } from './toast-provider';

/**
 * Delivery address form (T8.05 create, T8.07 edit): label/
 * landmark/recipient plus a map pin chosen the T8.03 way —
 * geolocation on tap, popular-area presets, manual coordinates
 * (no map-tiles library; the pin is two validated numbers,
 * prefilled from the browsing location when creating). With
 * `initial` it edits that address (`PATCH`, same body shape);
 * without, it creates. Validation is `judgeAddressForm` (pure);
 * server field errors attach to their inputs, everything else
 * renders through `renderApiError`. `idPrefix` keeps input ids
 * unique when the account page could show a form beside a list.
 */
export function AddressForm({
  onSaved,
  initial,
  onCancel,
  idPrefix = 'address',
}: {
  onSaved: (address: Address) => void;
  /** The address being edited; omit to create a new one. */
  initial?: Address;
  onCancel?: () => void;
  idPrefix?: string;
}) {
  const { locale, t } = useI18n();
  const { location } = useLocation();
  const toast = useToast();
  const editing = initial !== undefined;
  const [values, setValues] = useState<AddressFormValues>(() =>
    initial !== undefined
      ? addressFormValuesFrom(initial)
      : {
          label: '',
          recipientName: '',
          recipientPhone: '',
          addressText: '',
          landmark: '',
          municipality: '',
          district: '',
          tole: '',
          wardNo: '',
          latitude: location !== null ? String(location.lat) : '',
          longitude: location !== null ? String(location.lng) : '',
          isDefault: false,
        },
  );
  const [fieldErrors, setFieldErrors] = useState<AddressFieldError[]>([]);
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const set = (field: keyof AddressFormValues, value: string | boolean) =>
    setValues((current) => ({ ...current, [field]: value }));

  const useMyLocation = async () => {
    setLocating(true);
    setGeoError(null);
    const result = await requestCurrentPosition(
      typeof navigator !== 'undefined' ? navigator.geolocation : null,
    );
    setLocating(false);
    if (result.ok) {
      setValues((current) => ({
        ...current,
        latitude: String(result.lat),
        longitude: String(result.lng),
      }));
    } else {
      setGeoError(t(`web.location.${result.reason}`));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const judgement = judgeAddressForm(values);
    setFieldErrors(judgement.errors);
    setServerFieldErrors({});
    setFormError(null);
    if (judgement.body === null) return;
    setSaving(true);
    try {
      const api = getApiClient();
      const address =
        initial !== undefined
          ? await api.operations.updateAddress({
              path: { id: initial.id },
              body: judgement.body,
            })
          : await api.operations.createAddress({ body: judgement.body });
      toast.push(
        t(editing ? 'web.account.addresses.updated' : 'web.checkout.addressSaved'),
        'success',
      );
      onSaved(address);
    } catch (error) {
      const rendered = renderApiError(error, locale);
      if (rendered.fields.length > 0) {
        const byField: Record<string, string> = {};
        for (const field of rendered.fields) byField[field.field] = rendered.message;
        setServerFieldErrors(byField);
      }
      setFormError(rendered.message);
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
  const labelClass = 'block text-sm font-medium text-ink';
  const errorClass = 'mt-1 text-sm text-danger-700';

  const textField = (
    field:
      | 'label'
      | 'recipientName'
      | 'recipientPhone'
      | 'landmark'
      | 'municipality'
      | 'district'
      | 'tole'
      | 'wardNo',
    labelKey: string,
    options: { placeholderKey?: string; inputMode?: 'tel' | 'numeric'; autoComplete?: string } = {},
  ) => (
    <div>
      <label htmlFor={`${idPrefix}-${field}`} className={labelClass}>
        {t(labelKey)} <span className="font-normal text-ink-muted">({t('common.optional')})</span>
      </label>
      <input
        id={`${idPrefix}-${field}`}
        type="text"
        inputMode={options.inputMode}
        autoComplete={options.autoComplete}
        value={values[field]}
        placeholder={options.placeholderKey ? t(options.placeholderKey) : undefined}
        aria-invalid={
          fieldErrors.includes(field as AddressFieldError) || serverFieldErrors[field] !== undefined
        }
        aria-describedby={
          fieldErrors.includes(field as AddressFieldError) || serverFieldErrors[field]
            ? `${idPrefix}-${field}-error`
            : undefined
        }
        onChange={(event) => set(field, event.target.value)}
        className={`${inputClass} mt-1`}
      />
      {field === 'recipientPhone' && fieldErrors.includes('recipientPhone') ? (
        <p id={`${idPrefix}-recipientPhone-error`} role="alert" className={errorClass}>
          {t('web.checkout.phoneInvalid')}
        </p>
      ) : null}
      {field === 'wardNo' && fieldErrors.includes('wardNo') ? (
        <p id={`${idPrefix}-wardNo-error`} role="alert" className={errorClass}>
          {t('web.checkout.wardInvalid')}
        </p>
      ) : null}
      {serverFieldErrors[field] ? (
        <p id={`${idPrefix}-${field}-error`} role="alert" className={errorClass}>
          {serverFieldErrors[field]}
        </p>
      ) : null}
    </div>
  );

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {textField('label', 'web.checkout.label', {
          placeholderKey: 'web.checkout.labelPlaceholder',
        })}
        {textField('recipientName', 'web.checkout.recipientName', {
          placeholderKey: 'web.checkout.recipientNamePlaceholder',
          autoComplete: 'name',
        })}
        {textField('recipientPhone', 'web.checkout.recipientPhone', {
          inputMode: 'tel',
          autoComplete: 'tel',
        })}
        {textField('landmark', 'web.checkout.landmark', {
          placeholderKey: 'web.checkout.landmarkPlaceholder',
        })}
      </div>
      <div>
        <label htmlFor={`${idPrefix}-addressText`} className={labelClass}>
          {t('web.checkout.addressText')}{' '}
          <span className="font-normal text-ink-muted">({t('common.required')})</span>
        </label>
        <textarea
          id={`${idPrefix}-addressText`}
          rows={2}
          value={values.addressText}
          placeholder={t('web.checkout.addressTextPlaceholder')}
          aria-invalid={fieldErrors.includes('addressText')}
          aria-describedby={
            fieldErrors.includes('addressText') ? `${idPrefix}-addressText-error` : undefined
          }
          onChange={(event) => set('addressText', event.target.value)}
          className={`${inputClass} mt-1`}
        />
        {fieldErrors.includes('addressText') ? (
          <p id={`${idPrefix}-addressText-error`} role="alert" className={errorClass}>
            {t('web.checkout.addressRequired')}
          </p>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {textField('municipality', 'web.checkout.municipality')}
        {textField('district', 'web.checkout.district')}
        {textField('tole', 'web.checkout.tole')}
        {textField('wardNo', 'web.checkout.wardNo', { inputMode: 'numeric' })}
      </div>

      <fieldset className="rounded-xl border border-line p-4">
        <legend className="px-1 text-sm font-semibold text-ink">
          {t('web.checkout.pinTitle')}
        </legend>
        <p className="text-sm text-ink-muted">{t('web.checkout.pinHint')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={locating}
            onClick={() => void useMyLocation()}
            className={secondaryButtonClass}
          >
            {locating ? t('web.location.locating') : t('web.location.useMyLocation')}
          </button>
          {AREA_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() =>
                setValues((current) => ({
                  ...current,
                  latitude: String(preset.lat),
                  longitude: String(preset.lng),
                }))
              }
              className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t(`web.location.areas.${preset.key}`)}
            </button>
          ))}
        </div>
        {geoError !== null ? (
          <p role="alert" className={`mt-2 ${errorClass}`}>
            {geoError}
          </p>
        ) : null}
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-latitude`} className={labelClass}>
              {t('web.location.latitude')}
            </label>
            <input
              id={`${idPrefix}-latitude`}
              type="text"
              inputMode="decimal"
              value={values.latitude}
              placeholder={t('web.location.latitudePlaceholder')}
              aria-invalid={fieldErrors.includes('pin')}
              aria-describedby={fieldErrors.includes('pin') ? `${idPrefix}-pin-error` : undefined}
              onChange={(event) => set('latitude', event.target.value)}
              className={`${inputClass} mt-1`}
            />
          </div>
          <div>
            <label htmlFor={`${idPrefix}-longitude`} className={labelClass}>
              {t('web.location.longitude')}
            </label>
            <input
              id={`${idPrefix}-longitude`}
              type="text"
              inputMode="decimal"
              value={values.longitude}
              placeholder={t('web.location.longitudePlaceholder')}
              aria-invalid={fieldErrors.includes('pin')}
              aria-describedby={fieldErrors.includes('pin') ? `${idPrefix}-pin-error` : undefined}
              onChange={(event) => set('longitude', event.target.value)}
              className={`${inputClass} mt-1`}
            />
          </div>
        </div>
        {fieldErrors.includes('pin') ? (
          <p id={`${idPrefix}-pin-error`} role="alert" className={errorClass}>
            {t('web.checkout.invalidPin')}
          </p>
        ) : values.latitude !== '' && values.longitude !== '' ? (
          <p className="mt-2 text-sm text-ink-muted" aria-live="polite">
            {t('web.checkout.pinSet', { lat: values.latitude, lng: values.longitude })}
          </p>
        ) : null}
      </fieldset>

      <label className="flex items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={values.isDefault}
          onChange={(event) => set('isDefault', event.target.checked)}
          className="h-4 w-4 accent-brand-700"
        />
        {t('web.checkout.makeDefault')}
      </label>

      {formError !== null ? (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-danger-700">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={saving} className={primaryButtonClass}>
          {saving ? t('web.checkout.savingAddress') : t('web.checkout.saveAddress')}
        </button>
        {onCancel !== undefined ? (
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className={secondaryButtonClass}
          >
            {t('common.cancel')}
          </button>
        ) : null}
      </div>
    </form>
  );
}
