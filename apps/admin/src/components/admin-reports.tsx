'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  defaultReportRange,
  overviewReportCsv,
  paymentsReportCsv,
  reportCsvFilename,
  reportPresetRange,
  ridersReportCsv,
  validateReportRange,
  type OverviewReport,
  type PaymentsReport,
  type RidersReport,
} from '../lib/platform';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import { AdminPageHeader, useAdminSection } from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';

/**
 * Admin reports (T9.08, on T7.08 overview/riders and T5.09
 * payments): one Kathmandu-day range with presets (the T9.05 sales
 * pattern), server totals rendered as sent — money decimal strings
 * formatted, never recomputed — and a client CSV of the fetched
 * rows per tab. Current values (COD outstanding, pending refunds,
 * wallet liability, reconciliation) are labelled current, never
 * blended into the range figures.
 */

type Tab = 'overview' | 'riders' | 'payments';
type Preset = 'last7' | 'last30' | 'last90';

export function AdminReports() {
  const { locale, t } = useI18n();
  const { allowed, panel } = useAdminSection();
  const [tab, setTab] = useState<Tab>('overview');
  const [range, setRange] = useState(defaultReportRange);
  const [draftFrom, setDraftFrom] = useState(range.from);
  const [draftTo, setDraftTo] = useState(range.to);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewReport | null>(null);
  const [riders, setRiders] = useState<RidersReport | null>(null);
  const [payments, setPayments] = useState<PaymentsReport | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const load = useCallback(
    async (activeTab: Tab, from: string, to: string) => {
      setError(null);
      try {
        const api = getApiClient();
        if (activeTab === 'overview') {
          setOverview(await api.operations.getAdminOverviewReport({ query: { from, to } }));
        } else if (activeTab === 'riders') {
          setRiders(await api.operations.getAdminRidersReport({ query: { from, to } }));
        } else {
          setPayments(await api.operations.getAdminPaymentsReport({ query: { from, to } }));
        }
      } catch (caught) {
        setError(renderApiError(caught, locale));
      }
    },
    [locale],
  );

  useEffect(() => {
    if (allowed) void load(tab, range.from, range.to);
  }, [allowed, tab, range, load]);

  if (!allowed) return panel;

  const applyRange = (from: string, to: string) => {
    const invalid = validateReportRange(from, to);
    if (invalid !== null) {
      setRangeError(t(`console.platform.reports.validation.${invalid}`));
      return;
    }
    setRangeError(null);
    setDraftFrom(from);
    setDraftTo(to);
    setOverview(null);
    setRiders(null);
    setPayments(null);
    setRange({ from, to });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    applyRange(draftFrom, draftTo);
  };

  const downloadCsv = () => {
    const content =
      tab === 'overview' && overview !== null
        ? overviewReportCsv(overview)
        : tab === 'riders' && riders !== null
          ? ridersReportCsv(riders)
          : tab === 'payments' && payments !== null
            ? paymentsReportCsv(payments)
            : null;
    if (content === null) return;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = reportCsvFilename(tab, range.from, range.to);
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const hasReport =
    (tab === 'overview' && overview !== null) ||
    (tab === 'riders' && riders !== null) ||
    (tab === 'payments' && payments !== null);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.platform')}
        title={t('console.platform.reports.title')}
        subtitle={t('console.platform.reports.subtitle')}
      />

      <div
        role="tablist"
        aria-label={t('console.platform.reports.title')}
        className="flex flex-wrap gap-2"
      >
        {(['overview', 'riders', 'payments'] as Tab[]).map((candidate) => (
          <button
            key={candidate}
            type="button"
            role="tab"
            aria-selected={tab === candidate}
            onClick={() => setTab(candidate)}
            className={
              tab === candidate
                ? 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700'
                : secondaryButtonClassName
            }
          >
            {t(`console.platform.reports.tabs.${candidate}`)}
          </button>
        ))}
      </div>

      <form
        onSubmit={submit}
        noValidate
        className="space-y-3 rounded-[18px] border border-line bg-surface p-5 shadow-card"
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field id="report-from" label={t('console.platform.reports.from')}>
            <input
              id="report-from"
              type="date"
              value={draftFrom}
              onChange={(event) => setDraftFrom(event.target.value)}
              className={inputClassName}
            />
          </Field>
          <Field id="report-to" label={t('console.platform.reports.to')}>
            <input
              id="report-to"
              type="date"
              value={draftTo}
              onChange={(event) => setDraftTo(event.target.value)}
              className={inputClassName}
            />
          </Field>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.platform.reports.apply')}
          </button>
          {(['last7', 'last30', 'last90'] as Preset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              className={secondaryButtonClassName}
              onClick={() => {
                const next = reportPresetRange(preset);
                applyRange(next.from, next.to);
              }}
            >
              {t(`console.platform.reports.presets.${preset}`)}
            </button>
          ))}
          {hasReport ? (
            <button type="button" className={secondaryButtonClassName} onClick={downloadCsv}>
              {t('console.platform.reports.downloadCsv')}
            </button>
          ) : null}
        </div>
        {rangeError !== null ? (
          <p role="alert" className="text-sm font-medium text-danger-700">
            {rangeError}
          </p>
        ) : null}
      </form>

      <ErrorState error={error} onRetry={() => void load(tab, range.from, range.to)} />

      {!hasReport ? (
        error === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.platform.common.loading')}
          </p>
        ) : null
      ) : tab === 'overview' && overview !== null ? (
        <OverviewSection report={overview} />
      ) : tab === 'riders' && riders !== null ? (
        <RidersSection report={riders} />
      ) : tab === 'payments' && payments !== null ? (
        <PaymentsSection report={payments} />
      ) : null}
    </div>
  );
}

