'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { flattenCategories, type FlatCategory, type Product } from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  DISCOUNT_TYPES,
  OFFER_APPROVALS,
  OFFER_SERVER_RULE_KEYS,
  buildCreateOfferBody,
  buildUpdateOfferBody,
  canWriteOffers,
  emptyOfferDraft,
  isMaterialOfferEdit,
  offerDiscountDescriptor,
  offerDraftFrom,
  offerWindowState,
  validateOfferDraft,
  type Offer,
  type OfferApproval,
  type OfferDraft,
  type OfferFieldErrors,
  type OfferTargetKind,
} from '../lib/store-money';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { ApprovalBadge, useMoneyFormatters } from './money-shared';
import { AdminOffers } from './admin-offers';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge, useStoreSection } from './store-section';

/**
 * Store offers (T9.05): management list in every approval state,
 * create/edit with target pickers, deactivate/reactivate. Writes are
 * owner/manager (the API's rule); plain staff see the same list
 * read-only. A new or materially edited offer is pending platform
 * approval — the approval queue itself is the admin variant
 * (T9.07), rendered for admins instead of the store screen.
 */

const PAGE_SIZE = 20;

function mapServerFieldErrors(rendered: RenderedApiError, draft: OfferDraft): OfferFieldErrors {
  const mapped: OfferFieldErrors = {};
  for (const field of rendered.fields) {
    const key = OFFER_SERVER_RULE_KEYS[field.rule];
    if (key === undefined) continue;
    // Server `targets` errors land on the picker; other names match.
    const target = field.field === 'targets' ? 'targetIds' : field.field;
    if (target in draft) mapped[target as keyof OfferDraft] = key;
  }
  if (rendered.code === 'COUPON_CODE_TAKEN') mapped.code = 'codeTaken';
  return mapped;
}

interface TargetOption {
  id: string;
  label: string;
  depth: number;
}

