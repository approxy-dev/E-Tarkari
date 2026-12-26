'use client';

import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  SETTING_GROUPS,
  buildSettingsPatch,
  formatSettingValue,
  parseSettingDraft,
  settingDefinition,
  settingDraftFrom,
  settingValuesEqual,
  type PlatformSetting,
  type SettingDefinition,
  type SettingDraft,
  type SettingValue,
} from '../lib/platform';
import { ErrorBanner, Field, inputClassName } from './auth-shell';
import { ErrorState } from './states';
import { AdminPageHeader, DecisionConfirm, useAdminSection } from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Platform settings (T9.08, on T7.02): one typed control per
 * allowlisted key, generated from the registry in `lib/platform.ts`
 * that mirrors the API catalog and per-key bounds — never raw JSON.
 * Settings render in registry groups; a key the API returns that
 * the registry does not know renders read-only with an explanation
 * instead of crashing or offering an unsafe editor. Each save
 * patches exactly one key; the dangerous availability toggles
 * (maintenance, COD) confirm with their consequence first. Changes
 * are live immediately: the apps read them on the next
 * `GET /app/config`.
 */

export function AdminSettings() {
  const { locale, t } = useI18n();
  const { allowed, panel } = useAdminSection();
  const [settings, setSettings] = useState<PlatformSetting[] | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await getApiClient().operations.getAdminSettings();
      setSettings(result.settings);
      setLoadError(null);
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return panel;

  const byKey = new Map((settings ?? []).map((setting) => [setting.key, setting]));
  const unknown = (settings ?? []).filter((setting) => settingDefinition(setting.key) === null);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow={t('console.navGroups.platform')}
        title={t('console.platform.settings.title')}
        subtitle={t('console.platform.settings.subtitle')}
      />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      <ErrorState error={loadError} onRetry={() => void load()} />

      {settings === null ? (
        loadError === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.platform.common.loading')}
          </p>
        ) : null
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {SETTING_GROUPS.map((group) => {
            const groupSettings = settings.filter(
              (setting) => settingDefinition(setting.key)?.group === group,
            );
            if (groupSettings.length === 0) return null;
            return (
              <section
                key={group}
                aria-label={t(`console.platform.settings.groups.${group}`)}
                className="rounded-[18px] border border-line bg-surface shadow-card p-5"
              >
                <h2 className="console-section-title">
                  {t(`console.platform.settings.groups.${group}`)}
                </h2>
                <div className="mt-2 divide-y divide-line">
                  {groupSettings.map((setting) => {
                    const definition = settingDefinition(setting.key);
                    if (definition === null) return null;
                    return (
                      <SettingEditor
                        key={`${setting.key}-${formatSettingValue(setting.value)}`}
                        setting={setting}
                        definition={definition}
                        onSaved={async (message) => {
                          setSavedMessage(message);
                          await load();
                        }}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })}
          {unknown.map((setting) => (
            <section
              key={setting.key}
              className="rounded-[18px] border border-line bg-surface shadow-card p-5"
            >
              <h2 className="console-section-title">
                {t('console.platform.settings.unknownTitle', { key: setting.key })}
              </h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <MetaChip tone="danger">{t('console.platform.settings.unknownHelp')}</MetaChip>
                <MetaChip>
                  {t('console.platform.settings.current', {
                    value: formatSettingValue(setting.value),
                  })}
                </MetaChip>
              </div>
            </section>
          ))}
          {byKey.size === 0 ? (
            <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted xl:col-span-2">
              {t('console.platform.common.empty')}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function SettingEditor({
  setting,
  definition,
  onSaved,
}: {
  setting: PlatformSetting;
  definition: SettingDefinition;
  onSaved: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [draft, setDraft] = useState<SettingDraft>(() => settingDraftFrom(setting.value));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<SettingValue | null>(null);

  const label = t(`console.platform.settings.key.${setting.key}.label`);
  const help = t(`console.platform.settings.key.${setting.key}.help`);
  const control = definition.control;
  const dangerous = control.kind === 'boolean' ? control.dangerous : undefined;

  const save = async (value: SettingValue) => {
    await getApiClient().operations.updateAdminSettings({
      body: buildSettingsPatch(setting.key, value),
    });
    await onSaved(t('console.platform.settings.saved', { name: label }));
  };

  const submit = async () => {
    const parsed = parseSettingDraft(definition, draft);
    if (!parsed.ok) {
      setFieldError(t(`console.platform.settings.validation.${parsed.error}`));
      return;
    }
    setFieldError(null);
    if (settingValuesEqual(parsed.value, setting.value)) {
      setFieldError(t('console.platform.common.noChanges'));
      return;
    }
    if (dangerous !== undefined) {
      setConfirming(parsed.value);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save(parsed.value);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const confirmCopy =
    dangerous === 'maintenance'
      ? confirming === true
        ? {
            title: 'console.platform.settings.confirmMaintenanceOnTitle',
            help: 'console.platform.settings.confirmMaintenanceOnHelp',
          }
        : {
            title: 'console.platform.settings.confirmMaintenanceOffTitle',
            help: 'console.platform.settings.confirmMaintenanceOffHelp',
          }
      : confirming === true
        ? {
            title: 'console.platform.settings.confirmCodOnTitle',
            help: 'console.platform.settings.confirmCodOnHelp',
          }
        : {
            title: 'console.platform.settings.confirmCodOffTitle',
            help: 'console.platform.settings.confirmCodOffHelp',
          };

  const boundsHint =
    control.kind === 'percent'
      ? t('console.platform.settings.percentHint', {
          min: fmt.digits(String(control.min)),
          max: fmt.digits(String(control.max)),
          decimals: fmt.digits(String(control.maxDecimals)),
        })
      : control.kind === 'integer'
        ? t('console.platform.settings.boundsHint', {
            min: fmt.digits(String(control.min)),
            max: fmt.digits(String(control.max)),
          })
        : undefined;

  return (
    <article className="py-4 first:pt-2 last:pb-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{label}</h3>
          <p className="mt-1 max-w-prose break-words text-sm text-ink-muted">{help}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <MetaChip tone="ok">
              {t('console.platform.settings.current', {
                value:
                  typeof setting.value === 'boolean'
                    ? t(
                        setting.value
                          ? 'console.platform.settings.on'
                          : 'console.platform.settings.off',
                      )
                    : formatSettingValue(setting.value),
              })}
            </MetaChip>
            <MetaChip>
              {t('console.platform.settings.defaultValue', {
                value:
                  typeof setting.defaultValue === 'boolean'
                    ? t(
                        setting.defaultValue
                          ? 'console.platform.settings.on'
                          : 'console.platform.settings.off',
                      )
                    : formatSettingValue(setting.defaultValue),
              })}
            </MetaChip>
            <MetaChip>
              {setting.updatedAt === null
                ? t('console.platform.settings.neverChanged')
                : t('console.platform.settings.lastChanged', {
                    time: fmt.timestamp(setting.updatedAt),
                  })}
            </MetaChip>
          </div>
        </div>
        {typeof setting.value === 'boolean' ? (
          <StatusBadge tone={setting.value ? 'ok' : 'muted'}>
            {t(setting.value ? 'console.platform.settings.on' : 'console.platform.settings.off')}
          </StatusBadge>
        ) : null}
      </div>

      <ErrorBanner error={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {control.kind === 'boolean' ? (
          <label
            htmlFor={`setting-${setting.key}`}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <input
              id={`setting-${setting.key}`}
              type="checkbox"
              role="switch"
              aria-checked={draft.bool}
              checked={draft.bool}
              onChange={(event) =>
                setDraft((current) => ({ ...current, bool: event.target.checked }))
              }
              className="h-5 w-5 shrink-0 accent-brand-700"
            />
            {t(draft.bool ? 'console.platform.settings.on' : 'console.platform.settings.off')}
          </label>
        ) : control.kind === 'enum' ? (
          <Field id={`setting-${setting.key}`} label={label} error={fieldError}>
            <select
              id={`setting-${setting.key}`}
              value={draft.text}
              onChange={(event) =>
                setDraft((current) => ({ ...current, text: event.target.value }))
              }
              className={inputClassName}
            >
              {control.options.map((option) => (
                <option key={option} value={option}>
                  {t(
                    option === 'en'
                      ? 'console.platform.settings.languageEn'
                      : 'console.platform.settings.languageNe',
                  )}
                </option>
              ))}
            </select>
          </Field>
        ) : control.kind === 'versionPair' ? (
          <>
            <Field
              id={`setting-${setting.key}-android`}
              label={t('console.platform.settings.versionAndroid')}
              error={fieldError}
            >
              <input
                id={`setting-${setting.key}-android`}
                autoComplete="off"
                inputMode="decimal"
                value={draft.android}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, android: event.target.value }))
                }
                aria-invalid={fieldError !== null}
                className={`${inputClassName} w-full max-w-32`}
              />
            </Field>
            <Field
              id={`setting-${setting.key}-ios`}
              label={t('console.platform.settings.versionIos')}
            >
              <input
                id={`setting-${setting.key}-ios`}
                autoComplete="off"
                inputMode="decimal"
                value={draft.ios}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, ios: event.target.value }))
                }
                aria-invalid={fieldError !== null}
                className={`${inputClassName} w-full max-w-32`}
              />
            </Field>
          </>
        ) : (
          <Field id={`setting-${setting.key}`} label={label} hint={boundsHint} error={fieldError}>
            <input
              id={`setting-${setting.key}`}
              autoComplete="off"
              inputMode={control.kind === 'phone' ? 'tel' : 'decimal'}
              value={draft.text}
              onChange={(event) =>
                setDraft((current) => ({ ...current, text: event.target.value }))
              }
              aria-invalid={fieldError !== null}
              className={`${inputClassName} w-full max-w-48`}
            />
          </Field>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {t(busy ? 'console.admin.common.working' : 'console.platform.settings.save')}
        </button>
      </div>
      {control.kind !== 'percent' &&
      control.kind !== 'integer' &&
      control.kind !== 'versionPair' &&
      fieldError !== null ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger-700">
          {fieldError}
        </p>
      ) : null}

      {confirming !== null ? (
        <DecisionConfirm
          title={t(confirmCopy.title)}
          help={t(confirmCopy.help)}
          confirmLabel={t('console.platform.settings.save')}
          danger={confirming === true && dangerous === 'maintenance'}
          reason="none"
          onCancel={() => setConfirming(null)}
          onConfirm={async () => {
            await save(confirming);
            setConfirming(null);
          }}
        />
      ) : null}
    </article>
  );
}
