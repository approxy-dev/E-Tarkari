'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { resolveImageUrl } from '../lib/default-images';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  BANNER_LINK_TYPES,
  BANNER_STATES,
  bannerDraftFrom,
  buildCreateBannerBody,
  buildUpdateBannerBody,
  emptyBannerDraft,
  validateBannerDraft,
  type Banner,
  type BannerDraft,
  type BannerFieldErrors,
  type BannerLinkType,
  type BannerState,
  type Category,
} from '../lib/platform';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import {
  PlatformImageField,
  isAcceptablePlatformImage,
  uploadPlatformImage,
} from './admin-platform-shared';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Banner management (T9.08, on T7.03): bilingual titles, the
 * `banner_image` grant → PUT → confirm upload (attached by upload
 * id, replaceable but never clearable), the link pair judged as the
 * API judges it (entity UUID / https URL / none), Kathmandu window
 * bounds, sort order and the active switch. Deactivate is the
 * reversible path and confirms; delete removes the row and
 * confirms harder. The list filters by derived state and link type
 * and pages by cursor.
 */

const PAGE_SIZE = 20;

const STATE_TONES: Record<BannerState, 'ok' | 'warn' | 'danger' | 'muted'> = {
  live: 'ok',
  scheduled: 'warn',
  expired: 'muted',
  inactive: 'danger',
};

type FormState =
  | { mode: 'create'; draft: BannerDraft }
  | { mode: 'edit'; banner: Banner; draft: BannerDraft }
  | null;

type Decision = { kind: 'deactivate' | 'activate' | 'delete'; banner: Banner } | null;

