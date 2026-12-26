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
      <section className="console-card px-5 py-10 text-center sm:p-10">
        <span
          aria-hidden="true"
          className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-7 w-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4" />
          </svg>
        </span>
        <h1 className="console-page-title mt-4">{t('console.shell.forbiddenTitle')}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
          {t('console.shell.forbiddenHelp')}
        </p>
        <Link href="/dashboard" className="sheet-btn-primary mt-5 min-h-11 px-5">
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
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="console-page-title">{title}</h1>
        {subtitle ? (
          <p className="mt-1 max-w-2xl break-words text-sm text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
      ) : null}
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
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 max-w-full min-w-0 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink shadow-card focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30"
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
          className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line/70 py-2.5 last:border-0"
        >
          <dt className="shrink-0 font-medium text-ink-muted">{row.label}</dt>
          <dd className="min-w-0 break-words text-right font-semibold text-ink">{row.value}</dd>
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
      className="mt-3 space-y-3 rounded-xl border border-line/70 bg-white p-4 shadow-card sm:p-5"
    >
      <div>
        <p className="font-display text-base font-bold">{title}</p>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">{help}</p>
        <p className="mt-2">
          <span className="console-chip">{t('console.admin.common.auditNote')}</span>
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
              : 'sheet-btn-primary min-h-11'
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
      className={danger ? 'sheet-btn-danger min-h-11' : 'sheet-btn-secondary min-h-11'}
    >
      {label}
    </button>
  );
}
