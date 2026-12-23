'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { resolveImageUrl } from '../lib/default-images';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  buildCategoryTree,
  buildCreateCategoryBody,
  buildUpdateCategoryBody,
  categoryDraftFrom,
  categoryParentOptions,
  emptyCategoryDraft,
  flattenCategoryTree,
  validateCategoryDraft,
  type Category,
  type CategoryDraft,
  type CategoryFieldErrors,
} from '../lib/platform';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import { ActionButton, AdminPageHeader, DecisionConfirm, useAdminSection } from './admin-shared';
import {
  PlatformImageField,
  isAcceptablePlatformImage,
  uploadPlatformImage,
} from './admin-platform-shared';
import { DefaultImagePicker } from './default-image-picker';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Category tree editor (T9.08, on T3.05): the whole flat admin list
 * walked once (keyset pages) and rendered as the three-level tree.
 * Create/edit with bilingual names, slug handling as the API judges
 * it, a parent picker that only offers cycle/depth-safe parents,
 * sort order, active flag and the `category_image` upload.
 * Deactivate is the DELETE (never a row delete) and confirms with
 * its subtree consequence; reactivation is the PATCH back.
 */

type FormState =
  | { mode: 'create'; draft: CategoryDraft }
  | { mode: 'edit'; category: Category; draft: CategoryDraft }
  | null;

type Decision = { kind: 'deactivate' | 'reactivate'; category: Category } | null;

