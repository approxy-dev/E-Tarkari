'use client';

import { localizeDigits, pickLocalized } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import { formatQuantity } from '@etarkari/shared/quantity';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import {
  INVENTORY_REASONS,
  INVENTORY_SERVER_RULE_KEYS,
  STORE_INVENTORY_REASONS,
  batchDraftFrom,
  buildCreateBatchBody,
  buildMovementBody,
  buildUpdateBatchBody,
  canWriteCatalog,
  daysUntil,
  emptyBatchDraft,
  emptyMovementDraft,
  expiryState,
  isStoreInventoryReason,
  kathmanduToday,
  validateBatchDraft,
  validateMovementDraft,
  validateThresholdInput,
  type Batch,
  type BatchDraft,
  type BatchStatus,
  type InventoryItem,
  type InventoryReason,
  type Movement,
  type MovementDraft,
  type NearExpiryBatch,
} from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { StoreMembershipRole } from '../lib/nav';
import type { Store } from '../lib/store';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge, useStoreSection } from './store-section';

/**
 * Inventory screens (T9.03): stock list with low-stock highlighting
 * and threshold editing, restock/spoilage/return/adjustment movement
 * form (reasons limited to `STORE_INVENTORY_REASONS`), movement
 * history, batch receiving (with an optional same-step restock, since
 * recording a batch alone does not move stock), per-product batches,
 * and the near-expiry list. Writes are owner/manager; plain staff
 * read. Quantities are decimal strings in each product's stock unit;
 * the server's balances are authoritative and re-fetched after writes.
 */

const PAGE_SIZE = 20;
const BATCH_STATUSES: readonly BatchStatus[] = ['available', 'depleted', 'expired', 'discarded'];

