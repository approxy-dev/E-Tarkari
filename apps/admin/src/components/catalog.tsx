'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import { formatQuantity } from '@etarkari/shared/quantity';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiBaseUrl, fetchWithSessionRefresh, getApiClient } from '../lib/api';
import { readCsrfToken } from '../lib/auth';
import {
  CATALOG_SERVER_RULE_KEYS,
  MAX_EXTRA_PRODUCT_IMAGES,
  PRODUCT_UNITS,
  buildCreateProductBody,
  buildCreateVariantBody,
  buildUpdateProductBody,
  buildUpdateVariantBody,
  canWriteCatalog,
  compatibleVariantUnits,
  emptyProductDraft,
  emptyVariantDraft,
  exactBaseQty,
  flattenCategories,
  productDraftFrom,
  validateProductDraft,
  validateVariantDraft,
  variantDraftFrom,
  type FlatCategory,
  type Product,
  type ProductDraft,
  type ProductImageDraft,
  type Variant,
  type VariantDraft,
} from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { StoreMembershipRole } from '../lib/nav';
import { isAcceptableStoreImage, uploadPutTarget, type Store } from '../lib/store';
import { resolveImageUrl } from '../lib/default-images';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { DefaultImagePicker } from './default-image-picker';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge, useStoreSection } from './store-section';

/**
 * Catalog screens (T9.03): product list with search/category filter,
 * product create/edit with main + extra image uploads, and the
 * per-product variant manager. Writes are owner/manager (the API's
 * rule); plain staff see the same lists read-only with a notice.
 * Money/quantities stay decimal strings; the server's values are
 * authoritative and re-fetched after every write.
 */

const PAGE_SIZE = 20;