export function AdminCategories() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(null);
  const [decision, setDecision] = useState<Decision>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const all: Category[] = [];
      let cursor: string | undefined;
      // The tree is small by construction (three levels); walk the
      // keyset pages whole, bounded so a runaway list cannot spin.
      for (let page = 0; page < 50; page += 1) {
        const result = await getApiClient().operations.listAdminCategories({
          query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
        });
        all.push(...result.items);
        if (result.nextCursor === null) break;
        cursor = result.nextCursor;
      }
      setCategories(all);
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return panel;

  const nameOf = (category: Category) => pickLocalized(locale, category.nameEn, category.nameNe);
  const nodes = categories === null ? [] : flattenCategoryTree(buildCategoryTree(categories));

  const afterSave = async (message: string) => {
    setForm(null);
    setDecision(null);
    setSavedMessage(message);
    await load();
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.platform')}
        title={t('console.platform.categories.title')}
        subtitle={t('console.platform.categories.subtitle')}
      />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      <ErrorState error={loadError} onRetry={() => void load()} />

      <div>
        <button
          type="button"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          onClick={() => {
            setSavedMessage(null);
            setDecision(null);
            setForm({ mode: 'create', draft: emptyCategoryDraft() });
          }}
        >
          {t('console.platform.categories.newCategory')}
        </button>
      </div>

      {form !== null && categories !== null ? (
        <CategoryForm
          key={form.mode === 'edit' ? form.category.id : `create-${form.draft.parentId ?? 'root'}`}
          form={form}
          categories={categories}
          onCancel={() => setForm(null)}
          onSaved={afterSave}
        />
      ) : null}

      {categories === null ? (
        loadError === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.platform.common.loading')}
          </p>
        ) : null
      ) : nodes.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('console.platform.common.empty')}</p>
      ) : (
        <ul className="space-y-2">
          {nodes.map((node) => {
            const category = node.category;
            const name = nameOf(category);
            return (
              <li
                key={category.id}
                className="console-card p-4"
                style={{ marginLeft: `${(node.depth - 1) * 1.5}rem` }}
              >
                <div className="flex flex-wrap items-center gap-3">
                  {category.imageUrl !== null ? (
                    // Plain img: uploaded image on an unknown host.
                    <img
                      src={resolveImageUrl(category.imageUrl) ?? undefined}
                      alt={name}
                      className="h-10 w-14 rounded-lg border border-line object-cover"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {name}{' '}
                      <span className="text-xs font-medium text-ink-muted">
                        {t('console.platform.categories.level', {
                          depth: fmt.digits(String(node.depth)),
                        })}
                      </span>
                    </p>
                    <p className="text-xs text-ink-muted">
                      {category.slug}
                      {' · '}
                      {t('console.platform.categories.sortOrder')}{' '}
                      {fmt.digits(String(category.sortOrder))}
                    </p>
                  </div>
                  <StatusBadge tone={category.isActive ? 'ok' : 'muted'}>
                    {t(
                      category.isActive
                        ? 'console.platform.common.active'
                        : 'console.platform.common.inactive',
                    )}
                  </StatusBadge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.platform.common.edit')}
                    onClick={() => {
                      setSavedMessage(null);
                      setDecision(null);
                      setForm({
                        mode: 'edit',
                        category,
                        draft: categoryDraftFrom(category),
                      });
                    }}
                  />
                  {node.depth < 3 ? (
                    <ActionButton
                      label={t('console.platform.categories.newChild')}
                      onClick={() => {
                        setSavedMessage(null);
                        setDecision(null);
                        setForm({ mode: 'create', draft: emptyCategoryDraft(category.id) });
                      }}
                    />
                  ) : null}
                  {category.isActive ? (
                    <ActionButton
                      danger
                      label={t('console.platform.categories.deactivate')}
                      onClick={() => setDecision({ kind: 'deactivate', category })}
                    />
                  ) : (
                    <ActionButton
                      label={t('console.platform.categories.reactivate')}
                      onClick={() => setDecision({ kind: 'reactivate', category })}
                    />
                  )}
                </div>
                {decision !== null && decision.category.id === category.id ? (
                  <DecisionConfirm
                    title={t(
                      decision.kind === 'deactivate'
                        ? 'console.platform.categories.confirmDeactivateTitle'
                        : 'console.platform.categories.confirmReactivateTitle',
                      { name },
                    )}
                    help={t(
                      decision.kind === 'deactivate'
                        ? 'console.platform.categories.confirmDeactivateHelp'
                        : 'console.platform.categories.confirmReactivateHelp',
                    )}
                    confirmLabel={t(
                      decision.kind === 'deactivate'
                        ? 'console.platform.categories.deactivate'
                        : 'console.platform.categories.reactivate',
                    )}
                    danger={decision.kind === 'deactivate'}
                    reason="none"
                    onCancel={() => setDecision(null)}
                    onConfirm={async () => {
                      if (decision.kind === 'deactivate') {
                        await getApiClient().operations.deactivateCategory({
                          path: { id: category.id },
                        });
                        await afterSave(
                          t('console.platform.categories.savedDeactivated', { name }),
                        );
                      } else {
                        await getApiClient().operations.updateCategory({
                          path: { id: category.id },
                          body: { isActive: true },
                        });
                        await afterSave(
                          t('console.platform.categories.savedReactivated', { name }),
                        );
                      }
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CategoryForm({
  form,
  categories,
  onCancel,
  onSaved,
}: {
  form: Exclude<FormState, null>;
  categories: Category[];
  onCancel: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<CategoryDraft>(form.draft);
  const [fieldErrors, setFieldErrors] = useState<CategoryFieldErrors>({});
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const editingId = form.mode === 'edit' ? form.category.id : null;
  const parents = categoryParentOptions(categories, editingId);
  const set = <K extends keyof CategoryDraft>(field: K, value: CategoryDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const fieldError = (field: keyof CategoryFieldErrors): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.platform.categories.validation.${key}`);
  };

  const pickImage = async (file: File) => {
    if (!isAcceptablePlatformImage(file)) {
      setImageError(t('console.platform.common.imageInvalid'));
      return;
    }
    setImageError(null);
    setUploading(true);
    try {
      const uploaded = await uploadPlatformImage(file, 'category_image');
      setDraft((current) => ({
        ...current,
        imageFileKey: uploaded.fileKey,
        defaultImage: null,
        imagePreview: uploaded.publicUrl ?? URL.createObjectURL(file),
      }));
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setUploading(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateCategoryDraft(draft, categories, editingId);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (form.mode === 'create') {
        const created = await getApiClient().operations.createCategory({
          body: buildCreateCategoryBody(draft),
        });
        await onSaved(
          t('console.platform.categories.savedCreated', {
            name: pickLocalized(locale, created.nameEn, created.nameNe),
          }),
        );
      } else {
        const body = buildUpdateCategoryBody(draft, form.category);
        if (Object.keys(body).length === 0) {
          setNotice(t('console.platform.common.noChanges'));
          return;
        }
        const updated = await getApiClient().operations.updateCategory({
          path: { id: form.category.id },
          body,
        });
        await onSaved(
          t('console.platform.categories.savedUpdated', {
            name: pickLocalized(locale, updated.nameEn, updated.nameNe),
          }),
        );
      }
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card"
    >
      <h2 className="text-base font-bold">
        {form.mode === 'create'
          ? t('console.platform.categories.createTitle')
          : t('console.platform.categories.editTitle', {
              name: pickLocalized(locale, form.category.nameEn, form.category.nameNe),
            })}
      </h2>
      <ErrorBanner error={error} />
      {notice !== null ? (
        <p role="status" className="text-sm font-medium text-ink-muted">
          {notice}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="category-name-en"
          label={t('console.platform.categories.nameEn')}
          error={fieldError('nameEn')}
        >
          <input
            id="category-name-en"
            maxLength={100}
            value={draft.nameEn}
            onChange={(event) => set('nameEn', event.target.value)}
            aria-invalid={fieldErrors.nameEn !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="category-name-ne"
          label={t('console.platform.categories.nameNe')}
          error={fieldError('nameNe')}
        >
          <input
            id="category-name-ne"
            maxLength={100}
            value={draft.nameNe}
            onChange={(event) => set('nameNe', event.target.value)}
            aria-invalid={fieldErrors.nameNe !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="category-slug"
          label={t('console.platform.categories.slug')}
          hint={t(
            form.mode === 'create'
              ? 'console.platform.categories.slugHelpCreate'
              : 'console.platform.categories.slugHelpEdit',
          )}
          error={fieldError('slug')}
        >
          <input
            id="category-slug"
            autoComplete="off"
            maxLength={80}
            value={draft.slug}
            onChange={(event) => set('slug', event.target.value)}
            aria-invalid={fieldErrors.slug !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="category-parent"
          label={t('console.platform.categories.parent')}
          hint={t('console.platform.categories.parentHelp')}
          error={fieldError('parentId')}
        >
          <select
            id="category-parent"
            value={draft.parentId ?? ''}
            onChange={(event) =>
              set('parentId', event.target.value === '' ? null : event.target.value)
            }
            className={inputClassName}
          >
            <option value="">{t('console.platform.categories.parentRoot')}</option>
            {parents.map((node) => {
              const indent = '— '.repeat(node.depth - 1);
              const label = pickLocalized(locale, node.category.nameEn, node.category.nameNe);
              const optionLabel = indent + label;
              return (
                <option key={node.category.id} value={node.category.id}>
                  {optionLabel}
                </option>
              );
            })}
          </select>
        </Field>
        <Field
          id="category-sort"
          label={t('console.platform.categories.sortOrder')}
          hint={t('console.platform.categories.sortHelp')}
          error={fieldError('sortOrder')}
        >
          <input
            id="category-sort"
            inputMode="numeric"
            autoComplete="off"
            value={draft.sortOrder}
            onChange={(event) => set('sortOrder', event.target.value)}
            aria-invalid={fieldErrors.sortOrder !== undefined}
            className={inputClassName}
          />
        </Field>
        <div className="flex items-end pb-2">
          <label htmlFor="category-active" className="flex items-center gap-2 text-sm font-medium">
            <input
              id="category-active"
              type="checkbox"
              checked={draft.isActive}
              onChange={(event) => set('isActive', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.platform.categories.isActive')}
          </label>
        </div>
      </div>
      <PlatformImageField
        id="category-image"
        label={t('console.platform.categories.image')}
        help={t('console.platform.categories.imageHelp')}
        preview={draft.imagePreview}
        uploading={uploading}
        error={imageError}
        removable
        onPick={(file) => void pickImage(file)}
        onRemove={() =>
          setDraft((current) => ({
            ...current,
            imageFileKey: null,
            defaultImage: null,
            imagePreview: null,
          }))
        }
      />
      <DefaultImagePicker
        kind="categories"
        selectedSlug={draft.defaultImage}
        onSelect={(image) =>
          setDraft((current) => ({
            ...current,
            imageFileKey: null,
            defaultImage: image.slug,
            imagePreview: image.url,
          }))
        }
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || uploading}
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {t(busy ? 'console.admin.common.working' : 'common.save')}
        </button>
        <button type="button" onClick={onCancel} className={secondaryButtonClassName}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
