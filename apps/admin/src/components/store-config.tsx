'use client';

import { useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  buildReplaceHoursBody,
  buildZoneBody,
  hoursWeekFrom,
  parseZonePoints,
  planTierSync,
  tierDraftsFrom,
  validateHoursWeek,
  validateTierDrafts,
  validateZoneDraft,
  zonePointsText,
  type DeliveryTier,
  type DeliveryZone,
  type HoursDayDraft,
  type StoreHours,
  type TierDraft,
  type ZoneDraft,
} from '../lib/store';
import {
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * Hours / delivery-tiers / delivery-zones editors (T9.02, API T3.04).
 * Writes are owner/manager; plain staff get the same editors disabled
 * (`readOnly`), mirroring the API rather than hiding the setup from
 * the people who answer "why is delivery priced like this?".
 *
 * Zones are the coordinate-list polygon editor the roadmap allowed
 * when the map library is deferred: one `lat, lng` per line with a
 * point-count preview, validated (≥3 points, inside Nepal, no
 * self-intersection) in `lib/store.ts` before the GeoJSON body is
 * built. Decision recorded in phase9-notes §2.
 */

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

function SavedNote({ show }: { show: boolean }) {
  const { t } = useI18n();
  if (!show) return null;
  return (
    <p
      role="status"
      className="rounded-[18px] border border-brand-600/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"
    >
      {t('console.store.saved')}
    </p>
  );
}

// ---- hours ------------------------------------------------------------------

export function HoursEditor({
  storeId,
  initial,
  readOnly,
  onSaved,
}: {
  storeId: string;
  initial: StoreHours;
  readOnly: boolean;
  onSaved: (hours: StoreHours) => void;
}) {
  const { locale, t } = useI18n();
  const [week, setWeek] = useState<HoursDayDraft[]>(() => hoursWeekFrom(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof validateHoursWeek>>({});
  const [saved, setSaved] = useState(false);

  const updateDay = (dayOfWeek: number, update: (day: HoursDayDraft) => HoursDayDraft) => {
    setWeek((current) => current.map((day) => (day.dayOfWeek === dayOfWeek ? update(day) : day)));
    setSaved(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const validation = validateHoursWeek(week);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const hours = await getApiClient().operations.replaceStoreHours({
        path: { id: storeId },
        body: buildReplaceHoursBody(week),
      });
      setWeek(hoursWeekFrom(hours));
      setSaved(true);
      onSaved(hours);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <div>
        <h3 className="console-section-title">{t('console.store.hours.title')}</h3>
        {!initial.configured ? (
          <p className="mt-2">
            <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
              {t('console.store.hours.notConfigured')}
            </span>
          </p>
        ) : null}
      </div>
      <ErrorBanner error={error} />
      <SavedNote show={saved} />
      {errors.week !== undefined ? (
        <p role="alert" className="text-sm font-medium text-danger-700">
          {t(`console.store.validation.${errors.week}`)}
        </p>
      ) : null}
      <fieldset disabled={readOnly || busy} className="space-y-3">
        {week.map((day) => {
          const dayKey = DAY_KEYS[day.dayOfWeek] as string;
          const dayError = errors[day.dayOfWeek];
          return (
            <div
              key={day.dayOfWeek}
              className="rounded-[18px] border border-line bg-white px-4 py-3"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="w-24 shrink-0 font-semibold sm:w-28">
                  {t(`console.store.hours.days.${dayKey}`)}
                </span>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={day.closed}
                    onChange={(event) =>
                      updateDay(day.dayOfWeek, (current) => ({
                        ...current,
                        closed: event.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-brand-600"
                  />
                  {t('console.store.hours.closed')}
                </label>
                {!day.closed ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                    onClick={() =>
                      updateDay(day.dayOfWeek, (current) => ({
                        ...current,
                        intervals: [
                          ...current.intervals,
                          { openTime: '17:00', closeTime: '21:00' },
                        ],
                      }))
                    }
                  >
                    {t('console.store.hours.addInterval')}
                  </button>
                ) : null}
              </div>
              {!day.closed ? (
                <div className="mt-3 space-y-2">
                  {day.intervals.map((interval, index) => (
                    <div key={index} className="flex flex-wrap items-end gap-3">
                      <Field
                        id={`hours-${day.dayOfWeek}-${index}-open`}
                        label={t('console.store.hours.openTime')}
                      >
                        <input
                          id={`hours-${day.dayOfWeek}-${index}-open`}
                          type="time"
                          value={interval.openTime}
                          onChange={(event) =>
                            updateDay(day.dayOfWeek, (current) => ({
                              ...current,
                              intervals: current.intervals.map((entry, entryIndex) =>
                                entryIndex === index
                                  ? { ...entry, openTime: event.target.value }
                                  : entry,
                              ),
                            }))
                          }
                          className={inputClassName}
                        />
                      </Field>
                      <Field
                        id={`hours-${day.dayOfWeek}-${index}-close`}
                        label={t('console.store.hours.closeTime')}
                      >
                        <input
                          id={`hours-${day.dayOfWeek}-${index}-close`}
                          type="time"
                          value={interval.closeTime}
                          onChange={(event) =>
                            updateDay(day.dayOfWeek, (current) => ({
                              ...current,
                              intervals: current.intervals.map((entry, entryIndex) =>
                                entryIndex === index
                                  ? { ...entry, closeTime: event.target.value }
                                  : entry,
                              ),
                            }))
                          }
                          className={inputClassName}
                        />
                      </Field>
                      {day.intervals.length > 1 ? (
                        <button
                          type="button"
                          className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 pb-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                          onClick={() =>
                            updateDay(day.dayOfWeek, (current) => ({
                              ...current,
                              intervals: current.intervals.filter(
                                (_, entryIndex) => entryIndex !== index,
                              ),
                            }))
                          }
                        >
                          {t('console.store.hours.removeInterval')}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {dayError !== undefined ? (
                <p role="alert" className="mt-2 text-sm font-medium text-danger-700">
                  {t(`console.store.validation.${dayError}`)}
                </p>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      {!readOnly ? (
        <button type="submit" disabled={busy} className={primaryButtonClassName}>
          {t(busy ? 'console.store.actions.saving' : 'console.store.hours.save')}
        </button>
      ) : null}
    </form>
  );
}

// ---- delivery tiers -----------------------------------------------------------

export function TiersEditor({
  storeId,
  initial,
  readOnly,
}: {
  storeId: string;
  initial: DeliveryTier[];
  readOnly: boolean;
}) {
  const { locale, t } = useI18n();
  const [existing, setExisting] = useState<DeliveryTier[]>(initial);
  const [rows, setRows] = useState<TierDraft[]>(() => tierDraftsFrom(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof validateTierDrafts>>({});
  const [saved, setSaved] = useState(false);

  const updateRow = (index: number, patch: Partial<TierDraft>) => {
    setRows((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    );
    setSaved(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const validation = validateTierDrafts(rows);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const api = getApiClient();
      const plan = planTierSync(existing, rows);
      // Deletes first so a threshold freed by a removed row can be
      // reused by an update/create in the same save.
      for (const tierId of plan.deletes) {
        await api.operations.deleteDeliveryTier({ path: { id: storeId, tierId } });
      }
      for (const update of plan.updates) {
        await api.operations.updateDeliveryTier({
          path: { id: storeId, tierId: update.id },
          body: { upToDistanceM: update.upToDistanceM, fee: update.fee },
        });
      }
      for (const create of plan.creates) {
        await api.operations.createDeliveryTier({ path: { id: storeId }, body: create });
      }
      const refreshed = await fetchAllTiers(storeId);
      setExisting(refreshed);
      setRows(tierDraftsFrom(refreshed));
      setSaved(true);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <div>
        <h3 className="console-section-title">{t('console.store.tiers.title')}</h3>
      </div>
      <ErrorBanner error={error} />
      <SavedNote show={saved} />
      {rows.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-brand-cream p-6 text-center text-sm text-ink-muted">
          {t('console.store.tiers.empty')}
        </p>
      ) : null}
      <fieldset disabled={readOnly || busy} className="space-y-3">
        {rows.map((row, index) => (
          <div
            key={row.id ?? `new-${index}`}
            className="flex flex-wrap items-end gap-3 rounded-[18px] border border-line bg-brand-cream px-4 py-3 [&>*]:min-w-0"
          >
            <Field
              id={`tier-${index}-distance`}
              label={t('console.store.tiers.upToDistanceM')}
              error={
                errors[index] !== undefined
                  ? t(`console.store.validation.${errors[index]}`)
                  : undefined
              }
            >
              <input
                id={`tier-${index}-distance`}
                inputMode="numeric"
                aria-invalid={errors[index] !== undefined}
                value={row.upToDistanceM}
                onChange={(event) => updateRow(index, { upToDistanceM: event.target.value })}
                className={inputClassName}
              />
            </Field>
            <Field id={`tier-${index}-fee`} label={t('console.store.tiers.fee')}>
              <input
                id={`tier-${index}-fee`}
                inputMode="decimal"
                value={row.fee}
                onChange={(event) => updateRow(index, { fee: event.target.value })}
                className={inputClassName}
              />
            </Field>
            <button
              type="button"
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 pb-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
              onClick={() => {
                setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
                setSaved(false);
              }}
            >
              {t('console.store.tiers.removeTier')}
            </button>
          </div>
        ))}
        {!readOnly ? (
          <button
            type="button"
            className={secondaryButtonClassName}
            onClick={() => {
              setRows((current) => [...current, { id: null, upToDistanceM: '', fee: '' }]);
              setSaved(false);
            }}
          >
            {t('console.store.tiers.addTier')}
          </button>
        ) : null}
      </fieldset>
      {!readOnly ? (
        <button type="submit" disabled={busy} className={primaryButtonClassName}>
          {t(busy ? 'console.store.actions.saving' : 'console.store.tiers.save')}
        </button>
      ) : null}
    </form>
  );
}

export async function fetchAllTiers(storeId: string): Promise<DeliveryTier[]> {
  const api = getApiClient();
  const items: DeliveryTier[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.operations.listDeliveryTiers({
      path: { id: storeId },
      query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
    });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return items;
}

export async function fetchAllZones(storeId: string): Promise<DeliveryZone[]> {
  const api = getApiClient();
  const items: DeliveryZone[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.operations.listDeliveryZones({
      path: { id: storeId },
      query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
    });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return items;
}

// ---- delivery zones -----------------------------------------------------------

const EMPTY_ZONE: ZoneDraft = {
  name: '',
  fee: '',
  minOrderAmount: '',
  isActive: true,
  pointsText: '',
};

export function ZonesEditor({
  storeId,
  initial,
  readOnly,
}: {
  storeId: string;
  initial: DeliveryZone[];
  readOnly: boolean;
}) {
  const { locale, t } = useI18n();
  const [zones, setZones] = useState<DeliveryZone[]>(initial);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<ZoneDraft>(EMPTY_ZONE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof validateZoneDraft>>({});
  const [saved, setSaved] = useState(false);

  const refresh = async () => setZones(await fetchAllZones(storeId));

  const startEdit = (zone: DeliveryZone) => {
    setEditingId(zone.id);
    setDraft({
      name: zone.name,
      fee: zone.fee,
      minOrderAmount: zone.minOrderAmount,
      isActive: zone.isActive,
      pointsText: zonePointsText(zone),
      holes: zone.area.coordinates.slice(1),
    });
    setErrors({});
    setSaved(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const validation = validateZoneDraft(draft);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const api = getApiClient();
      const body = buildZoneBody(draft);
      if (editingId === 'new') {
        await api.operations.createDeliveryZone({ path: { id: storeId }, body });
      } else if (editingId !== null) {
        await api.operations.updateDeliveryZone({
          path: { id: storeId, zoneId: editingId },
          body,
        });
      }
      await refresh();
      setEditingId(null);
      setSaved(true);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (zoneId: string) => {
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.deleteDeliveryZone({ path: { id: storeId, zoneId } });
      await refresh();
      if (editingId === zoneId) setEditingId(null);
      setSaved(true);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const parsed = parseZonePoints(draft.pointsText);
  const zoneError = (field: keyof ZoneDraft): string | undefined =>
    errors[field] === undefined ? undefined : t(`console.store.validation.${errors[field]}`);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="console-section-title">{t('console.store.zones.title')}</h3>
      </div>
      <ErrorBanner error={error} />
      <SavedNote show={saved} />
      {zones.length === 0 && editingId === null ? (
        <p className="rounded-[18px] border border-dashed border-line bg-brand-cream p-6 text-center text-sm text-ink-muted">
          {t('console.store.zones.empty')}
        </p>
      ) : null}
      <ul className="space-y-2">
        {zones.map((zone) => (
          <li
            key={zone.id}
            className="flex flex-wrap items-center gap-3 rounded-[18px] border border-line bg-white px-4 py-3"
          >
            <span className="min-w-0 break-words font-semibold">{zone.name}</span>
            <span className="text-sm text-ink-muted">
              {t('console.store.zones.fee')}: {zone.fee}
              {' · '}
              {t('console.store.zones.minOrderAmount')}: {zone.minOrderAmount}
              {' · '}
              {t(zone.isActive ? 'console.store.zones.active' : 'console.store.zones.inactive')}
              {' · '}
              {t('console.store.zones.pointsPreview', {
                count: Math.max(0, (zone.area.coordinates[0]?.length ?? 1) - 1),
              })}
            </span>
            {!readOnly ? (
              <span className="ml-auto flex flex-wrap gap-1">
                <button
                  type="button"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
                  onClick={() => startEdit(zone)}
                >
                  {t('console.store.zones.editZone')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-danger-700 transition hover:bg-danger-50"
                  onClick={() => void remove(zone.id)}
                >
                  {t('console.store.zones.deleteZone')}
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>

      {editingId !== null ? (
        <form
          onSubmit={(event) => void submit(event)}
          noValidate
          className="rounded-[18px] border border-brand-600/30 bg-brand-cream p-4 space-y-4"
        >
          <h4 className="font-bold">
            {t(
              editingId === 'new'
                ? 'console.store.zones.newZoneTitle'
                : 'console.store.zones.editZoneTitle',
            )}
          </h4>
          <fieldset disabled={busy} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="zone-name" label={t('console.store.zones.name')} error={zoneError('name')}>
                <input
                  id="zone-name"
                  maxLength={100}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  className={inputClassName}
                />
              </Field>
              <Field id="zone-fee" label={t('console.store.zones.fee')} error={zoneError('fee')}>
                <input
                  id="zone-fee"
                  inputMode="decimal"
                  value={draft.fee}
                  onChange={(event) => setDraft({ ...draft, fee: event.target.value })}
                  className={inputClassName}
                />
              </Field>
              <Field
                id="zone-min"
                label={t('console.store.zones.minOrderAmount')}
                error={zoneError('minOrderAmount')}
              >
                <input
                  id="zone-min"
                  inputMode="decimal"
                  value={draft.minOrderAmount}
                  onChange={(event) => setDraft({ ...draft, minOrderAmount: event.target.value })}
                  className={inputClassName}
                />
              </Field>
            </div>
            <Field
              id="zone-points"
              label={t('console.store.zones.points')}
              hint={
                parsed.ok
                  ? `${t('console.store.zones.pointsHint')} ${t('console.store.zones.pointsPreview', { count: parsed.points.length })}`
                  : t('console.store.zones.pointsHint')
              }
              error={zoneError('pointsText')}
            >
              <textarea
                id="zone-points"
                rows={6}
                spellCheck={false}
                aria-invalid={errors.pointsText !== undefined}
                value={draft.pointsText}
                onChange={(event) => setDraft({ ...draft, pointsText: event.target.value })}
                className={`${inputClassName} font-mono text-sm`}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
                className="h-4 w-4 accent-brand-600"
              />
              {t('console.store.zones.isActive')}
            </label>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
              {t(busy ? 'console.store.actions.saving' : 'console.store.zones.saveZone')}
            </button>
            <button
              type="button"
              disabled={busy}
              className={secondaryButtonClassName}
              onClick={() => setEditingId(null)}
            >
              {t('console.store.zones.cancel')}
            </button>
          </div>
        </form>
      ) : !readOnly ? (
        <button
          type="button"
          className={secondaryButtonClassName}
          onClick={() => {
            setEditingId('new');
            setDraft(EMPTY_ZONE);
            setErrors({});
            setSaved(false);
          }}
        >
          {t('console.store.zones.addZone')}
        </button>
      ) : null}
    </div>
  );
}
