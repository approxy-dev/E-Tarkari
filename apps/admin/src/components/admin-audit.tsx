'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  EMPTY_AUDIT_FILTERS,
  auditDataLines,
  buildAuditQuery,
  validateAuditFilters,
  type AuditEntry,
  type AuditFilters,
} from '../lib/platform';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DetailRows,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';

/**
 * Audit-log browser (T9.08, on T7.05): newest-first keyset pages
 * over the closed action/entity vocabularies, actor/entity id and
 * Kathmandu-day range filters, and expandable before/after payload
 * detail. Payloads render exactly as the API redacts them; the
 * console additionally withholds secret-shaped keys if one ever
 * crosses (`auditDataLines`). Read-only — there is no write path.
 */

const PAGE_SIZE = 20;

export function AdminAudit() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(
    async (active: AuditFilters, cursor: string | null) => {
      try {
        const page = await getApiClient().operations.listAdminAudit({
          query: buildAuditQuery(active, cursor, PAGE_SIZE),
        });
        setEntries((current) =>
          cursor === null ? page.items : [...(current ?? []), ...page.items],
        );
        setNextCursor(page.nextCursor);
        setLoadError(null);
      } catch (caught) {
        setLoadError(renderApiError(caught, locale));
      }
    },
    [locale],
  );

  useEffect(() => {
    if (allowed) void load(filters, null);
  }, [allowed, filters, load]);

  if (!allowed) return panel;

  const set = <K extends keyof AuditFilters>(field: K, value: AuditFilters[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const invalid = validateAuditFilters(draft);
    if (invalid !== null) {
      setFilterError(t(`console.platform.audit.validation.${invalid}`));
      return;
    }
    setFilterError(null);
    setExpanded(new Set());
    setEntries(null);
    setFilters(draft);
  };

  const clear = () => {
    setDraft(EMPTY_AUDIT_FILTERS);
    setFilterError(null);
    setExpanded(new Set());
    setEntries(null);
    setFilters(EMPTY_AUDIT_FILTERS);
  };

  const filtered =
    filters.action !== '' ||
    filters.entityType !== '' ||
    filters.entityId !== '' ||
    filters.actorId !== '' ||
    filters.fromDay !== '' ||
    filters.toDay !== '';

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.platform')}
        title={t('console.platform.audit.title')}
        subtitle={t('console.platform.audit.subtitle')}
      />
      <ErrorState error={loadError} onRetry={() => void load(filters, null)} />

      <form
        onSubmit={apply}
        noValidate
        className="space-y-4 rounded-[18px] border border-line bg-surface p-5 shadow-card"
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="audit-action" label={t('console.platform.audit.filterAction')}>
            <select
              id="audit-action"
              value={draft.action}
              onChange={(event) => set('action', event.target.value)}
              className={inputClassName}
            >
              <option value="">{t('console.platform.audit.allActions')}</option>
              {AUDIT_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </select>
          </Field>
          <Field id="audit-entity-type" label={t('console.platform.audit.filterEntityType')}>
            <select
              id="audit-entity-type"
              value={draft.entityType}
              onChange={(event) => set('entityType', event.target.value)}
              className={inputClassName}
            >
              <option value="">{t('console.platform.audit.allEntityTypes')}</option>
              {AUDIT_ENTITY_TYPES.map((entityType) => (
                <option key={entityType} value={entityType}>
                  {entityType}
                </option>
              ))}
            </select>
          </Field>
          <Field id="audit-entity-id" label={t('console.platform.audit.filterEntityId')}>
            <input
              id="audit-entity-id"
              autoComplete="off"
              value={draft.entityId}
              onChange={(event) => set('entityId', event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="audit-actor-id" label={t('console.platform.audit.filterActorId')}>
            <input
              id="audit-actor-id"
              autoComplete="off"
              value={draft.actorId}
              onChange={(event) => set('actorId', event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="audit-from" label={t('console.platform.audit.filterFrom')}>
            <input
              id="audit-from"
              type="date"
              value={draft.fromDay}
              onChange={(event) => set('fromDay', event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="audit-to" label={t('console.platform.audit.filterTo')}>
            <input
              id="audit-to"
              type="date"
              value={draft.toDay}
              onChange={(event) => set('toDay', event.target.value)}
              className={inputClassName}
            />
          </Field>
        </div>
        {filterError !== null ? (
          <p role="alert" className="text-sm font-medium text-danger-700">
            {filterError}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.platform.audit.apply')}
          </button>
          <button type="button" onClick={clear} className={secondaryButtonClassName}>
            {t('console.platform.audit.clear')}
          </button>
        </div>
      </form>

      {entries === null ? (
        loadError === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.platform.common.loading')}
          </p>
        ) : null
      ) : entries.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          {t(filtered ? 'console.platform.audit.emptyFiltered' : 'console.platform.common.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {entries.map((entry) => {
            const isOpen = expanded.has(entry.id);
            return (
              <li
                key={entry.id}
                className="rounded-[18px] border border-line bg-surface shadow-card p-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-semibold">{entry.action}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <MetaChip>
                        {entry.entityType}
                        {entry.entityId !== null ? ` · ${entry.entityId}` : ''}
                      </MetaChip>
                      <MetaChip>
                        {entry.actor === null
                          ? t('console.platform.audit.systemActor')
                          : `${entry.actor.fullName} (${t(`console.roles.${entry.actor.role}`)}) ${fmt.digits(entry.actor.phoneMasked)}`}
                      </MetaChip>
                      <MetaChip>{fmt.timestamp(entry.createdAt)}</MetaChip>
                    </div>
                  </div>
                  <ActionButton
                    label={t(
                      isOpen ? 'console.admin.common.hideDetails' : 'console.admin.common.details',
                    )}
                    onClick={() =>
                      setExpanded((current) => {
                        const next = new Set(current);
                        if (next.has(entry.id)) next.delete(entry.id);
                        else next.add(entry.id);
                        return next;
                      })
                    }
                  />
                </div>
                {isOpen ? (
                  <div className="mt-3 space-y-4">
                    <DetailRows
                      rows={[
                        { label: t('console.platform.audit.action'), value: entry.action },
                        { label: t('console.platform.audit.entity'), value: entry.entityType },
                        {
                          label: t('console.platform.audit.entityId'),
                          value: entry.entityId ?? t('console.platform.audit.noData'),
                        },
                        {
                          label: t('console.platform.audit.actor'),
                          value:
                            entry.actor === null
                              ? t('console.platform.audit.systemActor')
                              : `${entry.actor.fullName} · ${entry.actor.id}`,
                        },
                        {
                          label: t('console.platform.audit.time'),
                          value: fmt.timestamp(entry.createdAt),
                        },
                      ]}
                    />
                    <AuditData title={t('console.platform.audit.oldData')} data={entry.oldData} />
                    <AuditData title={t('console.platform.audit.newData')} data={entry.newData} />
                  </div>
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
          void load(filters, nextCursor).finally(() => setLoadingMore(false));
        }}
      />
    </div>
  );
}

function AuditData({ title, data }: { title: string; data: Record<string, unknown> | null }) {
  const { t } = useI18n();
  const lines = auditDataLines(data, t('console.platform.audit.redacted'));
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {lines.length === 0 ? (
        <p className="mt-1 rounded-[14px] border border-dashed border-line px-4 py-4 text-center text-sm text-ink-muted">
          {t('console.platform.audit.noData')}
        </p>
      ) : (
        <dl className="mt-2 grid gap-x-6 gap-y-2 rounded-[14px] bg-brand-cream px-4 py-3 text-sm sm:grid-cols-2">
          {lines.map((line, index) => (
            <div key={`${line.key}-${index}`} className="flex flex-wrap gap-x-2">
              <dt className="font-medium text-ink-muted">{line.key}</dt>
              <dd className="break-all text-ink">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