function useDateFormatters() {
  const { locale } = useI18n();
  const tag = locale === 'ne' ? 'ne-NP' : 'en-NP';
  return {
    /** YYYY-MM-DD calendar date, shown in the console locale. */
    calendarDate: (value: string) =>
      new Intl.DateTimeFormat(tag, {
        timeZone: 'Asia/Kathmandu',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(`${value}T12:00:00Z`)),
    /** ISO timestamp, shown in Kathmandu time. */
    timestamp: (value: string) =>
      new Intl.DateTimeFormat(tag, {
        timeZone: 'Asia/Kathmandu',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(value)),
  };
}

function mapServerFieldErrors<T extends object>(
  rendered: RenderedApiError,
  draft: T,
): Partial<Record<keyof T, string>> {
  const mapped: Partial<Record<keyof T, string>> = {};
  for (const field of rendered.fields) {
    const key = INVENTORY_SERVER_RULE_KEYS[field.rule];
    if (key !== undefined && field.field in draft) {
      mapped[field.field as keyof T] = key;
    }
  }
  return mapped;
}

async function fetchAllInventory(storeId: string): Promise<InventoryItem[]> {
  const api = getApiClient();
  const items: InventoryItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.operations.listStoreInventory({
      path: { id: storeId },
      query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
    });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return items;
}

// ---- movement form ------------------------------------------------------------------

function MovementForm({
  storeId,
  options,
  initialProductId,
  onDone,
  onCancel,
}: {
  storeId: string;
  options: InventoryItem[];
  initialProductId: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<MovementDraft>(() => emptyMovementDraft(initialProductId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof MovementDraft, string>>>({});

  const product = options.find((item) => item.productId === draft.productId);
  const fieldError = (field: keyof MovementDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.inventory.validation.${key}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateMovementDraft(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await getApiClient().operations.createInventoryMovement({
        path: { id: storeId },
        body: buildMovementBody(draft),
      });
      onDone(
        t('console.inventory.movement.done', {
          available: localizeDigits(formatQuantity(result.inventory.availableQty), locale === 'ne'),
          unit: t(`units.${result.inventory.baseUnit}`),
        }),
      );
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped = mapServerFieldErrors(rendered, draft);
      // The wire field is `quantity`; the form field is the unsigned `amount`.
      const quantityField = rendered.fields.find((field) => field.field === 'quantity');
      const quantityKey =
        quantityField === undefined ? undefined : INVENTORY_SERVER_RULE_KEYS[quantityField.rule];
      if (quantityKey !== undefined) mapped.amount = quantityKey;
      setFieldErrors(mapped);
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="rounded-[18px] border border-brand-600/30 bg-brand-cream p-4 space-y-4"
    >
      <div>
        <h3 className="text-base font-bold">{t('console.inventory.movement.title')}</h3>
      </div>
      <ErrorBanner error={error} />
      <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="movement-product"
            label={t('console.inventory.movement.product')}
            error={fieldError('productId')}
          >
            <select
              id="movement-product"
              aria-invalid={fieldErrors.productId !== undefined}
              value={draft.productId}
              onChange={(event) => setDraft({ ...draft, productId: event.target.value })}
              className={inputClassName}
            >
              <option value="">{t('console.inventory.movement.chooseProduct')}</option>
              {options.map((item) => (
                <option key={item.productId} value={item.productId}>
                  {pickLocalized(locale, item.nameEn, item.nameNe)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="movement-reason"
            label={t('console.inventory.movement.reason')}
            error={fieldError('reason')}
          >
            <select
              id="movement-reason"
              value={draft.reason}
              onChange={(event) => {
                const reason = event.target.value;
                if (isStoreInventoryReason(reason)) setDraft({ ...draft, reason });
              }}
              className={inputClassName}
            >
              {STORE_INVENTORY_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {t(`console.inventory.reasons.${reason}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="movement-amount"
            label={
              product === undefined
                ? t('console.inventory.movement.amountNoUnit')
                : t('console.inventory.movement.amount', { unit: t(`units.${product.baseUnit}`) })
            }
            error={fieldError('amount')}
          >
            <input
              id="movement-amount"
              inputMode="decimal"
              aria-invalid={fieldErrors.amount !== undefined}
              value={draft.amount}
              onChange={(event) => setDraft({ ...draft, amount: event.target.value })}
              className={inputClassName}
            />
          </Field>
          {draft.reason === 'adjustment' ? (
            <Field id="movement-direction" label={t('console.inventory.movement.direction')}>
              <select
                id="movement-direction"
                value={draft.direction}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    direction: event.target.value === 'remove' ? 'remove' : 'add',
                  })
                }
                className={inputClassName}
              >
                <option value="add">{t('console.inventory.movement.directionAdd')}</option>
                <option value="remove">{t('console.inventory.movement.directionRemove')}</option>
              </select>
            </Field>
          ) : null}
        </div>
        <Field
          id="movement-note"
          label={t('console.inventory.movement.note')}
          error={fieldError('note')}
        >
          <input
            id="movement-note"
            maxLength={500}
            value={draft.note}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            className={inputClassName}
          />
        </Field>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
          {t(busy ? 'console.inventory.movement.submitting' : 'console.inventory.movement.submit')}
        </button>
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClassName}
          onClick={onCancel}
        >
          {t('console.inventory.movement.cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- batch form ------------------------------------------------------------------------

function BatchForm({
  storeId,
  options,
  mode,
  initial,
  batchId,
  onDone,
  onCancel,
}: {
  storeId: string;
  options: InventoryItem[];
  mode: 'create' | 'edit';
  initial: BatchDraft;
  /** The batch being edited (edit mode only). */
  batchId?: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<BatchDraft>(initial);
  const [alsoRestock, setAlsoRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof BatchDraft, string>>>({});

  const product = options.find((item) => item.productId === draft.productId);
  const unitLabel = product === undefined ? null : t(`units.${product.baseUnit}`);
  const fieldError = (field: keyof BatchDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.inventory.validation.${key}`);
  };
  const set = <K extends keyof BatchDraft>(field: K, value: BatchDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateBatchDraft(draft, mode);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const api = getApiClient();
      if (mode === 'create') {
        await api.operations.createStoreBatch({
          path: { id: storeId, productId: draft.productId },
          body: buildCreateBatchBody(draft),
        });
        if (alsoRestock) {
          await api.operations.createInventoryMovement({
            path: { id: storeId },
            body: buildMovementBody({
              productId: draft.productId,
              reason: 'restock',
              amount: draft.quantity,
              direction: 'add',
              note: draft.supplierName.trim(),
            }),
          });
          onDone(t('console.inventory.batches.doneWithRestock'));
          return;
        }
        onDone(t('console.inventory.batches.done'));
      } else {
        await api.operations.updateStoreBatch({
          path: { id: storeId, productId: draft.productId, batchId: batchId ?? '' },
          body: buildUpdateBatchBody(draft),
        });
        onDone(t('console.inventory.saved'));
      }
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      setFieldErrors(mapServerFieldErrors(rendered, draft));
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  const textField = (
    field: keyof BatchDraft & string,
    options2: {
      inputMode?: 'decimal' | 'text';
      type?: string;
      hint?: string;
      label?: string;
      maxLength?: number;
    } = {},
  ) => (
    <Field
      id={`batch-${field}`}
      label={options2.label ?? t(`console.inventory.batches.${field}`)}
      hint={options2.hint}
      error={fieldError(field)}
    >
      <input
        id={`batch-${field}`}
        type={options2.type ?? 'text'}
        inputMode={options2.inputMode}
        maxLength={options2.maxLength}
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
      className="rounded-[18px] border border-brand-600/30 bg-brand-cream p-4 space-y-4"
    >
      <div>
        <h3 className="text-base font-bold">
          {t(
            mode === 'create'
              ? 'console.inventory.batches.receiveTitle'
              : 'console.inventory.batches.editTitle',
          )}
        </h3>
      </div>
      <ErrorBanner error={error} />
      <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="batch-product"
            label={t('console.inventory.batches.product')}
            error={fieldError('productId')}
          >
            <select
              id="batch-product"
              disabled={mode === 'edit'}
              aria-invalid={fieldErrors.productId !== undefined}
              value={draft.productId}
              onChange={(event) => set('productId', event.target.value)}
              className={inputClassName}
            >
              <option value="">{t('console.inventory.batches.chooseProduct')}</option>
              {options.map((item) => (
                <option key={item.productId} value={item.productId}>
                  {pickLocalized(locale, item.nameEn, item.nameNe)}
                </option>
              ))}
            </select>
          </Field>
          {textField('quantity', {
            inputMode: 'decimal',
            label:
              unitLabel === null
                ? t('console.inventory.batches.quantityNoUnit')
                : t('console.inventory.batches.quantity', { unit: unitLabel }),
          })}
          {textField('remainingQty', {
            inputMode: 'decimal',
            hint: t('console.inventory.batches.remainingHint'),
          })}
          {textField('costPrice', {
            inputMode: 'decimal',
            label:
              unitLabel === null
                ? t('console.inventory.batches.costPriceNoUnit')
                : t('console.inventory.batches.costPriceLabel', { unit: unitLabel }),
          })}
          {textField('supplierName', { maxLength: 255 })}
          {textField('batchNumber', {
            maxLength: 100,
            label: t('console.inventory.batches.batchNumberLabel'),
          })}
          {textField('harvestDate', {
            type: 'date',
            label: t('console.inventory.batches.harvestDateLabel'),
          })}
          {textField('expiryDate', {
            type: 'date',
            label: t('console.inventory.batches.expiryDateLabel'),
          })}
          <Field
            id="batch-status"
            label={t('console.inventory.batches.status')}
            error={fieldError('status')}
          >
            <select
              id="batch-status"
              value={draft.status}
              onChange={(event) => set('status', event.target.value as BatchStatus)}
              className={inputClassName}
            >
              {(mode === 'create' ? (['available', 'expired'] as const) : BATCH_STATUSES).map(
                (status) => (
                  <option key={status} value={status}>
                    {t(`console.inventory.batches.statuses.${status}`)}
                  </option>
                ),
              )}
            </select>
          </Field>
        </div>
        {mode === 'create' ? (
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={alsoRestock}
              onChange={(event) => setAlsoRestock(event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.inventory.batches.alsoRestock')}
          </label>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
          {t(
            busy
              ? 'console.inventory.batches.submitting'
              : mode === 'create'
                ? 'console.inventory.batches.submitReceive'
                : 'console.inventory.batches.submitEdit',
          )}
        </button>
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClassName}
          onClick={onCancel}
        >
          {t('console.inventory.batches.cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- batch row (shared by near-expiry and per-product lists) -----------------------------

function BatchSummary({
  batch,
  baseUnit,
  showProductName,
}: {
  batch: Batch & { nameEn?: string; nameNe?: string };
  baseUnit: InventoryItem['baseUnit'];
  showProductName: boolean;
}) {
  const { locale, t } = useI18n();
  const dates = useDateFormatters();
  const today = kathmanduToday();
  const state = expiryState(batch.expiryDate, today);
  const qty = (value: string) => localizeDigits(formatQuantity(value), locale === 'ne');
  return (
    <div className="min-w-0">
      <p className="break-words font-medium">
        {showProductName && batch.nameEn !== undefined
          ? pickLocalized(locale, batch.nameEn, batch.nameNe)
          : t('console.inventory.batches.remaining', {
              remaining: qty(batch.remainingQty),
              quantity: qty(batch.quantity),
              unit: t(`units.${baseUnit}`),
            })}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[
          ...(showProductName
            ? [
                t('console.inventory.batches.remaining', {
                  remaining: qty(batch.remainingQty),
                  quantity: qty(batch.quantity),
                  unit: t(`units.${baseUnit}`),
                }),
              ]
            : []),
          ...(batch.expiryDate !== null
            ? [
                t('console.inventory.batches.expiryDate', {
                  date: dates.calendarDate(batch.expiryDate),
                }),
              ]
            : []),
          ...(batch.harvestDate !== null
            ? [
                t('console.inventory.batches.harvestDate', {
                  date: dates.calendarDate(batch.harvestDate),
                }),
              ]
            : []),
          ...(batch.supplierName !== null
            ? [t('console.inventory.batches.supplier', { name: batch.supplierName })]
            : []),
          ...(batch.batchNumber !== null
            ? [t('console.inventory.batches.batchNumber', { code: batch.batchNumber })]
            : []),
          ...(batch.costPrice !== null
            ? [
                t('console.inventory.batches.costPrice', {
                  price: formatMoney(batch.costPrice, { devanagariDigits: locale === 'ne' }),
                  unit: t(`units.${baseUnit}`),
                }),
              ]
            : []),
          t('console.inventory.batches.receivedAt', { date: dates.timestamp(batch.receivedAt) }),
        ].map((label) => (
          <span
            key={label}
            className="inline-flex max-w-full items-center rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-ink"
          >
            {label}
          </span>
        ))}
      </div>
      <span className="mt-2 flex flex-wrap gap-1.5">
        <StatusBadge
          tone={
            batch.status === 'available'
              ? 'ok'
              : batch.status === 'expired' || batch.status === 'discarded'
                ? 'danger'
                : 'muted'
          }
        >
          {t(`console.inventory.batches.statuses.${batch.status}`)}
        </StatusBadge>
        {batch.status === 'available' && state === 'overdue' ? (
          <StatusBadge tone="danger">{t('console.inventory.batches.overdue')}</StatusBadge>
        ) : batch.status === 'available' && state === 'today' ? (
          <StatusBadge tone="warn">{t('console.inventory.batches.expiresToday')}</StatusBadge>
        ) : batch.status === 'available' && state === 'soon' && batch.expiryDate !== null ? (
          <StatusBadge tone="warn">
            {t('console.inventory.batches.expiresIn', {
              days: localizeDigits(String(daysUntil(batch.expiryDate, today)), locale === 'ne'),
            })}
          </StatusBadge>
        ) : null}
      </span>
    </div>
  );
}

// ---- per-product batches -------------------------------------------------------------------

function ProductBatches({
  storeId,
  item,
  options,
  canWrite,
  refreshKey,
  onChanged,
}: {
  storeId: string;
  item: InventoryItem;
  options: InventoryItem[];
  canWrite: boolean;
  refreshKey: number;
  onChanged: (message: string) => void;
}) {
  const { locale, t } = useI18n();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [editing, setEditing] = useState<Batch | null>(null);
  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listStoreBatches({
        path: { id: storeId, productId: item.productId },
        query: {
          limit: PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
          ...(statusFilter === '' ? {} : { status: statusFilter as BatchStatus }),
        },
      });
      setNextCursor(page.nextCursor);
      setBatches((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [item.productId, statusFilter, storeId],
  );

  const reload = useCallback(async () => {
    setError(null);
    try {
      await load();
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [load, locale]);

  useEffect(() => {
    setBatches(null);
    void reload();
  }, [reload, refreshKey]);

  const discard = async (batch: Batch) => {
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.discardStoreBatch({
        path: { id: storeId, productId: item.productId, batchId: batch.id },
      });
      setConfirmDiscardId(null);
      onChanged(t('console.inventory.saved'));
      await reload();
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h4 className="font-bold">
          {t('console.inventory.batches.productBatchesTitle', {
            name: pickLocalized(locale, item.nameEn, item.nameNe),
          })}
        </h4>
        <Field
          id={`batch-status-filter-${item.productId}`}
          label={t('console.inventory.batches.statusFilter')}
        >
          <select
            id={`batch-status-filter-${item.productId}`}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className={inputClassName}
          >
            <option value="">{t('console.inventory.batches.allStatuses')}</option>
            {BATCH_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`console.inventory.batches.statuses.${status}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorState error={error} onRetry={() => void reload()} />
      {batches === null ? (
        error === null ? (
          <LoadingState message={t('console.inventory.batches.loadingBatches')} />
        ) : null
      ) : batches.length === 0 ? (
        <EmptyState>{t('console.inventory.batches.productBatchesEmpty')}</EmptyState>
      ) : (
        <>
          <ul className="space-y-2">
            {batches.map((batch) => (
              <li
                key={batch.id}
                className="space-y-2 rounded-[18px] border border-line bg-brand-cream px-4 py-3"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <BatchSummary batch={batch} baseUnit={item.baseUnit} showProductName={false} />
                  {canWrite && batch.status !== 'discarded' ? (
                    <span className="ml-auto flex flex-wrap gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                        onClick={() => setEditing(batch)}
                      >
                        {t('console.inventory.batches.editBatch')}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                        onClick={() => setConfirmDiscardId(batch.id)}
                      >
                        {t('console.inventory.batches.discardBatch')}
                      </button>
                    </span>
                  ) : null}
                </div>
                {confirmDiscardId === batch.id ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 rounded-[18px] border border-danger-600/40 bg-danger-50 px-4 py-3 text-sm text-danger-700"
                  >
                    <p>{t('console.inventory.batches.confirmDiscard')}</p>
                    <button
                      type="button"
                      disabled={busy}
                      className="sheet-btn-danger min-h-11"
                      onClick={() => void discard(batch)}
                    >
                      {t('console.inventory.batches.confirmDiscardButton')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="sheet-btn-secondary min-h-11"
                      onClick={() => setConfirmDiscardId(null)}
                    >
                      {t('console.inventory.batches.cancel')}
                    </button>
                  </div>
                ) : null}
                {canWrite && editing?.id === batch.id ? (
                  <BatchForm
                    key={batch.id}
                    storeId={storeId}
                    options={options}
                    mode="edit"
                    initial={batchDraftFrom(batch)}
                    batchId={batch.id}
                    onCancel={() => setEditing(null)}
                    onDone={(message) => {
                      setEditing(null);
                      onChanged(message);
                      void reload();
                    }}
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
                  .catch((caught: unknown) => setError(renderApiError(caught, locale)))
                  .finally(() => setLoadingMore(false));
              }}
            >
              {t(
                loadingMore
                  ? 'console.inventory.batches.loadingMore'
                  : 'console.inventory.batches.loadMore',
              )}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

// ---- inventory screen ------------------------------------------------------------------------

function InventoryInner({
  store,
  membership,
}: {
  store: Store;
  membership: StoreMembershipRole | null;
}) {
  const { locale, t } = useI18n();
  const dates = useDateFormatters();
  const canWrite = canWriteCatalog(membership);
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [options, setOptions] = useState<InventoryItem[]>([]);
  const [lowOnly, setLowOnly] = useState(false);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [actionError, setActionError] = useState<RenderedApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [movementFor, setMovementFor] = useState<string | null>(null);
  const [receivingFor, setReceivingFor] = useState<string | null>(null);
  const [expandedBatchesId, setExpandedBatchesId] = useState<string | null>(null);
  const [thresholdFor, setThresholdFor] = useState<string | null>(null);
  const [thresholdInput, setThresholdInput] = useState('');
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Movement history
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [movementCursor, setMovementCursor] = useState<string | null>(null);
  const [movementReason, setMovementReason] = useState('');
  const [historyError, setHistoryError] = useState<RenderedApiError | null>(null);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);

  // Near expiry
  const [nearExpiry, setNearExpiry] = useState<NearExpiryBatch[] | null>(null);
  const [nearExpiryCursor, setNearExpiryCursor] = useState<string | null>(null);
  const [nearExpiryDays, setNearExpiryDays] = useState(7);
  const [nearExpiryError, setNearExpiryError] = useState<RenderedApiError | null>(null);
  const [nearExpiryLoadingMore, setNearExpiryLoadingMore] = useState(false);

  const loadStock = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listStoreInventory({
        path: { id: store.id },
        query: {
          limit: PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
          ...(lowOnly ? { lowStock: 'true' as const } : {}),
        },
      });
      setNextCursor(page.nextCursor);
      setItems((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [lowOnly, store.id],
  );

  const loadHistory = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listInventoryMovements({
        path: { id: store.id },
        query: {
          limit: PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
          ...(movementReason === '' ? {} : { reason: movementReason as InventoryReason }),
        },
      });
      setMovementCursor(page.nextCursor);
      setMovements((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [movementReason, store.id],
  );

  const loadNearExpiry = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listNearExpiryBatches({
        path: { id: store.id },
        query: {
          limit: PAGE_SIZE,
          days: nearExpiryDays,
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNearExpiryCursor(page.nextCursor);
      setNearExpiry((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [nearExpiryDays, store.id],
  );

  const reloadAll = useCallback(async () => {
    setLoadError(null);
    try {
      const [all] = await Promise.all([fetchAllInventory(store.id), loadStock()]);
      setOptions(all);
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [loadStock, locale, store.id]);

  useEffect(() => {
    setItems(null);
    void reloadAll();
  }, [reloadAll, refreshKey]);

  useEffect(() => {
    setMovements(null);
    setHistoryError(null);
    void loadHistory().catch((caught: unknown) => setHistoryError(renderApiError(caught, locale)));
  }, [loadHistory, locale, refreshKey]);

  useEffect(() => {
    setNearExpiry(null);
    setNearExpiryError(null);
    void loadNearExpiry().catch((caught: unknown) =>
      setNearExpiryError(renderApiError(caught, locale)),
    );
  }, [loadNearExpiry, locale, refreshKey]);

  const afterWrite = (message: string) => {
    setNotice(message);
    setMovementFor(null);
    setReceivingFor(null);
    setRefreshKey((key) => key + 1);
  };

  const saveThreshold = async (item: InventoryItem) => {
    const normalized = validateThresholdInput(thresholdInput);
    if (normalized === null) {
      setThresholdError(t('console.inventory.validation.quantityInvalid'));
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await getApiClient().operations.updateLowStockThreshold({
        path: { id: store.id, productId: item.productId },
        body: { lowStockThreshold: normalized },
      });
      setThresholdFor(null);
      afterWrite(t('console.inventory.saved'));
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const qty = (value: string) => localizeDigits(formatQuantity(value), locale === 'ne');

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="console-page-title">{t('console.inventory.title')}</h1>
          <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
            {pickLocalized(locale, store.nameEn, store.nameNe)}
          </span>
        </div>
        {canWrite ? (
          <span className="flex flex-wrap gap-2">
            <button
              type="button"
              className="sheet-btn-primary min-h-11"
              onClick={() => {
                setMovementFor('');
                setReceivingFor(null);
                setNotice(null);
              }}
            >
              {t('console.inventory.stock.recordMovement')}
            </button>
            <button
              type="button"
              className={secondaryButtonClassName}
              onClick={() => {
                setReceivingFor('');
                setMovementFor(null);
                setNotice(null);
              }}
            >
              {t('console.inventory.stock.receiveBatch')}
            </button>
          </span>
        ) : null}
      </header>

      {!canWrite ? (
        <p className="rounded-[18px] border border-line bg-brand-cream px-4 py-3 text-sm font-medium text-ink-muted">
          {t('console.inventory.readOnlyNotice')}
        </p>
      ) : null}

      <SavedNote show={notice !== null} message={notice ?? ''} />
      <ErrorBanner error={actionError} />

      {canWrite && movementFor !== null ? (
        <MovementForm
          key={`movement-${movementFor}`}
          storeId={store.id}
          options={options}
          initialProductId={movementFor}
          onDone={afterWrite}
          onCancel={() => setMovementFor(null)}
        />
      ) : null}
      {canWrite && receivingFor !== null ? (
        <BatchForm
          key={`batch-${receivingFor}`}
          storeId={store.id}
          options={options}
          mode="create"
          initial={emptyBatchDraft(receivingFor)}
          onDone={afterWrite}
          onCancel={() => setReceivingFor(null)}
        />
      ) : null}

      <section className="console-card space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="console-section-title">{t('console.inventory.stock.title')}</h2>
          <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm font-medium">
            <input
              type="checkbox"
              checked={lowOnly}
              onChange={(event) => setLowOnly(event.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            {t('console.inventory.stock.lowOnly')}
          </label>
        </div>

        {loadError !== null ? (
          <ErrorState error={loadError} onRetry={() => void reloadAll()} />
        ) : items === null ? (
          <LoadingState message={t('console.inventory.loading')} />
        ) : items.length === 0 ? (
          <EmptyState>
            {t(lowOnly ? 'console.inventory.stock.emptyLow' : 'console.inventory.stock.empty')}
          </EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-ink-muted">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t('console.inventory.stock.product')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t('console.inventory.stock.onHand')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t('console.inventory.stock.reserved')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t('console.inventory.stock.available')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t('console.inventory.stock.threshold')}
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">{t('console.inventory.stock.title')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.productId}
                      className={`border-b border-line align-top ${
                        item.lowStock ? 'bg-brand-cream' : ''
                      }`}
                    >
                      <td className="py-3 pr-3">
                        <p className="font-medium">
                          {pickLocalized(locale, item.nameEn, item.nameNe)}
                        </p>
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {item.lowStock ? (
                            <StatusBadge tone="warn">
                              {t('console.inventory.stock.lowStock')}
                            </StatusBadge>
                          ) : null}
                          <StatusBadge tone={item.inStock ? 'ok' : 'danger'}>
                            {t(
                              item.inStock
                                ? 'console.inventory.stock.inStock'
                                : 'console.inventory.stock.outOfStock',
                            )}
                          </StatusBadge>
                          {!item.isActive ? (
                            <StatusBadge tone="muted">
                              {t('console.inventory.stock.inactive')}
                            </StatusBadge>
                          ) : null}
                        </span>
                        {expandedBatchesId === item.productId ? (
                          <div className="mt-3 min-w-[16rem] max-w-full">
                            <ProductBatches
                              storeId={store.id}
                              item={item}
                              options={options}
                              canWrite={canWrite}
                              refreshKey={refreshKey}
                              onChanged={(message) => {
                                setNotice(message);
                                setRefreshKey((key) => key + 1);
                              }}
                            />
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-3">
                        {qty(item.quantityOnHand)} {t(`units.${item.baseUnit}`)}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-3">
                        {qty(item.reservedQty)} {t(`units.${item.baseUnit}`)}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-3 font-bold">
                        {qty(item.availableQty)} {t(`units.${item.baseUnit}`)}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-3">
                        {qty(item.lowStockThreshold)} {t(`units.${item.baseUnit}`)}
                        {canWrite && thresholdFor === item.productId ? (
                          <span className="mt-2 block space-y-2">
                            <Field
                              id={`threshold-${item.productId}`}
                              label={t('console.inventory.stock.thresholdLabel', {
                                name: pickLocalized(locale, item.nameEn, item.nameNe),
                                unit: t(`units.${item.baseUnit}`),
                              })}
                              error={thresholdError}
                            >
                              <input
                                id={`threshold-${item.productId}`}
                                inputMode="decimal"
                                aria-invalid={thresholdError !== null}
                                value={thresholdInput}
                                onChange={(event) => setThresholdInput(event.target.value)}
                                className={inputClassName}
                              />
                            </Field>
                            <span className="flex gap-3">
                              <button
                                type="button"
                                disabled={busy}
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                                onClick={() => void saveThreshold(item)}
                              >
                                {t(
                                  busy
                                    ? 'console.inventory.stock.saving'
                                    : 'console.inventory.stock.saveThreshold',
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-ink transition hover:bg-brand-50"
                                onClick={() => setThresholdFor(null)}
                              >
                                {t('console.inventory.stock.cancel')}
                              </button>
                            </span>
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3">
                        <span className="flex flex-wrap justify-end gap-1">
                          <button
                            type="button"
                            aria-expanded={expandedBatchesId === item.productId}
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                            onClick={() =>
                              setExpandedBatchesId((current) =>
                                current === item.productId ? null : item.productId,
                              )
                            }
                          >
                            {t('console.inventory.stock.viewBatches')}
                          </button>
                          {canWrite ? (
                            <>
                              <button
                                type="button"
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                                onClick={() => {
                                  setMovementFor(item.productId);
                                  setReceivingFor(null);
                                  setNotice(null);
                                }}
                              >
                                {t('console.inventory.stock.recordMovement')}
                              </button>
                              <button
                                type="button"
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                                onClick={() => {
                                  setReceivingFor(item.productId);
                                  setMovementFor(null);
                                  setNotice(null);
                                }}
                              >
                                {t('console.inventory.stock.receiveBatch')}
                              </button>
                              <button
                                type="button"
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                                onClick={() => {
                                  setThresholdFor(item.productId);
                                  setThresholdInput(item.lowStockThreshold);
                                  setThresholdError(null);
                                }}
                              >
                                {t('console.inventory.stock.editThreshold')}
                              </button>
                            </>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {nextCursor !== null ? (
              <button
                type="button"
                disabled={loadingMore}
                className={secondaryButtonClassName}
                onClick={() => {
                  setLoadingMore(true);
                  void loadStock(nextCursor)
                    .catch((caught: unknown) => setLoadError(renderApiError(caught, locale)))
                    .finally(() => setLoadingMore(false));
                }}
              >
                {t(
                  loadingMore
                    ? 'console.inventory.stock.loadingMore'
                    : 'console.inventory.stock.loadMore',
                )}
              </button>
            ) : null}
          </>
        )}
      </section>

      <section className="console-card space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="console-section-title">
              {t('console.inventory.batches.nearExpiryTitle')}
            </h2>
          </div>
          <Field id="near-expiry-days" label={t('console.inventory.batches.daysLabel')}>
            <select
              id="near-expiry-days"
              value={nearExpiryDays}
              onChange={(event) => setNearExpiryDays(Number(event.target.value))}
              className={inputClassName}
            >
              {[7, 14, 30].map((days) => (
                <option key={days} value={days}>
                  {t('console.inventory.batches.daysOption', {
                    days: localizeDigits(String(days), locale === 'ne'),
                  })}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorState
          error={nearExpiryError}
          onRetry={() =>
            void loadNearExpiry().then(
              () => setNearExpiryError(null),
              (caught: unknown) => setNearExpiryError(renderApiError(caught, locale)),
            )
          }
        />
        {nearExpiry === null ? (
          nearExpiryError === null ? (
            <LoadingState message={t('console.inventory.batches.loadingNearExpiry')} />
          ) : null
        ) : nearExpiry.length === 0 ? (
          <EmptyState>{t('console.inventory.batches.nearExpiryEmpty')}</EmptyState>
        ) : (
          <>
            <ul className="space-y-2">
              {nearExpiry.map((batch) => {
                const state = expiryState(batch.expiryDate, kathmanduToday());
                return (
                  <li
                    key={batch.id}
                    className={`rounded-[18px] border px-4 py-3 ${
                      state === 'overdue'
                        ? 'border-danger-600/40 bg-danger-50'
                        : state === 'today' || state === 'soon'
                          ? 'border-line bg-brand-cream'
                          : 'border-line bg-white'
                    }`}
                  >
                    <BatchSummary batch={batch} baseUnit={batch.baseUnit} showProductName />
                  </li>
                );
              })}
            </ul>
            {nearExpiryCursor !== null ? (
              <button
                type="button"
                disabled={nearExpiryLoadingMore}
                className={secondaryButtonClassName}
                onClick={() => {
                  setNearExpiryLoadingMore(true);
                  void loadNearExpiry(nearExpiryCursor)
                    .catch((caught: unknown) => setNearExpiryError(renderApiError(caught, locale)))
                    .finally(() => setNearExpiryLoadingMore(false));
                }}
              >
                {t(
                  nearExpiryLoadingMore
                    ? 'console.inventory.batches.loadingMore'
                    : 'console.inventory.batches.loadMore',
                )}
              </button>
            ) : null}
          </>
        )}
      </section>

      <section className="console-card space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="console-section-title">{t('console.inventory.history.title')}</h2>
          <Field id="history-reason" label={t('console.inventory.history.filterReason')}>
            <select
              id="history-reason"
              value={movementReason}
              onChange={(event) => setMovementReason(event.target.value)}
              className={inputClassName}
            >
              <option value="">{t('console.inventory.history.allReasons')}</option>
              {INVENTORY_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {t(`console.inventory.reasons.${reason}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorState
          error={historyError}
          onRetry={() =>
            void loadHistory().then(
              () => setHistoryError(null),
              (caught: unknown) => setHistoryError(renderApiError(caught, locale)),
            )
          }
        />
        {movements === null ? (
          historyError === null ? (
            <LoadingState message={t('console.inventory.history.loading')} />
          ) : null
        ) : movements.length === 0 ? (
          <EmptyState>
            {t(
              movementReason === ''
                ? 'console.inventory.history.empty'
                : 'console.inventory.history.emptyFiltered',
            )}
          </EmptyState>
        ) : (
          <>
            <ul className="space-y-2">
              {movements.map((movement) => {
                const unit = options.find(
                  (item) => item.productId === movement.productId,
                )?.baseUnit;
                return (
                  <li
                    key={movement.id}
                    className="flex flex-wrap items-center gap-3 rounded-[18px] border border-line bg-white px-4 py-3"
                  >
                    <span className="min-w-0 break-words font-medium">
                      {pickLocalized(locale, movement.nameEn, movement.nameNe)}
                    </span>
                    <StatusBadge tone="muted">
                      {t(`console.inventory.reasons.${movement.reason}`)}
                    </StatusBadge>
                    <span
                      className={`font-semibold ${
                        movement.quantity.startsWith('-') ? 'text-danger-700' : 'text-brand-800'
                      }`}
                    >
                      {localizeDigits(
                        `${movement.quantity.startsWith('-') ? '' : '+'}${formatQuantity(movement.quantity)}`,
                        locale === 'ne',
                      )}
                      {unit === undefined ? '' : ` ${t(`units.${unit}`)}`}
                    </span>
                    {movement.note !== null ? (
                      <span className="max-w-full break-words text-sm text-ink-muted">
                        {movement.note}
                      </span>
                    ) : null}
                    <span className="ml-auto whitespace-nowrap text-sm text-ink-muted">
                      {dates.timestamp(movement.createdAt)}
                    </span>
                  </li>
                );
              })}
            </ul>
            {movementCursor !== null ? (
              <button
                type="button"
                disabled={historyLoadingMore}
                className={secondaryButtonClassName}
                onClick={() => {
                  setHistoryLoadingMore(true);
                  void loadHistory(movementCursor)
                    .catch((caught: unknown) => setHistoryError(renderApiError(caught, locale)))
                    .finally(() => setHistoryLoadingMore(false));
                }}
              >
                {t(
                  historyLoadingMore
                    ? 'console.inventory.history.loadingMore'
                    : 'console.inventory.history.loadMore',
                )}
              </button>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

export function Inventory() {
  const { membership } = useSession();
  const { store, panel } = useStoreSection('inventory');
  if (store === null) return panel;
  return <InventoryInner key={store.id} store={store} membership={membership} />;
}