function StatGrid({ stats }: { stats: Array<{ label: string; value: string; help?: string }> }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map((stat) => (
        <div key={stat.label} className="min-w-0 rounded-[14px] bg-brand-cream px-4 py-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {stat.label}
          </dt>
          <dd className="mt-1 break-words text-xl font-bold text-brand-900">{stat.value}</dd>
          {stat.help !== undefined ? (
            <dd className="mt-1 text-xs text-ink-muted">{stat.help}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

function ReportCard({
  title,
  help,
  children,
}: {
  title: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-[18px] border border-line bg-surface shadow-card p-5"
    >
      <h2 className="text-base font-bold">{title}</h2>
      {help !== undefined ? (
        <p className="mt-1 max-w-prose text-sm text-ink-muted">{help}</p>
      ) : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function SimpleTable({
  headers,
  rows,
  emptyLabel,
}: {
  headers: string[];
  rows: string[][];
  emptyLabel: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-[14px] border border-dashed border-line px-4 py-6 text-center text-sm text-ink-muted">
        {emptyLabel}
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[480px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-muted">
            {headers.map((header) => (
              <th key={header} scope="col" className="py-2 pr-4 font-medium">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-line/60">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="py-2 pr-4 [overflow-wrap:anywhere]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OverviewSection({ report }: { report: OverviewReport }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const title = t('console.platform.reports.totalsTitle', {
    from: fmt.day(report.from),
    to: fmt.day(report.to),
  });
  return (
    <div className="space-y-5">
      <ReportCard title={title}>
        <StatGrid
          stats={[
            {
              label: t('console.platform.reports.overview.gmv'),
              value: fmt.money(report.gmv),
            },
            {
              label: t('console.platform.reports.overview.averageOrderValue'),
              value: fmt.money(report.averageOrderValue),
            },
            {
              label: t('console.platform.reports.overview.deliveredOrders'),
              value: fmt.digits(String(report.deliveredOrders)),
            },
            {
              label: t('console.platform.reports.overview.totalOrders'),
              value: fmt.digits(String(report.totalOrders)),
            },
            {
              label: t('console.platform.reports.overview.cancellationRate'),
              value: `${fmt.digits(report.cancellationRatePct)}%`,
            },
            {
              label: t('console.platform.reports.overview.commissionEarned'),
              value: fmt.money(report.commissionEarned),
            },
            {
              label: t('console.platform.reports.overview.deliveryMargin'),
              value: fmt.money(report.deliveryMargin),
            },
            {
              label: t('console.platform.reports.overview.refundsProcessed'),
              value: fmt.money(report.refundsProcessed.amount),
              help: t('console.platform.reports.overview.refundsCount', {
                count: fmt.digits(String(report.refundsProcessed.count)),
              }),
            },
            {
              label: t('console.platform.reports.overview.newUsers'),
              value: fmt.digits(String(report.newUsersTotal)),
            },
            {
              label: t('console.platform.reports.overview.newStores'),
              value: fmt.digits(String(report.newStores)),
            },
            {
              label: t('console.platform.reports.overview.newRiders'),
              value: fmt.digits(String(report.newRiders)),
            },
          ]}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.overview.ordersByStatus')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.overview.status'),
            t('console.platform.reports.count'),
          ]}
          rows={report.ordersByStatus.map((row) => [
            t(`console.orders.status.${row.status}`),
            fmt.digits(String(row.count)),
          ])}
          emptyLabel={t('console.platform.common.empty')}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.overview.newUsersByRole')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.overview.role'),
            t('console.platform.reports.count'),
          ]}
          rows={report.newUsersByRole.map((row) => [
            t(`console.roles.${row.role}`),
            fmt.digits(String(row.count)),
          ])}
          emptyLabel={t('console.platform.common.empty')}
        />
      </ReportCard>
    </div>
  );
}

function RidersSection({ report }: { report: RidersReport }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const title = t('console.platform.reports.totalsTitle', {
    from: fmt.day(report.from),
    to: fmt.day(report.to),
  });
  return (
    <div className="space-y-5">
      <ReportCard title={title}>
        <StatGrid
          stats={[
            {
              label: t('console.platform.reports.riders.deliveries'),
              value: fmt.digits(String(report.summary.deliveries)),
            },
            {
              label: t('console.platform.reports.riders.earnings'),
              value: fmt.money(report.summary.earnings),
            },
            {
              label: t('console.platform.reports.riders.activeRiders'),
              value: fmt.digits(String(report.summary.activeRiders)),
            },
            {
              label: t('console.platform.reports.riders.codOutstanding'),
              value: fmt.money(report.summary.codOutstanding),
            },
            {
              label: t('console.platform.reports.riders.ridersWithCod'),
              value: fmt.digits(String(report.summary.ridersWithCodOutstanding)),
            },
          ]}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.riders.tableTitle')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.riders.rider'),
            t('console.platform.reports.riders.deliveries'),
            t('console.platform.reports.riders.earnings'),
            t('console.platform.reports.riders.codOutstanding'),
          ]}
          rows={report.riders.map((row) => [
            row.riderId,
            fmt.digits(String(row.deliveries)),
            fmt.money(row.earnings),
            fmt.money(row.codOutstanding),
          ])}
          emptyLabel={t('console.platform.reports.riders.empty')}
        />
        {report.truncated ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <MetaChip>
              {t('console.platform.reports.riders.truncated', {
                shown: fmt.digits(String(report.riders.length)),
                total: fmt.digits(String(report.ridersTotal)),
              })}
            </MetaChip>
          </div>
        ) : null}
      </ReportCard>
    </div>
  );
}

function PaymentsSection({ report }: { report: PaymentsReport }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const title = t('console.platform.reports.totalsTitle', {
    from: fmt.day(report.from),
    to: fmt.day(report.to),
  });
  const summary = report.summary;
  const reconciliation = report.reconciliation;
  return (
    <div className="space-y-5">
      <ReportCard title={title}>
        <StatGrid
          stats={[
            {
              label: t('console.platform.reports.payments.orderPaymentsCollected'),
              value: fmt.money(summary.orderPaymentsCollected),
            },
            {
              label: t('console.platform.reports.payments.walletTopupsCollected'),
              value: fmt.money(summary.walletTopupsCollected),
            },
            {
              label: t('console.platform.reports.payments.refundsProcessed'),
              value: fmt.money(summary.refundsProcessed),
            },
            {
              label: t('console.platform.reports.payments.netCollected'),
              value: fmt.money(summary.netCollected),
            },
            {
              label: t('console.platform.reports.payments.pendingRefunds'),
              value: fmt.money(summary.pendingRefundAmount),
              help: t('console.platform.reports.payments.pendingRefundsCount', {
                count: fmt.digits(String(summary.pendingRefundCount)),
              }),
            },
            {
              label: t('console.platform.reports.payments.walletLiability'),
              value: fmt.money(summary.walletBalanceTotal),
              help: t('console.platform.reports.payments.walletCount', {
                count: fmt.digits(String(summary.walletCount)),
              }),
            },
          ]}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.payments.paymentsTitle')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.overview.status'),
            t('console.platform.reports.count'),
            t('console.platform.reports.amount'),
          ]}
          rows={report.payments.map((row) => [
            `${t(`console.platform.reports.payments.method.${row.method}`)} · ${t(`console.platform.reports.payments.purpose.${row.purpose}`)} · ${t(`console.orders.paymentStatus.${row.status}`)}`,
            fmt.digits(String(row.count)),
            fmt.money(row.amount),
          ])}
          emptyLabel={t('console.platform.reports.payments.emptySection')}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.payments.refundsTitle')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.overview.status'),
            t('console.platform.reports.count'),
            t('console.platform.reports.amount'),
          ]}
          rows={report.refunds.map((row) => [
            t(`console.admin.refunds.status.${row.status}`),
            fmt.digits(String(row.count)),
            fmt.money(row.amount),
          ])}
          emptyLabel={t('console.platform.reports.payments.emptySection')}
        />
      </ReportCard>
      <ReportCard title={t('console.platform.reports.payments.walletTitle')}>
        <SimpleTable
          headers={[
            t('console.platform.reports.overview.status'),
            t('console.platform.reports.count'),
            t('console.platform.reports.payments.credits'),
            t('console.platform.reports.payments.debits'),
            t('console.platform.reports.payments.net'),
          ]}
          rows={report.walletMovements.map((row) => [
            t(`console.platform.reports.payments.walletReason.${row.reason}`),
            fmt.digits(String(row.count)),
            fmt.money(row.credits),
            fmt.money(row.debits),
            fmt.money(row.net),
          ])}
          emptyLabel={t('console.platform.reports.payments.emptySection')}
        />
      </ReportCard>
      <ReportCard
        title={t('console.platform.reports.payments.reconciliationTitle')}
        help={t('console.platform.reports.payments.reconciliationHelp')}
      >
        {reconciliation.totalFindings === 0 ? (
          <p role="status" className="text-sm font-medium text-brand-900">
            {t('console.platform.reports.payments.noFindings')}
          </p>
        ) : (
          <div className="space-y-4">
            <p role="alert" className="text-sm font-semibold text-danger-700">
              {t('console.platform.reports.payments.findings', {
                count: fmt.digits(String(reconciliation.totalFindings)),
              })}
            </p>
            {reconciliation.orderPaymentStatusMismatches.count > 0 ? (
              <div>
                <h3 className="text-sm font-semibold">
                  {t('console.platform.reports.payments.orderMismatches')}
                </h3>
                <SimpleTable
                  headers={[
                    t('console.platform.reports.overview.status'),
                    t('console.platform.reports.payments.expected'),
                    t('console.platform.reports.payments.actual'),
                    t('console.platform.reports.payments.orderTotal'),
                    t('console.platform.reports.payments.paidTotal'),
                    t('console.platform.reports.payments.refundedTotal'),
                  ]}
                  rows={reconciliation.orderPaymentStatusMismatches.items.map((item) => [
                    t('console.platform.reports.payments.orderNumber', {
                      number: fmt.digits(item.orderNumber),
                    }),
                    t(`console.orders.paymentStatus.${item.expectedStatus}`),
                    t(`console.orders.paymentStatus.${item.actualStatus}`),
                    fmt.money(item.orderTotal),
                    fmt.money(item.paidTotal),
                    fmt.money(item.refundedTotal),
                  ])}
                  emptyLabel={t('console.platform.reports.payments.emptySection')}
                />
                {reconciliation.orderPaymentStatusMismatches.truncated ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <MetaChip>{t('console.platform.reports.payments.truncated')}</MetaChip>
                  </div>
                ) : null}
              </div>
            ) : null}
            {reconciliation.walletBalanceMismatches.count > 0 ? (
              <div>
                <h3 className="text-sm font-semibold">
                  {t('console.platform.reports.payments.walletMismatches')}
                </h3>
                <SimpleTable
                  headers={[
                    t('console.platform.reports.payments.user'),
                    t('console.platform.reports.payments.balance'),
                    t('console.platform.reports.payments.ledgerSum'),
                    t('console.platform.reports.payments.difference'),
                  ]}
                  rows={reconciliation.walletBalanceMismatches.items.map((item) => [
                    item.userId,
                    item.balance === null
                      ? t('console.platform.reports.payments.noBalance')
                      : fmt.money(item.balance),
                    fmt.money(item.ledgerSum),
                    fmt.money(item.difference),
                  ])}
                  emptyLabel={t('console.platform.reports.payments.emptySection')}
                />
                {reconciliation.walletBalanceMismatches.truncated ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <MetaChip>{t('console.platform.reports.payments.truncated')}</MetaChip>
                  </div>
                ) : null}
              </div>
            ) : null}
            {reconciliation.stalePendingRefunds.count > 0 ? (
              <div>
                <h3 className="text-sm font-semibold">
                  {t('console.platform.reports.payments.staleRefunds')}
                </h3>
                <SimpleTable
                  headers={[
                    t('console.platform.reports.payments.refund'),
                    t('console.platform.reports.amount'),
                    t('console.platform.reports.overview.status'),
                  ]}
                  rows={reconciliation.stalePendingRefunds.items.map((item) => [
                    t('console.platform.reports.payments.orderNumber', {
                      number: fmt.digits(item.orderNumber),
                    }),
                    fmt.money(item.amount),
                    t('console.platform.reports.payments.ageHours', {
                      hours: fmt.digits(String(Math.floor(item.ageSeconds / 3600))),
                    }),
                  ])}
                  emptyLabel={t('console.platform.reports.payments.emptySection')}
                />
                {reconciliation.stalePendingRefunds.truncated ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <MetaChip>{t('console.platform.reports.payments.truncated')}</MetaChip>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </ReportCard>
    </div>
  );
}
