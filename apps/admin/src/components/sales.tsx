'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { formatQuantity } from '@etarkari/shared/quantity';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { chartBarPercents } from '../lib/rider-admin';
import {
  defaultSalesRange,
  salesPresetRange,
  salesReportCsv,
  salesReportCsvFilename,
  validateSalesRange,
  type SalesReport,
} from '../lib/store-money';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { useStoreSection } from './store-section';

/**
 * Store sales report (T9.05): Kathmandu-day range, server totals,
 * daily rows and top products, plus a client-side CSV of the
 * already-fetched rows (roadmap exit note — no export endpoint).
 * The console hides this money page from plain staff even though
 * the endpoint would answer them (T9.01 decision, stricter UI);
 * the URL answers the forbidden panel for staff.
 */

type Preset = 'last7' | 'last30' | 'last90';

export function Sales() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { store, panel } = useStoreSection('sales');
  const [range, setRange] = useState(defaultSalesRange);
  const [draftFrom, setDraftFrom] = useState(range.from);
  const [draftTo, setDraftTo] = useState(range.to);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [report, setReport] = useState<SalesReport | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const storeId = store?.id ?? null;

  const load = useCallback(
    async (from: string, to: string) => {
      if (storeId === null) return;
      setError(null);
      try {
        const result = await getApiClient().operations.getStoreSalesReport({
          path: { id: storeId },
          query: { from, to },
        });
        setReport(result);
      } catch (caught) {
        setError(renderApiError(caught, locale));
      }
    },
    [storeId, locale],
  );

  useEffect(() => {
    setReport(null);
    void load(range.from, range.to);
  }, [load, range]);

  if (panel !== null || store === null) return panel;

  const applyRange = (from: string, to: string) => {
    const invalid = validateSalesRange(from, to);
    if (invalid !== null) {
      setRangeError(t(`console.sales.validation.${invalid}`));
      return;
    }
    setRangeError(null);
    setDraftFrom(from);
    setDraftTo(to);
    setRange({ from, to });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    applyRange(draftFrom, draftTo);
  };

  const downloadCsv = () => {
    if (report === null) return;
    const blob = new Blob([salesReportCsv(report)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = salesReportCsvFilename(report);
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const totals = report?.totals;
  // Daily rows render newest first for scanning; the CSV keeps the
  // server's oldest-first order.
  const dailyNewestFirst = report === null ? [] : [...report.daily].reverse();

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="console-page-title">{t('console.sales.title')}</h1>
        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
          {pickLocalized(locale, store.nameEn, store.nameNe)}
        </span>
      </header>

      <form onSubmit={submit} noValidate className="space-y-3">
        <div className="flex flex-wrap items-end gap-2 [&>*]:min-w-0">
          <Field id="sales-from" label={t('console.sales.from')}>
            <input
              id="sales-from"
              type="date"
              value={draftFrom}
              onChange={(event) => setDraftFrom(event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="sales-to" label={t('console.sales.to')}>
            <input
              id="sales-to"
              type="date"
              value={draftTo}
              onChange={(event) => setDraftTo(event.target.value)}
              className={inputClassName}
            />
          </Field>
          <button type="submit" className="sheet-btn-primary min-h-11">
            {t('console.sales.apply')}
          </button>
          {(['last7', 'last30', 'last90'] as Preset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              className={secondaryButtonClassName}
              onClick={() => {
                const next = salesPresetRange(preset);
                applyRange(next.from, next.to);
              }}
            >
              {t(`console.sales.presets.${preset}`)}
            </button>
          ))}
          {report !== null ? (
            <button type="button" className={secondaryButtonClassName} onClick={downloadCsv}>
              {t('console.sales.downloadCsv')}
            </button>
          ) : null}
        </div>
        {rangeError !== null ? (
          <p role="alert" className="text-sm font-medium text-danger-700">
            {rangeError}
          </p>
        ) : null}
      </form>

      <ErrorState error={error} onRetry={() => void load(range.from, range.to)} />

      {report === null || totals === undefined ? (
        error === null ? (
          <LoadingState message={t('console.sales.loading')} />
        ) : null
      ) : (
        <>
          <section
            aria-label={t('console.sales.totalsTitle', {
              from: fmt.day(report.from),
              to: fmt.day(report.to),
            })}
            className="console-card p-4 sm:p-5"
          >
            <h2 className="console-section-title">
              {t('console.sales.totalsTitle', {
                from: fmt.day(report.from),
                to: fmt.day(report.to),
              })}
            </h2>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-[18px] bg-brand-cream px-4 py-3">
                <dt className="sheet-stat-label">{t('console.sales.revenue')}</dt>
                <dd className="mt-1 break-words text-2xl font-extrabold text-accent-700">
                  {fmt.money(totals.revenue)}
                </dd>
              </div>
              <div className="rounded-[18px] bg-brand-cream px-4 py-3">
                <dt className="sheet-stat-label">{t('console.sales.deliveredOrders')}</dt>
                <dd className="mt-1 break-words text-2xl font-extrabold text-brand-900">
                  {fmt.digits(String(totals.deliveredOrders))}
                </dd>
              </div>
              <div className="rounded-[18px] bg-brand-cream px-4 py-3">
                <dt className="sheet-stat-label">{t('console.sales.ordersPlaced')}</dt>
                <dd className="mt-1 break-words text-2xl font-extrabold text-brand-900">
                  {fmt.digits(String(totals.ordersPlaced))}
                </dd>
              </div>
            </dl>
          </section>

          {report.daily.length > 1 ? (
            <section aria-label={t('console.sales.dailyTitle')} className="console-card p-4 sm:p-5">
              <h2 className="console-section-title">{t('console.sales.dailyTitle')}</h2>
              <div
                className="mt-5 flex h-40 items-end gap-2 overflow-x-auto pb-1"
                role="img"
                aria-label={t('console.sales.dailyTitle')}
              >
                {report.daily.map((day, index) => {
                  const percents = chartBarPercents(report.daily.map((row) => row.revenue));
                  return (
                    <div
                      key={day.date}
                      className="flex h-full min-w-10 flex-1 flex-col items-center justify-end gap-2"
                    >
                      <span className="max-w-full truncate text-[11px] font-semibold text-ink-muted">
                        {fmt.money(day.revenue)}
                      </span>
                      <div
                        title={t('console.dashboard.chartBar', {
                          day: fmt.day(day.date),
                          amount: fmt.money(day.revenue),
                        })}
                        className={`w-full max-w-14 rounded-t-lg ${
                          index === report.daily.length - 1 ? 'bg-brand-900' : 'bg-brand-200'
                        }`}
                        style={{
                          height: `${Math.max(percents[index] ?? 0, 2)}%`,
                          minHeight: 4,
                        }}
                      />
                      <span className="max-w-full truncate text-[11px] font-medium text-ink-muted">
                        {fmt.day(day.date)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section aria-label={t('console.sales.topProductsTitle')} className="space-y-3">
            <h2 className="console-section-title">{t('console.sales.topProductsTitle')}</h2>
            {report.topProducts.length === 0 ? (
              <EmptyState>{t('console.sales.topEmpty')}</EmptyState>
            ) : (
              <div className="console-card overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.product')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.quantity')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.orders')}
                      </th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">
                        {t('console.sales.revenue')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.topProducts.map((product) => (
                      <tr key={product.variantId} className="border-b border-line last:border-0">
                        <td className="px-4 py-2">
                          <span className="font-medium">
                            {pickLocalized(locale, product.productNameEn, product.productNameNe)}
                          </span>{' '}
                          <span className="text-ink-muted">
                            {pickLocalized(locale, product.variantNameEn, product.variantNameNe)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2">
                          {fmt.digits(formatQuantity(product.quantity))}{' '}
                          {t(`units.${product.unit}`)}
                        </td>
                        <td className="px-4 py-2">{fmt.digits(String(product.orders))}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-bold text-accent-700">
                          {fmt.money(product.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label={t('console.sales.dailyTitle')} className="space-y-3">
            <h2 className="console-section-title">{t('console.sales.dailyTitle')}</h2>
            {dailyNewestFirst.length === 0 ? (
              <EmptyState>{t('console.sales.dailyEmpty')}</EmptyState>
            ) : (
              <div className="console-card overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.date')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.ordersPlaced')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t('console.sales.deliveredOrders')}
                      </th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">
                        {t('console.sales.revenue')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyNewestFirst.map((day) => (
                      <tr key={day.date} className="border-b border-line last:border-0">
                        <td className="whitespace-nowrap px-4 py-2 font-semibold">
                          {fmt.day(day.date)}
                        </td>
                        <td className="px-4 py-2">{fmt.digits(String(day.ordersPlaced))}</td>
                        <td className="px-4 py-2">{fmt.digits(String(day.deliveredOrders))}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-bold text-accent-700">
                          {fmt.money(day.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
