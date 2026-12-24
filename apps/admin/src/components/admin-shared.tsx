'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isPlatformAdmin, validateReason, validateReference } from '../lib/admin-ops';
import { isConsoleRole } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  ErrorBanner,
  Field,
  inputClassName,
  secondaryButtonClassName,
  useDialogFocus,
} from './auth-shell';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Shared platform-admin building blocks (T9.07): the admin-only
 * section gate (store roles typing an admin URL get the forbidden
 * panel, mirroring the API's 403), page header, filter select, and
 * the decision confirm — the T9.06 alertdialog pattern (initial
 * focus on Cancel, Esc cancels) extended with the reason/reference
 * fields the API requires and the audit consequence on every
 * destructive action.
 */

/** True when the session may render admin screens; panel otherwise. */
export function useAdminSection(): { allowed: boolean; panel: ReactNode } {
  const { t } = useI18n();
  const router = useRouter();
  const { user } = useSession();
  const forbidden = user !== null && isConsoleRole(user.role) && !isPlatformAdmin(user.role);
  useEffect(() => {
    if (forbidden) router.replace('/dashboard');
  }, [forbidden, router]);
  if (user === null || !isConsoleRole(user.role)) return { allowed: false, panel: null };
  if (isPlatformAdmin(user.role)) return { allowed: true, panel: null };
  return {
    allowed: false,
    panel: (
      <section className="console-card p-6">
        <h1 className="console-page-title">{t('console.shell.forbiddenTitle')}</h1>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t('console.shell.forbiddenHelp')}
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    ),
  };
}

export function AdminPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  /** Kept for call-site compatibility; sheets draw no eyebrow. */
  eyebrow?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="console-page-title">{title}</h1>
        <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}

export function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-10 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/30"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function LoadMoreButton({
  nextCursor,
  loading,
  onLoadMore,
}: {
  nextCursor: string | null;
  loading: boolean;
  onLoadMore: () => void;
}) {
  const { t } = useI18n();
  if (nextCursor === null) return null;
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onLoadMore}
      className={secondaryButtonClassName}
    >
      {t(loading ? 'console.admin.common.loading' : 'console.admin.common.loadMore')}
    </button>
  );
}

/** Label/value rows for detail panels. */
export function DetailRows({ rows }: { rows: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="grid gap-x-8 gap-y-0 text-sm sm:grid-cols-2">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex flex-wrap gap-x-2 border-b border-line/70 py-2 last:border-0"
        >
          <dt className="min-w-28 font-medium text-ink-muted">{row.label}</dt>
          <dd className="text-ink">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface DecisionValues {
  reason: string;
  reference: string;
}

/**
 * Decision confirm: consequence copy + audit note always; reason
 * required/optional exactly as the API schema; optional/required
 * payment reference; optional type-to-confirm (anonymisation).
 * Validation mirrors the API client-side; server refusals render in
 * the panel and the panel stays open.
 */
export function DecisionConfirm({
  title,
  help,
  confirmLabel,
  danger,
  reason,
  reference,
  typeToConfirm,
  confirmDisabled,
  onConfirm,
  onCancel,
}: {
  title: string;
  help: string;
  confirmLabel: string;
  danger?: boolean;
  reason: 'none' | 'optional' | 'required';
  reference?: 'optional' | 'required';
  typeToConfirm?: { label: string; expected: string };
  /** Blocks confirmation (e.g. KYC approval with missing documents). */
  confirmDisabled?: boolean;
  onConfirm: (values: DecisionValues) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [reasonText, setReasonText] = useState('');
  const [referenceText, setReferenceText] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  useDialogFocus(cancelRef);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      onCancel();
    }
  };

  const confirm = async () => {
    if (reason !== 'none') {
      const reasonError = validateReason(reasonText, reason === 'required');
      if (reasonError !== null) {
        setFieldError(t(`console.admin.validation.${reasonError}`));
        return;
      }
    }
    if (reference !== undefined) {
      const referenceError = validateReference(referenceText, reference === 'required');
      if (referenceError !== null) {
        setFieldError(t(`console.admin.validation.${referenceError}`));
        return;
      }
    }
    if (typeToConfirm !== undefined && typed.trim() !== typeToConfirm.expected.trim()) {
      setFieldError(t('console.admin.validation.confirmNameMismatch'));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ reason: reasonText.trim(), reference: referenceText.trim() });
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-label={title}
      onKeyDown={onKeyDown}
      className="mt-3 space-y-3 rounded-xl border border-line bg-surface-muted p-4"
    >
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">{help}</p>
        <p className="mt-1 max-w-prose text-xs font-medium text-ink-muted">
          {t('console.admin.common.auditNote')}
        </p>
      </div>
      <ErrorBanner error={error} />
      {fieldError !== null ? (
        <p role="alert" className="text-sm font-medium text-danger-700">
          {fieldError}
        </p>
      ) : null}
      {reason !== 'none' ? (
        <Field
          id="decision-reason"
          label={t('console.admin.common.reason')}
          hint={t(
            reason === 'required'
              ? 'console.admin.common.reasonHintRequired'
              : 'console.admin.common.reasonHintOptional',
          )}
        >
          <textarea
            id="decision-reason"
            rows={3}
            maxLength={500}
            value={reasonText}
            onChange={(event) => setReasonText(event.target.value)}
            className={inputClassName}
          />
        </Field>
      ) : null}
      {reference !== undefined ? (
        <Field
          id="decision-reference"
          label={t('console.admin.common.reference')}
          hint={
            reference === 'optional' ? t('console.admin.common.referenceHintOptional') : undefined
          }
        >
          <input
            id="decision-reference"
            autoComplete="off"
            maxLength={100}
            value={referenceText}
            onChange={(event) => setReferenceText(event.target.value)}
            className={inputClassName}
          />
        </Field>
      ) : null}
      {typeToConfirm !== undefined ? (
        <Field id="decision-type-confirm" label={typeToConfirm.label}>
          <input
            id="decision-type-confirm"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className={inputClassName}
          />
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || confirmDisabled}
          onClick={() => void confirm()}
          className={
            danger
              ? 'inline-flex min-h-11 items-center justify-center rounded-lg bg-danger-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-danger-700 disabled:opacity-60'
              : 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60'
          }
        >
          {busy ? t('console.admin.common.working') : confirmLabel}
        </button>
        <button
          type="button"
          ref={cancelRef}
          disabled={busy}
          onClick={onCancel}
          className={secondaryButtonClassName}
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

/** Action button row for a worklist item. */
export function ActionButton({
  label,
  danger,
  disabled,
  title,
  onClick,
}: {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-disabled={disabled || undefined}
      onClick={onClick}
      className={
        danger
          ? 'inline-flex min-h-11 items-center justify-center rounded-lg border border-danger-600/50 bg-white px-4 py-2 text-sm font-bold text-danger-700 transition hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50'
          : 'inline-flex min-h-11 items-center justify-center rounded-lg border border-line bg-white px-4 py-2 text-sm font-bold text-ink transition hover:border-brand-600/50 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50'
      }
    >
      {label}
    </button>
  );
}