export function AdminBanners() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [stateFilter, setStateFilter] = useState<'' | BannerState>('');
  const [linkFilter, setLinkFilter] = useState<'' | BannerLinkType>('');
  const [banners, setBanners] = useState<Banner[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);

  const load = useCallback(
    async (cursor?: string) => {
      try {
        const page = await getApiClient().operations.listAdminBanners({
          query: {
            limit: PAGE_SIZE,
            ...(stateFilter === '' ? {} : { state: stateFilter }),
            ...(linkFilter === '' ? {} : { linkType: linkFilter }),
            ...(cursor === undefined ? {} : { cursor }),
          },
        });
        setBanners((current) =>
          cursor === undefined ? page.items : [...(current ?? []), ...page.items],
        );
        setNextCursor(page.nextCursor);
        setLoadError(null);
      } catch (caught) {
        setLoadError(renderApiError(caught, locale));
      }
    },
    [stateFilter, linkFilter, locale],
  );

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Categories feed the link-target picker for category links.
  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      try {
        const all: Category[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 50; page += 1) {
          const result = await getApiClient().operations.listAdminCategories({
            query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
          });
          all.push(...result.items);
          if (result.nextCursor === null) break;
          cursor = result.nextCursor;
        }
        setCategories(all);
      } catch {
        // The picker falls back to a UUID input; the banner list is
        // the screen's job and reports its own errors.
        setCategories([]);
      }
    })();
  }, [allowed]);

  if (!allowed) return panel;

  const titleOf = (banner: Banner) => pickLocalized(locale, banner.titleEn, banner.titleNe);
  const afterSave = async (message: string) => {
    setForm(null);
    setDecision(null);
    setSavedMessage(message);
    await load();
  };
  const windowLabel = (banner: Banner): string => {
    if (banner.startsAt === null && banner.endsAt === null) {
      return t('console.platform.banners.windowOpen');
    }
    if (banner.startsAt !== null && banner.endsAt !== null) {
      return t('console.platform.banners.windowRange', {
        starts: fmt.timestamp(banner.startsAt),
        ends: fmt.timestamp(banner.endsAt),
      });
    }
    return banner.startsAt !== null
      ? t('console.platform.banners.windowFrom', { starts: fmt.timestamp(banner.startsAt) })
      : t('console.platform.banners.windowUntil', {
          ends: fmt.timestamp(banner.endsAt ?? ''),
        });
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.platform')}
        title={t('console.platform.banners.title')}
        subtitle={t('console.platform.banners.subtitle')}
      />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      <ErrorState error={loadError} onRetry={() => void load()} />

      <div className="flex flex-wrap items-end gap-3">
        <button
          type="button"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          onClick={() => {
            setSavedMessage(null);
            setDecision(null);
            setForm({ mode: 'create', draft: emptyBannerDraft() });
          }}
        >
          {t('console.platform.banners.newBanner')}
        </button>
        <FilterSelect
          id="banner-state-filter"
          label={t('console.platform.banners.filterState')}
          value={stateFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...BANNER_STATES.map((state) => ({
              value: state,
              label: t(`console.platform.banners.state.${state}`),
            })),
          ]}
          onChange={(value) => setStateFilter(value as '' | BannerState)}
        />
        <FilterSelect
          id="banner-link-filter"
          label={t('console.platform.banners.filterLinkType')}
          value={linkFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...BANNER_LINK_TYPES.map((linkType) => ({
              value: linkType,
              label: t(`console.platform.banners.linkTypeOption.${linkType}`),
            })),
          ]}
          onChange={(value) => setLinkFilter(value as '' | BannerLinkType)}
        />
      </div>

      {form !== null ? (
        <BannerForm
          key={form.mode === 'edit' ? form.banner.id : 'create'}
          form={form}
          categories={categories}
          onCancel={() => setForm(null)}
          onSaved={afterSave}
        />
      ) : null}

      {banners === null ? (
        loadError === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.platform.common.loading')}
          </p>
        ) : null
      ) : banners.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {t(
            stateFilter === '' && linkFilter === ''
              ? 'console.platform.common.empty'
              : 'console.platform.banners.emptyFiltered',
          )}
        </p>
      ) : (
        <ul className="space-y-2">
          {banners.map((banner) => {
            const name = titleOf(banner);
            return (
              <li key={banner.id} className="console-card p-4">
                <div className="flex flex-wrap items-center gap-3">
                  {banner.imageUrl !== null ? (
                    // Plain img: uploaded image on an unknown host.
                    <img
                      src={resolveImageUrl(banner.imageUrl) ?? undefined}
                      alt={name}
                      className="h-12 w-20 rounded-lg border border-line object-cover"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{name}</p>
                    <p className="text-xs text-ink-muted">
                      {t(`console.platform.banners.linkTypeOption.${banner.linkType}`)}
                      {banner.linkTarget !== null ? ` · ${banner.linkTarget}` : ''}
                      {' · '}
                      {t('console.platform.banners.sortOrder')}{' '}
                      {fmt.digits(String(banner.sortOrder))}
                      {' · '}
                      {windowLabel(banner)}
                    </p>
                  </div>
                  <StatusBadge tone={STATE_TONES[banner.state]}>
                    {t(`console.platform.banners.state.${banner.state}`)}
                  </StatusBadge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.platform.common.edit')}
                    onClick={() => {
                      setSavedMessage(null);
                      setDecision(null);
                      setForm({ mode: 'edit', banner, draft: bannerDraftFrom(banner) });
                    }}
                  />
                  {banner.isActive ? (
                    <ActionButton
                      danger
                      label={t('console.platform.banners.deactivate')}
                      onClick={() => setDecision({ kind: 'deactivate', banner })}
                    />
                  ) : (
                    <ActionButton
                      label={t('console.platform.banners.activate')}
                      onClick={() => setDecision({ kind: 'activate', banner })}
                    />
                  )}
                  <ActionButton
                    danger
                    label={t('console.platform.banners.delete')}
                    onClick={() => setDecision({ kind: 'delete', banner })}
                  />
                </div>
                {decision !== null && decision.banner.id === banner.id ? (
                  <DecisionConfirm
                    title={t(
                      decision.kind === 'delete'
                        ? 'console.platform.banners.confirmDeleteTitle'
                        : decision.kind === 'deactivate'
                          ? 'console.platform.banners.confirmDeactivateTitle'
                          : 'console.platform.banners.confirmActivateTitle',
                      { name },
                    )}
                    help={t(
                      decision.kind === 'delete'
                        ? 'console.platform.banners.confirmDeleteHelp'
                        : decision.kind === 'deactivate'
                          ? 'console.platform.banners.confirmDeactivateHelp'
                          : 'console.platform.banners.confirmActivateHelp',
                    )}
                    confirmLabel={t(
                      decision.kind === 'delete'
                        ? 'console.platform.banners.delete'
                        : decision.kind === 'deactivate'
                          ? 'console.platform.banners.deactivate'
                          : 'console.platform.banners.activate',
                    )}
                    danger={decision.kind !== 'activate'}
                    reason="none"
                    onCancel={() => setDecision(null)}
                    onConfirm={async () => {
                      if (decision.kind === 'delete') {
                        await getApiClient().operations.deleteBanner({
                          path: { id: banner.id },
                        });
                        await afterSave(t('console.platform.banners.savedDeleted', { name }));
                      } else {
                        await getApiClient().operations.updateBanner({
                          path: { id: banner.id },
                          body: { isActive: decision.kind === 'activate' },
                        });
                        await afterSave(
                          t(
                            decision.kind === 'activate'
                              ? 'console.platform.banners.savedActivated'
                              : 'console.platform.banners.savedDeactivated',
                            { name },
                          ),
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
      <LoadMoreButton
        nextCursor={nextCursor}
        loading={loadingMore}
        onLoadMore={() => {
          if (nextCursor === null) return;
          setLoadingMore(true);
          void load(nextCursor).finally(() => setLoadingMore(false));
        }}
      />
    </div>
  );
}

function BannerForm({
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
  const [draft, setDraft] = useState<BannerDraft>(form.draft);
  const [fieldErrors, setFieldErrors] = useState<BannerFieldErrors>({});
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const set = <K extends keyof BannerDraft>(field: K, value: BannerDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const fieldError = (field: keyof BannerFieldErrors): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.platform.banners.validation.${key}`);
  };

  const pickImage = async (file: File) => {
    if (!isAcceptablePlatformImage(file)) {
      setImageError(t('console.platform.common.imageInvalid'));
      return;
    }
    setImageError(null);
    setUploading(true);
    try {
      const uploaded = await uploadPlatformImage(file, 'banner_image');
      setDraft((current) => ({
        ...current,
        imageUploadId: uploaded.uploadId,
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
    const errors = validateBannerDraft(draft, form.mode);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (form.mode === 'create') {
        const created = await getApiClient().operations.createBanner({
          body: buildCreateBannerBody(draft),
        });
        await onSaved(
          t('console.platform.banners.savedCreated', {
            name: pickLocalized(locale, created.titleEn, created.titleNe),
          }),
        );
      } else {
        const body = buildUpdateBannerBody(draft, form.banner);
        if (Object.keys(body).length === 0) {
          setNotice(t('console.platform.common.noChanges'));
          return;
        }
        const updated = await getApiClient().operations.updateBanner({
          path: { id: form.banner.id },
          body,
        });
        await onSaved(
          t('console.platform.banners.savedUpdated', {
            name: pickLocalized(locale, updated.titleEn, updated.titleNe),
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
          ? t('console.platform.banners.createTitle')
          : t('console.platform.banners.editTitle', {
              name: pickLocalized(locale, form.banner.titleEn, form.banner.titleNe),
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
          id="banner-title-en"
          label={t('console.platform.banners.titleEn')}
          error={fieldError('titleEn')}
        >
          <input
            id="banner-title-en"
            maxLength={150}
            value={draft.titleEn}
            onChange={(event) => set('titleEn', event.target.value)}
            aria-invalid={fieldErrors.titleEn !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="banner-title-ne"
          label={t('console.platform.banners.titleNe')}
          error={fieldError('titleNe')}
        >
          <input
            id="banner-title-ne"
            maxLength={150}
            value={draft.titleNe}
            onChange={(event) => set('titleNe', event.target.value)}
            aria-invalid={fieldErrors.titleNe !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field id="banner-link-type" label={t('console.platform.banners.linkType')}>
          <select
            id="banner-link-type"
            value={draft.linkType}
            onChange={(event) => {
              const linkType = event.target.value as BannerLinkType;
              setDraft((current) => ({
                ...current,
                linkType,
                linkTarget: linkType === 'none' ? '' : current.linkTarget,
              }));
            }}
            className={inputClassName}
          >
            {BANNER_LINK_TYPES.map((linkType) => (
              <option key={linkType} value={linkType}>
                {t(`console.platform.banners.linkTypeOption.${linkType}`)}
              </option>
            ))}
          </select>
        </Field>
        {draft.linkType !== 'none' ? (
          <Field
            id="banner-link-target"
            label={t('console.platform.banners.linkTarget')}
            hint={t(
              draft.linkType === 'url'
                ? 'console.platform.banners.linkTargetHelpUrl'
                : 'console.platform.banners.linkTargetHelpEntity',
            )}
            error={fieldError('linkTarget')}
          >
            {draft.linkType === 'category' && categories.length > 0 ? (
              <select
                id="banner-link-target"
                value={draft.linkTarget}
                onChange={(event) => set('linkTarget', event.target.value)}
                aria-invalid={fieldErrors.linkTarget !== undefined}
                className={inputClassName}
              >
                <option value="">{t('console.admin.common.filterAll')}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {pickLocalized(locale, category.nameEn, category.nameNe)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="banner-link-target"
                autoComplete="off"
                maxLength={2048}
                value={draft.linkTarget}
                onChange={(event) => set('linkTarget', event.target.value)}
                aria-invalid={fieldErrors.linkTarget !== undefined}
                className={inputClassName}
              />
            )}
          </Field>
        ) : null}
        <Field
          id="banner-sort"
          label={t('console.platform.banners.sortOrder')}
          hint={t('console.platform.banners.sortHelp')}
          error={fieldError('sortOrder')}
        >
          <input
            id="banner-sort"
            inputMode="numeric"
            autoComplete="off"
            value={draft.sortOrder}
            onChange={(event) => set('sortOrder', event.target.value)}
            aria-invalid={fieldErrors.sortOrder !== undefined}
            className={inputClassName}
          />
        </Field>
        <div className="flex items-end pb-2">
          <label htmlFor="banner-active" className="flex items-center gap-2 text-sm font-medium">
            <input
              id="banner-active"
              type="checkbox"
              checked={draft.isActive}
              onChange={(event) => set('isActive', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.platform.banners.isActive')}
          </label>
        </div>
        <Field
          id="banner-starts"
          label={t('console.platform.banners.startsAt')}
          hint={t('console.platform.banners.windowHelp')}
          error={fieldError('startsAt')}
        >
          <input
            id="banner-starts"
            type="datetime-local"
            value={draft.startsAt}
            onChange={(event) => set('startsAt', event.target.value)}
            aria-invalid={fieldErrors.startsAt !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="banner-ends"
          label={t('console.platform.banners.endsAt')}
          error={fieldError('endsAt')}
        >
          <input
            id="banner-ends"
            type="datetime-local"
            value={draft.endsAt}
            onChange={(event) => set('endsAt', event.target.value)}
            aria-invalid={fieldErrors.endsAt !== undefined}
            className={inputClassName}
          />
        </Field>
      </div>
      <PlatformImageField
        id="banner-image"
        label={t('console.platform.banners.image')}
        help={t('console.platform.banners.imageHelp')}
        preview={draft.imagePreview}
        uploading={uploading}
        error={imageError ?? fieldError('image') ?? null}
        removable={false}
        onPick={(file) => void pickImage(file)}
        onRemove={() => undefined}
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