/** One product image through grant → PUT bytes → confirm; returns the fileKey. */
async function uploadProductImage(file: File): Promise<string> {
  const api = getApiClient();
  const grant = await api.operations.createUpload({
    body: {
      purpose: 'product_image',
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

function mapServerFieldErrors<T extends object>(
  rendered: RenderedApiError,
  draft: T,
): Partial<Record<keyof T, string>> {
  const mapped: Partial<Record<keyof T, string>> = {};
  for (const field of rendered.fields) {
    const key = CATALOG_SERVER_RULE_KEYS[field.rule];
    if (key !== undefined && field.field in draft) {
      mapped[field.field as keyof T] = key;
    }
  }
  return mapped;
}

// ---- product form ---------------------------------------------------------------

function ProductForm({
  mode,
  initial,
  categories,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initial: ProductDraft;
  categories: FlatCategory[];
  onSubmit: (draft: ProductDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<ProductDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ProductDraft, string>>>({});
  const [uploading, setUploading] = useState<'main' | 'extra' | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  const set = <K extends keyof ProductDraft>(field: K, value: ProductDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const fieldError = (field: keyof ProductDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.catalog.validation.${key}`);
  };

  const pickImage = async (kind: 'main' | 'extra', file: File | undefined) => {
    if (file === undefined) return;
    setImageError(null);
    if (!isAcceptableStoreImage(file)) {
      setImageError(t('console.catalog.productForm.imageInvalid'));
      return;
    }
    setUploading(kind);
    try {
      const fileKey = await uploadProductImage(file);
      const image: ProductImageDraft = { fileKey, url: URL.createObjectURL(file) };
      if (kind === 'main') {
        set('image', image);
      } else {
        setDraft((current) => ({ ...current, extraImages: [...current.extraImages, image] }));
      }
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setUploading(null);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateProductDraft(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped = mapServerFieldErrors(rendered, draft);
      if (rendered.code === 'PRODUCT_NAME_TAKEN') mapped.nameEn = 'required';
      setFieldErrors(mapped);
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  const textField = (
    field: keyof ProductDraft & string,
    options: { inputMode?: 'decimal' | 'numeric' | 'text'; hint?: string; maxLength?: number } = {},
  ) => (
    <Field
      id={`product-${field}`}
      label={t(`console.catalog.productForm.${field}`)}
      hint={options.hint}
      error={fieldError(field)}
    >
      <input
        id={`product-${field}`}
        inputMode={options.inputMode}
        maxLength={options.maxLength}
        aria-invalid={fieldErrors[field] !== undefined}
        value={String(draft[field] ?? '')}
        onChange={(event) => set(field, event.target.value as never)}
        className={inputClassName}
      />
    </Field>
  );

  const textArea = (field: keyof ProductDraft & string, maxLength: number) => (
    <Field
      id={`product-${field}`}
      label={t(`console.catalog.productForm.${field}`)}
      error={fieldError(field)}
    >
      <textarea
        id={`product-${field}`}
        rows={3}
        maxLength={maxLength}
        aria-invalid={fieldErrors[field] !== undefined}
        value={String(draft[field] ?? '')}
        onChange={(event) => set(field, event.target.value as never)}
        className={inputClassName}
      />
    </Field>
  );

  const checkbox = (field: keyof ProductDraft & string) => (
    <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
      <input
        type="checkbox"
        checked={Boolean(draft[field])}
        onChange={(event) => set(field, event.target.checked as never)}
        className="h-4 w-4 accent-brand-600"
      />
      {t(`console.catalog.productForm.${field}`)}
    </label>
  );

  const categoryKnown =
    draft.categoryId === '' || categories.some((category) => category.id === draft.categoryId);

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="rounded-[18px] border border-brand-600/30 bg-brand-cream p-4 space-y-5"
    >
      <h2 className="console-section-title">
        {t(
          mode === 'create'
            ? 'console.catalog.productForm.createTitle'
            : 'console.catalog.productForm.editTitle',
        )}
      </h2>
      <ErrorBanner error={error} />
      <fieldset disabled={busy} className="space-y-5">
        <section className="space-y-4">
          <h3 className="font-bold">{t('console.catalog.productForm.basics')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('nameEn', { maxLength: 255 })}
            {textField('nameNe', { maxLength: 255 })}
            <Field
              id="product-categoryId"
              label={t('console.catalog.productForm.categoryId')}
              error={fieldError('categoryId')}
            >
              <select
                id="product-categoryId"
                value={draft.categoryId}
                onChange={(event) => set('categoryId', event.target.value)}
                className={inputClassName}
              >
                <option value="">{t('console.catalog.uncategorized')}</option>
                {!categoryKnown ? (
                  <option value={draft.categoryId}>{t('console.catalog.unknownCategory')}</option>
                ) : null}
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {'  '.repeat(category.depth)}
                    {pickLocalized(locale, category.nameEn, category.nameNe)}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              id="product-baseUnit"
              label={t('console.catalog.productForm.baseUnit')}
              hint={t(
                mode === 'create'
                  ? 'console.catalog.productForm.baseUnitHint'
                  : 'console.catalog.productForm.baseUnitLockedHint',
              )}
            >
              <select
                id="product-baseUnit"
                disabled={mode === 'edit'}
                value={draft.baseUnit}
                onChange={(event) =>
                  set('baseUnit', event.target.value as ProductDraft['baseUnit'])
                }
                className={inputClassName}
              >
                {PRODUCT_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`units.${unit}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {textArea('descriptionEn', 5000)}
            {textArea('descriptionNe', 5000)}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {textField('searchKeywords')}
            {textField('origin')}
          </div>
          <div className="flex flex-wrap gap-2">
            {checkbox('isOrganic')}
            {checkbox('isPerishable')}
            {checkbox('isActive')}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="font-bold">{t('console.catalog.productForm.details')}</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            {textField('shelfLifeDays', { inputMode: 'numeric' })}
            {textField('returnWindowHours', { inputMode: 'numeric' })}
            {textField('sortOrder', { inputMode: 'numeric' })}
          </div>
          <div className="flex flex-wrap gap-2">
            {checkbox('isRefundable')}
            {checkbox('isReturnable')}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {textArea('storageNoteEn', 2000)}
            {textArea('storageNoteNe', 2000)}
            {textArea('returnPolicyNoteEn', 2000)}
            {textArea('returnPolicyNoteNe', 2000)}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="font-bold">{t('console.catalog.productForm.images')}</h3>
          {imageError !== null ? (
            <p role="alert" className="text-sm font-medium text-danger-700">
              {imageError}
            </p>
          ) : null}
          <Field
            id="product-image"
            label={t('console.catalog.productForm.mainImage')}
            hint={t('console.catalog.productForm.imageHint')}
            error={fieldError('image')}
          >
            <div className="flex items-center gap-3">
              {draft.image?.url ? (
                // Plain img: uploaded image on an unknown host (preview or API URL).
                <img
                  src={resolveImageUrl(draft.image.url) ?? undefined}
                  alt={t('console.catalog.productForm.imageAlt')}
                  className="h-14 w-14 shrink-0 rounded-[14px] border border-line bg-white object-cover"
                />
              ) : null}
              <label className={`${secondaryButtonClassName} cursor-pointer`}>
                {t(
                  uploading === 'main'
                    ? 'console.catalog.productForm.uploading'
                    : 'console.catalog.productForm.uploadImage',
                )}
                <input
                  id="product-image"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={uploading !== null}
                  onChange={(event) => void pickImage('main', event.target.files?.[0])}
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
                  onChange={(event) => void pickImage('main', event.target.files?.[0])}
                />
              </label>
              {draft.image !== null ? (
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                  onClick={() => set('image', null)}
                >
                  {t('console.catalog.productForm.removeImage')}
                </button>
              ) : null}
            </div>
            <DefaultImagePicker
              kind="products"
              selectedSlug={draft.image?.defaultImage ?? null}
              onSelect={(image) =>
                set('image', { fileKey: null, defaultImage: image.slug, url: image.url })
              }
            />
          </Field>
          <Field
            id="product-extraImages"
            label={t('console.catalog.productForm.extraImages')}
            hint={t('console.catalog.productForm.imageHint')}
            error={fieldError('extraImages')}
          >
            <div className="flex flex-wrap items-center gap-3">
              {draft.extraImages.map((image, index) => (
                <span key={image.fileKey ?? index} className="flex items-center gap-1">
                  {image.url ? (
                    <img
                      src={resolveImageUrl(image.url) ?? undefined}
                      alt={t('console.catalog.productForm.imageAlt')}
                      className="h-14 w-14 shrink-0 rounded-[14px] border border-line bg-white object-cover"
                    />
                  ) : null}
                  <button
                    type="button"
                    aria-label={t('console.catalog.productForm.removeImage')}
                    className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        extraImages: current.extraImages.filter((_, i) => i !== index),
                      }))
                    }
                  >
                    {t('console.catalog.productForm.removeImage')}
                  </button>
                </span>
              ))}
              {draft.extraImages.length < MAX_EXTRA_PRODUCT_IMAGES ? (
                <label className={`${secondaryButtonClassName} cursor-pointer`}>
                  {t(
                    uploading === 'extra'
                      ? 'console.catalog.productForm.uploading'
                      : 'console.catalog.productForm.addExtraImage',
                  )}
                  <input
                    id="product-extraImages"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={uploading !== null}
                    onChange={(event) => void pickImage('extra', event.target.files?.[0])}
                  />
                </label>
              ) : null}
            </div>
          </Field>
        </section>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
          {t(
            busy
              ? mode === 'create'
                ? 'console.catalog.productForm.creating'
                : 'console.catalog.productForm.saving'
              : mode === 'create'
                ? 'console.catalog.productForm.create'
                : 'console.catalog.productForm.save',
          )}
        </button>
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClassName}
          onClick={onCancel}
        >
          {t('console.catalog.cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- variant form -----------------------------------------------------------------

function VariantForm({
  mode,
  initial,
  product,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initial: VariantDraft;
  product: Product;
  onSubmit: (draft: VariantDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<VariantDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VariantDraft, string>>>({});

  const set = <K extends keyof VariantDraft>(field: K, value: VariantDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const fieldError = (field: keyof VariantDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.catalog.validation.${key}`);
  };

  const exact = exactBaseQty(product.baseUnit, draft.unit);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateVariantDraft(draft, product.baseUnit);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped = mapServerFieldErrors(rendered, draft);
      if (rendered.code === 'VARIANT_NAME_TAKEN') mapped.nameEn = 'required';
      if (rendered.code === 'VARIANT_SKU_TAKEN') mapped.sku = 'codeFormat';
      setFieldErrors(mapped);
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  const textField = (
    field: keyof VariantDraft & string,
    options: {
      inputMode?: 'decimal' | 'numeric' | 'text';
      hint?: string;
      maxLength?: number;
      label?: string;
    } = {},
  ) => (
    <Field
      id={`variant-${product.id}-${field}`}
      label={options.label ?? t(`console.catalog.variantForm.${field}`)}
      hint={options.hint}
      error={fieldError(field)}
    >
      <input
        id={`variant-${product.id}-${field}`}
        inputMode={options.inputMode}
        maxLength={options.maxLength}
        aria-invalid={fieldErrors[field] !== undefined}
        value={String(draft[field] ?? '')}
        onChange={(event) => set(field, event.target.value as never)}
        className={inputClassName}
      />
    </Field>
  );

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="rounded-[18px] border border-brand-600/30 bg-white p-4 space-y-4"
    >
      <h2 className="font-bold">
        {t(
          mode === 'create'
            ? 'console.catalog.variantForm.createTitle'
            : 'console.catalog.variantForm.editTitle',
        )}
      </h2>
      <ErrorBanner error={error} />
      <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {textField('nameEn', { maxLength: 100 })}
          {textField('nameNe', { maxLength: 100 })}
          <Field
            id={`variant-${product.id}-unit`}
            label={t('console.catalog.variantForm.unit')}
            error={fieldError('unit')}
          >
            <select
              id={`variant-${product.id}-unit`}
              value={draft.unit}
              onChange={(event) => {
                const unit = event.target.value as VariantDraft['unit'];
                const fixed = exactBaseQty(product.baseUnit, unit);
                setDraft((current) => ({
                  ...current,
                  unit,
                  ...(fixed === null ? {} : { baseQty: fixed }),
                }));
              }}
              className={inputClassName}
            >
              {compatibleVariantUnits(product.baseUnit).map((unit) => (
                <option key={unit} value={unit}>
                  {t(`units.${unit}`)}
                </option>
              ))}
            </select>
          </Field>
          {textField('baseQty', {
            inputMode: 'decimal',
            label: t('console.catalog.variantForm.baseQty', {
              baseUnit: t(`units.${product.baseUnit}`),
            }),
            hint:
              exact === null
                ? t('console.catalog.variantForm.baseQtyHint')
                : t('console.catalog.variantForm.baseQtyConversionHint', {
                    baseQty: formatQuantity(exact),
                    baseUnit: t(`units.${product.baseUnit}`),
                  }),
          })}
          {textField('price', { inputMode: 'decimal' })}
          {textField('mrp', { inputMode: 'decimal' })}
          {textField('minOrderQty', { inputMode: 'decimal' })}
          {textField('qtyStep', { inputMode: 'decimal' })}
          {textField('maxOrderQty', { inputMode: 'decimal' })}
          {textField('weightGrams', { inputMode: 'numeric' })}
          {textField('sku', { maxLength: 100 })}
          {textField('barcode', { maxLength: 100 })}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={draft.allowFractional}
              onChange={(event) => set('allowFractional', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.catalog.variantForm.allowFractional')}
          </label>
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(event) => set('isActive', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.catalog.variantForm.isActive')}
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
          {t(
            busy
              ? mode === 'create'
                ? 'console.catalog.variantForm.creating'
                : 'console.catalog.variantForm.saving'
              : mode === 'create'
                ? 'console.catalog.variantForm.create'
                : 'console.catalog.variantForm.save',
          )}
        </button>
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClassName}
          onClick={onCancel}
        >
          {t('console.catalog.cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- variants panel -----------------------------------------------------------------

function VariantsPanel({
  storeId,
  product,
  canWrite,
  onChanged,
}: {
  storeId: string;
  product: Product;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const { locale, t } = useI18n();
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [editing, setEditing] = useState<'new' | string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await getApiClient().operations.listProductVariants({
        path: { id: storeId, productId: product.id },
        query: { includeInactive: 'true' },
      });
      setVariants(page.items);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale, product.id, storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const afterWrite = async () => {
    setEditing(null);
    setSaved(true);
    await load();
    onChanged();
  };

  const toggleActive = async (variant: Variant) => {
    setBusyId(variant.id);
    setError(null);
    try {
      const api = getApiClient();
      if (variant.isActive) {
        await api.operations.deleteProductVariant({
          path: { id: storeId, productId: product.id, variantId: variant.id },
        });
      } else {
        await api.operations.updateProductVariant({
          path: { id: storeId, productId: product.id, variantId: variant.id },
          body: { isActive: true },
        });
      }
      await afterWrite();
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <ErrorState error={error} onRetry={() => void load()} />
      <SavedNote show={saved} message={t('console.catalog.saved')} />
      {variants === null ? (
        error === null ? (
          <LoadingState message={t('console.catalog.loadingVariants')} />
        ) : null
      ) : variants.length === 0 ? (
        <EmptyState>{t('console.catalog.noVariants')}</EmptyState>
      ) : (
        <ul className="space-y-2">
          {variants.map((variant) => (
            <li
              key={variant.id}
              className="flex flex-wrap items-center gap-3 rounded-[18px] border border-line bg-brand-cream px-4 py-3"
            >
              <span className="min-w-0 break-words font-medium">
                {pickLocalized(locale, variant.nameEn, variant.nameNe)}
              </span>
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-accent-700">
                {t('console.catalog.variantSummary', {
                  price: formatMoney(variant.price, { devanagariDigits: locale === 'ne' }),
                  unit: t(`units.${variant.unit}`),
                  baseQty: formatQuantity(variant.baseQty),
                  baseUnit: t(`units.${product.baseUnit}`),
                })}
              </span>
              <StatusBadge tone={variant.isActive ? 'ok' : 'muted'}>
                {t(variant.isActive ? 'console.catalog.active' : 'console.catalog.inactive')}
              </StatusBadge>
              {canWrite ? (
                <span className="ml-auto flex flex-wrap gap-1">
                  <button
                    type="button"
                    disabled={busyId !== null}
                    className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                    onClick={() => {
                      setEditing(variant.id);
                      setSaved(false);
                    }}
                  >
                    {t('console.catalog.editVariant')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                    onClick={() => void toggleActive(variant)}
                  >
                    {t(
                      variant.isActive
                        ? 'console.catalog.deactivateVariant'
                        : 'console.catalog.reactivateVariant',
                    )}
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canWrite && editing === 'new' ? (
        <VariantForm
          mode="create"
          initial={emptyVariantDraft(product.baseUnit)}
          product={product}
          onCancel={() => setEditing(null)}
          onSubmit={async (draft) => {
            await getApiClient().operations.createProductVariant({
              path: { id: storeId, productId: product.id },
              body: buildCreateVariantBody(draft),
            });
            await afterWrite();
          }}
        />
      ) : canWrite && editing !== null && variants !== null ? (
        (() => {
          const variant = variants.find((candidate) => candidate.id === editing);
          if (variant === undefined) return null;
          return (
            <VariantForm
              key={variant.id}
              mode="edit"
              initial={variantDraftFrom(variant)}
              product={product}
              onCancel={() => setEditing(null)}
              onSubmit={async (draft) => {
                await getApiClient().operations.updateProductVariant({
                  path: { id: storeId, productId: product.id, variantId: variant.id },
                  body: buildUpdateVariantBody(draft),
                });
                await afterWrite();
              }}
            />
          );
        })()
      ) : canWrite ? (
        <button
          type="button"
          className={secondaryButtonClassName}
          onClick={() => {
            setEditing('new');
            setSaved(false);
          }}
        >
          {t('console.catalog.addVariant')}
        </button>
      ) : null}
    </div>
  );
}

// ---- catalog screen -------------------------------------------------------------------

function CatalogInner({
  store,
  membership,
}: {
  store: Store;
  membership: StoreMembershipRole | null;
}) {
  const { locale, t } = useI18n();
  const canWrite = canWriteCatalog(membership);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [categories, setCategories] = useState<FlatCategory[]>([]);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [actionError, setActionError] = useState<RenderedApiError | null>(null);
  // Shell search lands here as ?q= (redesign Phase D).
  const initialQuery = useSearchParams().get('q') ?? '';
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [categoryId, setCategoryId] = useState('');
  const [editing, setEditing] = useState<'new' | string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listStoreProducts({
        path: { id: store.id },
        query: {
          limit: PAGE_SIZE,
          includeInactive: 'true',
          ...(cursor === undefined ? {} : { cursor }),
          ...(query.trim() === '' ? {} : { q: query.trim() }),
          ...(categoryId === '' ? {} : { categoryId }),
        },
      });
      setNextCursor(page.nextCursor);
      setProducts((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [categoryId, query, store.id],
  );

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      await load();
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [load, locale]);

  useEffect(() => {
    setProducts(null);
    void reload();
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.getCategoryTree()
      .then((tree) => {
        if (!cancelled) setCategories(flattenCategories(tree));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const categoryName = (product: Product): string => {
    if (product.categoryId === null) return t('console.catalog.uncategorized');
    const category = categories.find((candidate) => candidate.id === product.categoryId);
    return category === undefined
      ? t('console.catalog.unknownCategory')
      : pickLocalized(locale, category.nameEn, category.nameNe);
  };

  const deleteProduct = async (product: Product) => {
    setBusy(true);
    setActionError(null);
    try {
      await getApiClient().operations.deleteProduct({
        path: { id: store.id, productId: product.id },
      });
      setConfirmDeleteId(null);
      if (expandedId === product.id) setExpandedId(null);
      if (editing === product.id) setEditing(null);
      setSaved(true);
      await reload();
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const filtered = query.trim() !== '' || categoryId !== '';

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="console-page-title">{t('console.catalog.title')}</h1>
          <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
            {pickLocalized(locale, store.nameEn, store.nameNe)}
          </span>
        </div>
        {canWrite && editing === null ? (
          <button
            type="button"
            className="sheet-btn-primary min-h-11"
            onClick={() => {
              setEditing('new');
              setSaved(false);
            }}
          >
            {t('console.catalog.addProduct')}
          </button>
        ) : null}
      </header>

      {!canWrite ? (
        <p className="rounded-[18px] border border-line bg-brand-cream px-4 py-3 text-sm font-medium text-ink-muted">
          {t('console.catalog.readOnlyNotice')}
        </p>
      ) : null}

      <SavedNote show={saved} message={t('console.catalog.saved')} />
      <ErrorBanner error={actionError} />

      {canWrite && editing === 'new' ? (
        <ProductForm
          mode="create"
          initial={emptyProductDraft()}
          categories={categories}
          onCancel={() => setEditing(null)}
          onSubmit={async (draft) => {
            const created = await getApiClient().operations.createProduct({
              path: { id: store.id },
              body: buildCreateProductBody(draft),
            });
            setEditing(null);
            setSaved(true);
            setExpandedId(created.id);
            await reload();
          }}
        />
      ) : null}

      <section className="console-card space-y-4 p-5 sm:p-6">
        <form
          className="flex flex-wrap items-end gap-3 [&>*]:min-w-0 [&>*]:flex-1 sm:[&>*]:flex-none"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(searchInput);
          }}
        >
          <Field id="catalog-search" label={t('console.catalog.searchLabel')}>
            <input
              id="catalog-search"
              type="search"
              maxLength={100}
              placeholder={t('console.catalog.searchPlaceholder')}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="catalog-category" label={t('console.catalog.categoryFilter')}>
            <select
              id="catalog-category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className={inputClassName}
            >
              <option value="">{t('console.catalog.allCategories')}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {'  '.repeat(category.depth)}
                  {pickLocalized(locale, category.nameEn, category.nameNe)}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={secondaryButtonClassName}>
            {t('common.search')}
          </button>
        </form>

        {loadError !== null ? (
          <ErrorState error={loadError} onRetry={() => void reload()} />
        ) : products === null ? (
          <LoadingState message={t('console.catalog.loading')} />
        ) : products.length === 0 ? (
          <EmptyState>
            {t(filtered ? 'console.catalog.emptyFiltered' : 'console.catalog.empty')}
          </EmptyState>
        ) : (
          <>
            <ul className="space-y-3">
              {products.map((product) => (
                <li
                  key={product.id}
                  className="space-y-3 rounded-[18px] border border-line bg-white px-4 py-3 transition hover:border-brand-600/40 hover:bg-brand-50/40"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    {product.imageUrl ? (
                      <img
                        src={resolveImageUrl(product.imageUrl) ?? undefined}
                        alt={t('console.catalog.productForm.imageAlt')}
                        className="h-14 w-14 shrink-0 rounded-[18px] border border-line bg-white object-cover"
                      />
                    ) : null}
                    <div className="min-w-0 flex-1 basis-52">
                      <p className="break-words font-bold">
                        {pickLocalized(locale, product.nameEn, product.nameNe)}
                        <span className="ml-2 text-sm font-medium text-ink-muted">
                          {locale === 'ne' ? product.nameEn : product.nameNe}
                        </span>
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-ink">
                          {categoryName(product)}
                        </span>
                        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-ink">
                          {t('console.catalog.stockUnit', { unit: t(`units.${product.baseUnit}`) })}
                        </span>
                        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-accent-700">
                          {product.minVariantPrice === null
                            ? t('console.catalog.noVariantPrice')
                            : t('console.catalog.fromPrice', {
                                price: formatMoney(product.minVariantPrice, {
                                  devanagariDigits: locale === 'ne',
                                }),
                              })}
                        </span>
                      </div>
                    </div>
                    <StatusBadge tone={product.isActive ? 'ok' : 'muted'}>
                      {t(product.isActive ? 'console.catalog.active' : 'console.catalog.inactive')}
                    </StatusBadge>
                    <StatusBadge tone={product.inStock ? 'ok' : 'danger'}>
                      {t(
                        product.inStock ? 'console.catalog.inStock' : 'console.catalog.outOfStock',
                      )}
                    </StatusBadge>
                    <span className="ml-auto flex flex-wrap gap-1">
                      <button
                        type="button"
                        aria-expanded={expandedId === product.id}
                        className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                        onClick={() =>
                          setExpandedId((current) => (current === product.id ? null : product.id))
                        }
                      >
                        {t(
                          expandedId === product.id
                            ? 'console.catalog.hideVariants'
                            : 'console.catalog.variants',
                        )}
                      </button>
                      {canWrite ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                            onClick={() => {
                              setEditing(product.id);
                              setSaved(false);
                            }}
                          >
                            {t('console.catalog.editProduct')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                            onClick={() => setConfirmDeleteId(product.id)}
                          >
                            {t('console.catalog.deleteProduct')}
                          </button>
                        </>
                      ) : null}
                    </span>
                  </div>

                  {confirmDeleteId === product.id ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center gap-3 rounded-[18px] border border-danger-600/40 bg-danger-50 px-4 py-3 text-sm text-danger-700"
                    >
                      <p>
                        {t('console.catalog.confirmDeleteProduct', {
                          name: pickLocalized(locale, product.nameEn, product.nameNe),
                        })}
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        className="sheet-btn-danger min-h-11"
                        onClick={() => void deleteProduct(product)}
                      >
                        {t('console.catalog.confirmDelete')}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="sheet-btn-secondary min-h-11"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {t('console.catalog.cancel')}
                      </button>
                    </div>
                  ) : null}

                  {canWrite && editing === product.id ? (
                    <ProductForm
                      key={product.id}
                      mode="edit"
                      initial={productDraftFrom(product)}
                      categories={categories}
                      onCancel={() => setEditing(null)}
                      onSubmit={async (draft) => {
                        await getApiClient().operations.updateProduct({
                          path: { id: store.id, productId: product.id },
                          body: buildUpdateProductBody(draft),
                        });
                        setEditing(null);
                        setSaved(true);
                        await reload();
                      }}
                    />
                  ) : null}

                  {expandedId === product.id ? (
                    <VariantsPanel
                      storeId={store.id}
                      product={product}
                      canWrite={canWrite}
                      onChanged={() => void reload()}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
            {nextCursor !== null ? (
              <button
                type="button"
                disabled={loadingMore}
                className={secondaryButtonClassName}
                onClick={() => {
                  setLoadingMore(true);
                  void load(nextCursor)
                    .catch((caught: unknown) => setLoadError(renderApiError(caught, locale)))
                    .finally(() => setLoadingMore(false));
                }}
              >
                {t(loadingMore ? 'console.catalog.loadingMore' : 'console.catalog.loadMore')}
              </button>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

export function Catalog() {
  const { membership } = useSession();
  const { store, panel } = useStoreSection('catalog');
  if (store === null) return panel;
  return <CatalogInner key={store.id} store={store} membership={membership} />;
}