function OfferForm({
  mode,
  initial,
  usedCount,
  approval,
  productOptions,
  categoryOptions,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initial: OfferDraft;
  usedCount: number;
  approval: OfferApproval | null;
  productOptions: TargetOption[];
  categoryOptions: TargetOption[];
  onSubmit: (draft: OfferDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<OfferDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<OfferFieldErrors>({});

  const set = <K extends keyof OfferDraft>(field: K, value: OfferDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const fieldError = (field: keyof OfferDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.offers.validation.${key}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateOfferDraft(draft, usedCount);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      setFieldErrors(mapServerFieldErrors(rendered, draft));
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  const textField = (
    field: keyof OfferDraft & string,
    labelKey: string,
    options: {
      inputMode?: 'decimal' | 'numeric' | 'text';
      hint?: string;
      maxLength?: number;
      type?: string;
    } = {},
  ) => (
    <Field id={`offer-${field}`} label={t(labelKey)} hint={options.hint} error={fieldError(field)}>
      <input
        id={`offer-${field}`}
        type={options.type ?? 'text'}
        inputMode={options.inputMode}
        maxLength={options.maxLength}
        aria-invalid={fieldErrors[field] !== undefined}
        value={String(draft[field] ?? '')}
        onChange={(event) => set(field, event.target.value as never)}
        className={inputClassName}
      />
    </Field>
  );

  const targetOptions =
    draft.targetKind === 'products'
      ? productOptions
      : draft.targetKind === 'categories'
        ? categoryOptions
        : [];
  // Targets already on the offer but no longer listed (deleted
  // product, deactivated category) stay visible and removable
  // instead of being silently dropped on save.
  const knownTargetIds = new Set(targetOptions.map((option) => option.id));
  const orphanTargets = draft.targetIds.filter((id) => !knownTargetIds.has(id));

  const toggleTarget = (id: string, checked: boolean) =>
    setDraft((current) => ({
      ...current,
      targetIds: checked
        ? [...current.targetIds, id]
        : current.targetIds.filter((candidate) => candidate !== id),
    }));

  const showMaterialWarning = mode === 'edit' && approval !== null && approval !== 'pending';

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="console-card space-y-5 border-brand-600/30 bg-brand-cream p-4 sm:p-5"
    >
      <div>
        <h2 className="console-section-title">
          {t(mode === 'create' ? 'console.offers.formTitleCreate' : 'console.offers.formTitleEdit')}
        </h2>
        {showMaterialWarning ? (
          <p className="mt-3 rounded-[18px] border border-line bg-white px-4 py-3 text-sm font-medium text-ink">
            {t('console.offers.materialEditWarning')}
          </p>
        ) : null}
      </div>
      <ErrorBanner error={error} />
      <fieldset disabled={busy} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {textField('titleEn', 'console.offers.fields.titleEn', { maxLength: 150 })}
          {textField('titleNe', 'console.offers.fields.titleNe', { maxLength: 150 })}
          <Field
            id="offer-descriptionEn"
            label={t('console.offers.fields.descriptionEn')}
            error={fieldError('descriptionEn')}
          >
            <textarea
              id="offer-descriptionEn"
              rows={2}
              maxLength={2000}
              value={draft.descriptionEn}
              onChange={(event) => set('descriptionEn', event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field
            id="offer-descriptionNe"
            label={t('console.offers.fields.descriptionNe')}
            error={fieldError('descriptionNe')}
          >
            <textarea
              id="offer-descriptionNe"
              rows={2}
              maxLength={2000}
              value={draft.descriptionNe}
              onChange={(event) => set('descriptionNe', event.target.value)}
              className={inputClassName}
            />
          </Field>
          {textField('code', 'console.offers.fields.code', {
            maxLength: 40,
          })}
          <Field id="offer-discountType" label={t('console.offers.fields.discountType')}>
            <select
              id="offer-discountType"
              value={draft.discountType}
              onChange={(event) =>
                set('discountType', event.target.value as OfferDraft['discountType'])
              }
              className={inputClassName}
            >
              {DISCOUNT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`console.offers.types.${type}`)}
                </option>
              ))}
            </select>
          </Field>
          {draft.discountType !== 'free_delivery'
            ? textField(
                'discountValue',
                draft.discountType === 'percentage'
                  ? 'console.offers.fields.discountValuePercentage'
                  : 'console.offers.fields.discountValueFixed',
                { inputMode: 'decimal' },
              )
            : null}
          {draft.discountType !== 'free_delivery'
            ? textField('maxDiscountAmount', 'console.offers.fields.maxDiscountAmount', {
                inputMode: 'decimal',
              })
            : null}
          {textField('minOrderAmount', 'console.offers.fields.minOrderAmount', {
            inputMode: 'decimal',
          })}
          {textField('startsAt', 'console.offers.fields.startsAt', { type: 'datetime-local' })}
          {textField('endsAt', 'console.offers.fields.endsAt', { type: 'datetime-local' })}
          {textField('usageLimitTotal', 'console.offers.fields.usageLimitTotal', {
            inputMode: 'numeric',
          })}
          {textField('usageLimitPerUser', 'console.offers.fields.usageLimitPerUser', {
            inputMode: 'numeric',
          })}
        </div>

        <Field
          id="offer-targetKind"
          label={t('console.offers.targetsLabel')}
          error={fieldError('targetIds')}
        >
          <select
            id="offer-targetKind"
            value={draft.targetKind}
            onChange={(event) => {
              const kind = event.target.value as OfferTargetKind;
              setDraft((current) => ({
                ...current,
                targetKind: kind,
                // One kind only: switching kind clears the other kind's ids.
                targetIds: kind === current.targetKind ? current.targetIds : [],
              }));
            }}
            className={inputClassName}
          >
            {(['all', 'products', 'categories'] as const).map((kind) => (
              <option key={kind} value={kind}>
                {t(`console.offers.targetKind.${kind}`)}
              </option>
            ))}
          </select>
        </Field>
        {draft.targetKind !== 'all' ? (
          <div className="space-y-2">
            <p role="status">
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-ink">
                {t('console.offers.selectedTargets', { count: draft.targetIds.length })}
              </span>
            </p>
            {targetOptions.length === 0 && orphanTargets.length === 0 ? (
              <p className="rounded-[18px] border border-dashed border-line bg-white p-5 text-center text-sm text-ink-muted">
                {t(
                  draft.targetKind === 'products'
                    ? 'console.offers.noProducts'
                    : 'console.offers.noCategories',
                )}
              </p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-[18px] border border-line bg-white p-3">
                {orphanTargets.map((id) => (
                  <li key={id}>
                    <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
                      <input
                        type="checkbox"
                        checked
                        onChange={(event) => toggleTarget(id, event.target.checked)}
                        className="h-4 w-4 accent-brand-600"
                      />
                      {id}
                    </label>
                  </li>
                ))}
                {targetOptions.map((option) => (
                  <li key={option.id}>
                    <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={draft.targetIds.includes(option.id)}
                        onChange={(event) => toggleTarget(option.id, event.target.checked)}
                        className="h-4 w-4 accent-brand-600"
                      />
                      <span style={{ paddingLeft: `${option.depth * 1.25}rem` }}>
                        {option.label}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={draft.firstOrderOnly}
              onChange={(event) => set('firstOrderOnly', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.offers.fields.firstOrderOnly')}
          </label>
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(event) => set('isActive', event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.offers.fields.isActive')}
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <button type="submit" className="sheet-btn-primary min-h-11">
            {t(mode === 'create' ? 'console.offers.createOffer' : 'console.offers.saveOffer')}
          </button>
          <button type="button" onClick={onCancel} className={secondaryButtonClassName}>
            {t('common.cancel')}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function Offers() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { user, membership } = useSession();
  const { store, panel } = useStoreSection('offers');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [approvalFilter, setApprovalFilter] = useState<'' | OfferApproval>('');
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [actionError, setActionError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<'new' | string | null>(null);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [pickerFailed, setPickerFailed] = useState(false);
  const [categories, setCategories] = useState<FlatCategory[]>([]);

  const canWrite = canWriteOffers(membership);
  const storeId = store?.id ?? null;

  const load = useCallback(
    async (cursor?: string) => {
      if (storeId === null) return;
      const page = await getApiClient().operations.listStoreOffers({
        path: { id: storeId },
        query: {
          management: 'true',
          limit: PAGE_SIZE,
          ...(approvalFilter === '' ? {} : { approval: approvalFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      // management=true answers the full OfferResponse shape.
      const items = page.items as Offer[];
      setNextCursor(page.nextCursor);
      setOffers((current) =>
        cursor === undefined || current === null ? items : [...current, ...items],
      );
    },
    [storeId, approvalFilter],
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
    setOffers(null);
    void reload();
  }, [reload]);

  // Target pickers: the store's products (walked, bounded) and the
  // public category tree. Only writers need them.
  useEffect(() => {
    if (storeId === null || !canWrite) return;
    let cancelled = false;
    void (async () => {
      try {
        const api = getApiClient();
        const collected: Product[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const result = await api.operations.listStoreProducts({
            path: { id: storeId },
            query: {
              limit: 100,
              includeInactive: 'true',
              ...(cursor === undefined ? {} : { cursor }),
            },
          });
          collected.push(...result.items);
          cursor = result.nextCursor ?? undefined;
          if (cursor === undefined) break;
        }
        if (!cancelled) setProducts(collected);
      } catch {
        // The picker degrades to "no products"; saving an all-products
        // offer still works. Not silent (T9.09): the form area says
        // the picker failed instead of implying there are none.
        if (!cancelled) setPickerFailed(true);
      }
      try {
        const tree = await getApiClient().operations.getCategoryTree();
        if (!cancelled) setCategories(flattenCategories(tree));
      } catch {
        if (!cancelled) setPickerFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, canWrite]);

  if (user?.role === 'admin') return <AdminOffers />;
  if (panel !== null || store === null) return panel;

  const productOptions: TargetOption[] = products.map((product) => ({
    id: product.id,
    label: pickLocalized(locale, product.nameEn, product.nameNe),
    depth: 0,
  }));
  const categoryOptions: TargetOption[] = categories.map((category) => ({
    id: category.id,
    label: pickLocalized(locale, category.nameEn, category.nameNe),
    depth: category.depth,
  }));

  const submitOffer = async (draft: OfferDraft) => {
    const api = getApiClient();
    if (editing === 'new') {
      await api.operations.createStoreOffer({
        path: { id: store.id },
        body: buildCreateOfferBody(draft),
      });
      setSavedMessage(t('console.offers.savedCreated'));
    } else if (editing !== null) {
      const before = offers?.find((offer) => offer.id === editing);
      const updated = await api.operations.updateStoreOffer({
        path: { id: store.id, offerId: editing },
        body: buildUpdateOfferBody(draft),
      });
      const repended =
        before !== undefined &&
        before.approval !== 'pending' &&
        updated.approval === 'pending' &&
        isMaterialOfferEdit(before, draft);
      setSavedMessage(
        t(repended ? 'console.offers.savedUpdatedPending' : 'console.offers.savedUpdated'),
      );
    }
    setEditing(null);
    await reload();
  };

  const toggleActive = async (offer: Offer) => {
    setBusy(true);
    setActionError(null);
    try {
      const api = getApiClient();
      if (offer.isActive) {
        await api.operations.deactivateStoreOffer({
          path: { id: store.id, offerId: offer.id },
        });
        setSavedMessage(t('console.offers.savedDeactivated'));
      } else {
        // isActive-only PATCH reactivates without re-approval.
        await api.operations.updateStoreOffer({
          path: { id: store.id, offerId: offer.id },
          body: { isActive: true },
        });
        setSavedMessage(t('console.offers.savedReactivated'));
      }
      setConfirmDeactivateId(null);
      await reload();
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const discountText = (offer: Offer): string => {
    const descriptor = offerDiscountDescriptor(offer);
    const base =
      descriptor.type === 'percentage'
        ? t('console.offers.discount.percentage', { value: fmt.digits(descriptor.value) })
        : descriptor.type === 'fixed_amount'
          ? t('console.offers.discount.fixed_amount', {
              value: fmt.money(offer.discountValue),
            })
          : t('console.offers.discount.free_delivery');
    return descriptor.cap === null || offer.maxDiscountAmount === null
      ? base
      : `${base} (${t('console.offers.discount.cap', { amount: fmt.money(offer.maxDiscountAmount) })})`;
  };

  const editingOffer =
    editing !== null && editing !== 'new'
      ? (offers?.find((offer) => offer.id === editing) ?? null)
      : null;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="console-page-title">{t('console.offers.title')}</h1>
          <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
            {pickLocalized(locale, store.nameEn, store.nameNe)}
          </span>
        </div>
        {canWrite && editing === null ? (
          <button
            type="button"
            className="sheet-btn-primary min-h-11"
            onClick={() => {
              setSavedMessage(null);
              setEditing('new');
            }}
          >
            {t('console.offers.newOffer')}
          </button>
        ) : null}
      </header>

      {!canWrite ? (
        <p className="rounded-[18px] border border-line bg-brand-cream px-4 py-3 text-sm font-medium text-ink-muted">
          {t('console.offers.readOnlyNotice')}
        </p>
      ) : null}
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      <ErrorState error={loadError} onRetry={() => void reload()} />
      {pickerFailed && canWrite ? (
        <p
          role="alert"
          className="rounded-[18px] border border-danger-600/40 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700"
        >
          {t('console.offers.pickerLoadFailed')}
        </p>
      ) : null}
      <ErrorBanner error={actionError} />

      {editing === 'new' ? (
        <OfferForm
          mode="create"
          initial={emptyOfferDraft()}
          usedCount={0}
          approval={null}
          productOptions={productOptions}
          categoryOptions={categoryOptions}
          onSubmit={submitOffer}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {editingOffer !== null ? (
        <OfferForm
          key={editingOffer.id}
          mode="edit"
          initial={offerDraftFrom(editingOffer)}
          usedCount={editingOffer.usedCount}
          approval={editingOffer.approval}
          productOptions={productOptions}
          categoryOptions={categoryOptions}
          onSubmit={submitOffer}
          onCancel={() => setEditing(null)}
        />
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <Field id="offers-approval-filter" label={t('console.offers.approvalFilter')}>
          <select
            id="offers-approval-filter"
            value={approvalFilter}
            onChange={(event) => setApprovalFilter(event.target.value as '' | OfferApproval)}
            className={inputClassName}
          >
            <option value="">{t('console.offers.approvalAll')}</option>
            {OFFER_APPROVALS.map((approval) => (
              <option key={approval} value={approval}>
                {t(`console.offers.approval.${approval}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {offers === null ? (
        loadError === null ? (
          <LoadingState message={t('console.offers.loading')} />
        ) : null
      ) : offers.length === 0 ? (
        <EmptyState>
          {t(approvalFilter === '' ? 'console.offers.empty' : 'console.offers.emptyFiltered')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {offers.map((offer) => {
            const windowState = offerWindowState(offer);
            return (
              <li key={offer.id} className="console-card p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="min-w-0 break-words font-bold">
                    {pickLocalized(locale, offer.titleEn, offer.titleNe)}
                  </span>
                  <ApprovalBadge approval={offer.approval} />
                  <StatusBadge tone={offer.isActive ? 'ok' : 'muted'}>
                    {t(offer.isActive ? 'console.offers.active' : 'console.offers.inactive')}
                  </StatusBadge>
                  <StatusBadge tone={windowState === 'live' ? 'warn' : 'muted'}>
                    {t(`console.offers.window.${windowState}`)}
                  </StatusBadge>
                  <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                    {discountText(offer)}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-accent-700">
                    {offer.code === null
                      ? t('console.offers.autoApplied')
                      : t('console.offers.codeLabel', { code: offer.code })}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t(`console.offers.appliesTo.${offer.appliesTo}`)}
                    {offer.targets.length > 0
                      ? ` (${t('console.offers.targetsCount', { count: offer.targets.length })})`
                      : ''}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {offer.minOrderAmount === '0.00'
                      ? t('console.offers.noMinOrder')
                      : t('console.offers.minOrder', { amount: fmt.money(offer.minOrderAmount) })}
                  </span>
                  {offer.firstOrderOnly ? (
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.offers.firstOrderOnly')}
                    </span>
                  ) : null}
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t('console.offers.validWindow', {
                      from: fmt.timestamp(offer.startsAt),
                      to: fmt.timestamp(offer.endsAt),
                    })}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {offer.usageLimitTotal === null
                      ? t('console.offers.usage', { used: offer.usedCount })
                      : t('console.offers.usageOfTotal', {
                          used: offer.usedCount,
                          total: offer.usageLimitTotal,
                        })}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {offer.usageLimitPerUser === null
                      ? t('console.offers.perUserUnlimited')
                      : t('console.offers.perUser', { count: offer.usageLimitPerUser })}
                  </span>
                </div>
                {canWrite ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={secondaryButtonClassName}
                      disabled={busy}
                      onClick={() => {
                        setSavedMessage(null);
                        setConfirmDeactivateId(null);
                        setEditing(offer.id);
                      }}
                    >
                      {t('console.offers.edit')}
                    </button>
                    {offer.isActive ? (
                      confirmDeactivateId === offer.id ? (
                        <>
                          <span className="w-full text-sm font-medium">
                            {t('console.offers.confirmDeactivate', {
                              title: pickLocalized(locale, offer.titleEn, offer.titleNe),
                            })}
                          </span>
                          <button
                            type="button"
                            className="sheet-btn-danger min-h-11 border-danger-600 bg-danger-600 text-white hover:bg-danger-700"
                            disabled={busy}
                            onClick={() => void toggleActive(offer)}
                          >
                            {t('console.offers.deactivate')}
                          </button>
                          <button
                            type="button"
                            className={secondaryButtonClassName}
                            disabled={busy}
                            onClick={() => setConfirmDeactivateId(null)}
                          >
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={secondaryButtonClassName}
                          disabled={busy}
                          onClick={() => setConfirmDeactivateId(offer.id)}
                        >
                          {t('console.offers.deactivate')}
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        className={secondaryButtonClassName}
                        disabled={busy}
                        onClick={() => void toggleActive(offer)}
                      >
                        {t('console.offers.reactivate')}
                      </button>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor !== null && offers !== null ? (
        <button
          type="button"
          className={secondaryButtonClassName}
          disabled={loadingMore}
          onClick={() => {
            setLoadingMore(true);
            void load(nextCursor)
              .catch((caught: unknown) => setLoadError(renderApiError(caught, locale)))
              .finally(() => setLoadingMore(false));
          }}
        >
          {t('console.offers.loadMore')}
        </button>
      ) : null}
    </div>
  );
}
